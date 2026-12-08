import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { AUTH_SETTING_DEFAULTS } from "@/lib/auth/policy";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { db } from "./support/test-db";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const providerState = vi.hoisted(() => ({
  current: null as {
    sessionId: string;
    userId: string;
    token: string;
  } | null,
  signInCalls: 0,
  getSessionCalls: 0,
  revokeCalls: 0,
  rejectNextSignIn: false,
}));

const cookie = vi.hoisted(() => ({ value: null as string | null }));

/**
 * The provider seam is the only place Better Auth is touched by the app. These
 * tests stand in for the signed provider cookie: `signInWithUsername` creates
 * the provider `Session` row exactly as Better Auth does, while an opaque
 * cookie is represented by no current provider session.
 */
vi.mock("@/lib/auth/provider", () => ({
  signInWithUsername: async (input: { username: string; password: string }) => {
    providerState.signInCalls += 1;
    if (providerState.rejectNextSignIn) {
      providerState.rejectNextSignIn = false;
      throw new Error("provider rejected the sign-in");
    }

    const { db } = await import("@/lib/db");
    const { randomBytes } = await import("node:crypto");
    const user = await db.user.findUniqueOrThrow({
      where: { username: input.username },
      select: { id: true },
    });
    const token = randomBytes(32).toString("base64url");
    const row = await db.session.create({
      data: {
        token,
        userId: user.id,
        lastSeenAt: new Date(),
        expiresAt: new Date(Date.now() + 30 * 60_000),
      },
    });
    const session = { sessionId: row.id, userId: user.id, token };
    providerState.current = session;
    cookie.value = token;
    return session;
  },
  getProviderSession: async () => {
    providerState.getSessionCalls += 1;
    return providerState.current;
  },
  revokeProviderSession: async (session: { sessionId: string }) => {
    providerState.revokeCalls += 1;
    const { db } = await import("@/lib/db");
    await db.session.deleteMany({ where: { id: session.sessionId } });
    if (providerState.current?.sessionId === session.sessionId) {
      providerState.current = null;
      cookie.value = null;
    }
  },
}));

vi.mock("@/lib/auth/session", () => ({
  clearSessionCookie: async () => {
    cookie.value = null;
  },
}));

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("test redirect");
  },
}));

const auth = await import("@/lib/auth");

const suffix = randomUUID();
const username = `seam-test-${suffix}`;
const password = "correct horse battery";
const newPassword = "different valid password";
let userId: string;
let originalHash: string;
let createdRoleId: string | null = null;
let originalSettings: { key: string; value: unknown }[] = [];

beforeAll(async () => {
  originalSettings = await db.setting.findMany({
    where: { key: { in: Object.keys(AUTH_SETTING_DEFAULTS) } },
  });
  const existingRole = await db.role.findUnique({ where: { key: "HO_USER" } });
  const role = await db.role.upsert({
    where: { key: "HO_USER" },
    create: { key: "HO_USER", name: "HO User" },
    update: {},
  });
  if (!existingRole) createdRoleId = role.id;

  originalHash = await hashPassword(password);
  const user = await db.user.create({
    data: {
      username,
      displayName: "Seam Test",
      passwordHash: originalHash,
      roleId: role.id,
      mustChangePassword: false,
    },
  });
  userId = user.id;
  await db.account.create({
    data: {
      accountId: user.id,
      providerId: "credential",
      userId: user.id,
      password: originalHash,
    },
  });
});

beforeEach(async () => {
  providerState.current = null;
  providerState.signInCalls = 0;
  providerState.getSessionCalls = 0;
  providerState.revokeCalls = 0;
  providerState.rejectNextSignIn = false;
  cookie.value = null;

  await db.session.deleteMany({ where: { userId } });
  await db.userScopeGrant.deleteMany({ where: { userId } });
  await db.auditEvent.deleteMany({ where: { userId } });
  await db.user.update({
    where: { id: userId },
    data: {
      isActive: true,
      failedLoginCount: 0,
      lockedUntil: null,
      mustChangePassword: false,
      passwordHash: originalHash,
    },
  });
  await db.account.updateMany({
    where: { userId, providerId: "credential" },
    data: { password: originalHash },
  });

  for (const [key, value] of Object.entries(AUTH_SETTING_DEFAULTS)) {
    await db.setting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
});

afterAll(async () => {
  await db.session.deleteMany({ where: { userId } });
  await db.userScopeGrant.deleteMany({ where: { userId } });
  await db.auditEvent.deleteMany({ where: { userId } });
  await db.account.deleteMany({ where: { userId } });
  await db.user.delete({ where: { id: userId } });
  if (createdRoleId) await db.role.delete({ where: { id: createdRoleId } });
  for (const key of Object.keys(AUTH_SETTING_DEFAULTS)) {
    const original = originalSettings.find((setting) => setting.key === key);
    if (!original) {
      await db.setting.deleteMany({ where: { key } });
    } else {
      const value = JSON.stringify(original.value);
      await db.$executeRaw`
        UPDATE "Setting" SET "value" = ${value}::jsonb WHERE "key" = ${key}
      `;
    }
  }
  await db.$disconnect();
});

test("login calls the provider only after app verification and returns the DB user", async () => {
  const result = await auth.login(username, password);

  expect(result.ok).toBe(true);
  expect(providerState.signInCalls).toBe(1);
  if (!result.ok) throw new Error("login should have succeeded");
  expect(result.user.id).toBe(userId);
  expect(result.user.username).toBe(username);

  const session = await db.session.findFirstOrThrow({ where: { userId } });
  // Better Auth tokens are opaque, not the old UUID session id.
  expect(session.token).not.toMatch(UUID_PATTERN);
  expect(session.token).toBe(cookie.value);
  expect(providerState.current).toEqual({
    sessionId: session.id,
    userId,
    token: session.token,
  });

  const audit = await db.auditEvent.findFirstOrThrow({
    where: { userId, action: "auth.login.succeeded" },
  });
  expect(audit.entityId).toBe(userId);
});

test("a wrong password never reaches the provider and increments the failure counter", async () => {
  const result = await auth.login(username, "not the right password");

  expect(result).toEqual({ ok: false, reason: "invalid_credentials" });
  expect(providerState.signInCalls).toBe(0);

  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  expect(user.failedLoginCount).toBe(1);
  expect(await db.session.count({ where: { userId } })).toBe(0);
  expect(
    await db.auditEvent.count({
      where: { userId, action: "auth.login.failed" },
    }),
  ).toBe(1);
});

test("the configured threshold locks the account without calling the provider", async () => {
  await db.setting.update({
    where: { key: "loginFailureThreshold" },
    data: { value: 2 },
  });
  await db.setting.update({
    where: { key: "loginLockoutSeconds" },
    data: { value: 120 },
  });

  expect(await auth.login(username, "wrong once")).toEqual({
    ok: false,
    reason: "invalid_credentials",
  });
  const result = await auth.login(username, "wrong twice");

  expect(result).toEqual({ ok: false, reason: "locked" });
  expect(providerState.signInCalls).toBe(0);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  expect(user.lockedUntil).not.toBeNull();
  expect(user.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 100_000);
  expect(
    await db.auditEvent.count({
      where: { userId, action: "auth.login.locked" },
    }),
  ).toBe(1);
});

test("an inactive user is rejected before the provider is called", async () => {
  await db.user.update({ where: { id: userId }, data: { isActive: false } });

  const result = await auth.login(username, password);

  expect(result).toEqual({ ok: false, reason: "invalid_credentials" });
  expect(providerState.signInCalls).toBe(0);
  const audit = await db.auditEvent.findFirstOrThrow({
    where: { userId, action: "auth.login.failed" },
  });
  expect(audit.meta).toMatchObject({ reason: "inactive_user" });
});

test("a provider rejection after app verification is audited without a failure increment", async () => {
  providerState.rejectNextSignIn = true;

  const result = await auth.login(username, password);

  expect(result).toEqual({ ok: false, reason: "invalid_credentials" });
  expect(providerState.signInCalls).toBe(1);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  expect(user.failedLoginCount).toBe(0);
  expect(await db.session.count({ where: { userId } })).toBe(0);
  const audit = await db.auditEvent.findFirstOrThrow({
    where: { userId, action: "auth.login.failed" },
  });
  expect(audit.meta).toMatchObject({ reason: "provider_rejected" });
});

test("getCurrentUser loads the role and grants from the database", async () => {
  const login = await auth.login(username, password);
  expect(login.ok).toBe(true);
  await db.userScopeGrant.create({
    data: { userId, effect: "ALLOW", actions: ["view"] },
  });

  const user = await auth.getCurrentUser();

  expect(user?.id).toBe(userId);
  expect(user?.role.key).toBe("HO_USER");
  expect(user?.scopeGrants).toEqual([
    {
      effect: "ALLOW",
      entityId: null,
      projectId: null,
      claimTypeId: null,
      actions: ["view"],
    },
  ]);
});

test("getCurrentUser rejects missing, unknown, expired and deactivated provider sessions", async () => {
  // An opaque non-UUID cookie is rejected by the provider itself.
  providerState.current = null;
  expect(await auth.getCurrentUser()).toBeNull();

  // A UUID-shaped but unknown session id must not be trusted.
  providerState.current = {
    sessionId: randomUUID(),
    userId,
    token: randomBytes(32).toString("base64url"),
  };
  expect(await auth.getCurrentUser()).toBeNull();

  // A forged/expired provider session is deleted on access.
  const login = await auth.login(username, password);
  expect(login.ok).toBe(true);
  const expiredId = providerState.current!.sessionId;
  await db.session.update({
    where: { id: expiredId },
    data: {
      lastSeenAt: new Date(Date.now() - 3_600_000),
      expiresAt: new Date(Date.now() - 60_000),
    },
  });
  expect(await auth.getCurrentUser()).toBeNull();
  expect(await db.session.findUnique({ where: { id: expiredId } })).toBeNull();

  // A deactivated user keeps the provider session but is denied app data.
  providerState.current = null;
  expect((await auth.login(username, password)).ok).toBe(true);
  await db.user.update({ where: { id: userId }, data: { isActive: false } });
  expect(await auth.getCurrentUser()).toBeNull();
});

test("shortening the idle timeout expires and deletes a live session", async () => {
  await auth.login(username, password);
  const sessionId = providerState.current!.sessionId;
  await db.session.update({
    where: { id: sessionId },
    data: {
      lastSeenAt: new Date(Date.now() - 90_000),
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  await db.setting.update({
    where: { key: "sessionIdleTimeoutSeconds" },
    data: { value: 60 },
  });

  expect(await auth.getCurrentUser()).toBeNull();
  expect(await db.session.findUnique({ where: { id: sessionId } })).toBeNull();

  await db.setting.update({
    where: { key: "sessionIdleTimeoutSeconds" },
    data: { value: 300 },
  });
  expect(await auth.getCurrentUser()).toBeNull();
});

test("lengthening the idle timeout extends an unexpired session", async () => {
  await auth.login(username, password);
  const sessionId = providerState.current!.sessionId;
  await db.session.update({
    where: { id: sessionId },
    data: {
      lastSeenAt: new Date(Date.now() - 90_000),
      expiresAt: new Date(Date.now() + 30_000),
    },
  });
  await db.setting.update({
    where: { key: "sessionIdleTimeoutSeconds" },
    data: { value: 300 },
  });

  expect((await auth.getCurrentUser())?.id).toBe(userId);
  expect(
    (
      await db.session.findUniqueOrThrow({ where: { id: sessionId } })
    ).expiresAt.getTime(),
  ).toBeGreaterThan(Date.now() + 290_000);
});

test("changePassword dual-writes the hash, keeps the current session and revokes others", async () => {
  await auth.login(username, password);
  const currentId = providerState.current!.sessionId;
  const other = await db.session.create({
    data: {
      userId,
      token: randomBytes(32).toString("base64url"),
      expiresAt: new Date(Date.now() + 60_000),
    },
  });

  expect(await auth.changePassword(password, newPassword)).toEqual({
    ok: true,
  });

  const updated = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const account = await db.account.findFirstOrThrow({
    where: { userId, providerId: "credential" },
  });
  expect(account.password).toBe(updated.passwordHash);
  expect(await verifyPassword(account.password!, newPassword)).toBe(true);
  expect(
    await db.session.findUnique({ where: { id: currentId } }),
  ).not.toBeNull();
  expect(await db.session.findUnique({ where: { id: other.id } })).toBeNull();
  expect(
    await db.auditEvent.count({
      where: { userId, action: "auth.password.changed" },
    }),
  ).toBe(1);
});

test("logout revokes the provider session, clears the cookie and audits", async () => {
  await auth.login(username, password);
  const sessionId = providerState.current!.sessionId;

  await auth.logout();

  expect(providerState.revokeCalls).toBe(1);
  expect(providerState.current).toBeNull();
  expect(cookie.value).toBeNull();
  expect(await db.session.findUnique({ where: { id: sessionId } })).toBeNull();
  expect(
    await db.auditEvent.count({
      where: { userId, action: "auth.logout" },
    }),
  ).toBe(1);
});
