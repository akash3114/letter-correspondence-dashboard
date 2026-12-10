import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { db } from "./support/test-db";
import { hashPassword } from "@/lib/auth/password";
import {
  PUBLIC_DISABLED_PATHS,
  createAuth,
  getAuth,
  getInternalAuth,
} from "@/lib/auth/better-auth";

/**
 * The public entry point is a plain `Request`; the application seam reads the
 * provider cookie through `next/headers`. These tests swap only that request
 * store, so real Better Auth signature/expiry verification is exercised.
 */
const requestState = vi.hoisted(() => ({ headers: new Headers() }));

vi.mock("next/headers", () => ({
  headers: async () => requestState.headers,
  cookies: async () => ({
    delete: () => true,
    set: () => undefined,
  }),
}));

vi.mock("next/server", () => ({ connection: async () => {} }));

vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`redirect:${destination}`);
  },
}));

const authApi = await import("@/lib/auth");

const suffix = randomUUID().replaceAll("-", "");
const username = `endpoint_test_${suffix}`;
const password = "correct horse battery staple";
const origin = "http://localhost:3000";
const baseUrl = `${origin}/api/auth`;
const forgedEmail = `forged-${suffix}@example.test`;

/**
 * Mutations that are reachable in Better Auth 1.7.29 beyond the Task 4 list.
 * They are SSO/account/token/email-verification surfaces that the application
 * does not use; the public route must answer 404 rather than a provider error.
 */
const EXTRA_DISABLED_PATHS = [
  "/sign-in/social",
  "/delete-user",
  "/delete-user/callback",
  "/link-social",
  "/unlink-account",
  "/list-accounts",
  "/refresh-token",
  "/get-access-token",
  "/verify-email",
  "/send-verification-email",
  "/set-password",
] as const;

const EXPECTED_DISABLED_PATHS = [
  ...PUBLIC_DISABLED_PATHS,
  ...EXTRA_DISABLED_PATHS,
] as const;

let userId: string;
let hoRoleId: string;
let superAdminRoleId: string;
let originalHash: string;

function post(
  auth: { handler: (request: Request) => Promise<Response> },
  path: string,
  body: unknown,
  cookie?: string,
) {
  return auth.handler(
    new Request(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

function countRows() {
  return Promise.all([
    db.user.count(),
    db.session.count(),
    db.account.count(),
    db.userScopeGrant.count(),
    db.auditEvent.count(),
    db.verification.count(),
  ]);
}

async function issueCookie() {
  const response = await post(
    createAuth({ disabledPaths: [] }),
    "/sign-in/username",
    {
      username,
      password,
    },
  );
  expect(response.status).toBe(200);
  const setCookie = response.headers.getSetCookie()[0];
  expect(setCookie).toBeTruthy();
  return setCookie.split(";")[0];
}

function withCookie(cookie: string) {
  requestState.headers = new Headers({ cookie });
}

beforeAll(async () => {
  const hoRole = await db.role.upsert({
    where: { key: "HO_USER" },
    create: { key: "HO_USER", name: "HO User" },
    update: {},
  });
  const superAdminRole = await db.role.upsert({
    where: { key: "SUPER_ADMIN" },
    create: { key: "SUPER_ADMIN", name: "Super Admin" },
    update: {},
  });
  hoRoleId = hoRole.id;
  superAdminRoleId = superAdminRole.id;

  originalHash = await hashPassword(password);
  const user = await db.user.create({
    data: {
      username,
      displayName: "Endpoint Test",
      authEmail: null,
      passwordHash: originalHash,
      roleId: hoRoleId,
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
  requestState.headers = new Headers();
  await db.session.deleteMany({ where: { userId } });
  await db.userScopeGrant.deleteMany({ where: { userId } });
  await db.auditEvent.deleteMany({ where: { userId } });
  await db.user.update({
    where: { id: userId },
    data: {
      roleId: hoRoleId,
      isActive: true,
      mustChangePassword: false,
      emailVerified: false,
      failedLoginCount: 0,
      lockedUntil: null,
      passwordHash: originalHash,
    },
  });
  await db.account.updateMany({
    where: { userId, providerId: "credential" },
    data: { password: originalHash },
  });
});

afterAll(async () => {
  await db.session.deleteMany({ where: { userId } });
  await db.userScopeGrant.deleteMany({ where: { userId } });
  await db.auditEvent.deleteMany({ where: { userId } });
  await db.account.deleteMany({ where: { userId } });
  await db.user.deleteMany({ where: { id: userId } });
  await db.$disconnect();
});

describe("public Better Auth endpoint hardening", () => {
  it("returns 404 for every disabled mutation and writes no rows", async () => {
    const cookie = await issueCookie();
    const publicAuth = getAuth();
    const before = await countRows();

    const forgedBody = {
      name: "Forged Endpoint User",
      email: forgedEmail,
      username: `forged_${suffix}`,
      password,
      roleId: superAdminRoleId,
      isActive: false,
      mustChangePassword: false,
      emailVerified: true,
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["configure"],
        },
      ],
    };

    for (const path of EXPECTED_DISABLED_PATHS) {
      const response = await post(publicAuth, path, forgedBody, cookie);
      expect(response.status, `POST ${path}`).toBe(404);
    }

    expect(await countRows()).toEqual(before);
    expect(await db.user.count({ where: { authEmail: forgedEmail } })).toBe(0);
    expect(
      await db.user.count({ where: { username: `forged_${suffix}` } }),
    ).toBe(0);
  });

  it("keeps the SSO start mutation disabled while exposing only the callback", async () => {
    const publicAuth = getAuth();
    expect(publicAuth.options.disabledPaths ?? []).not.toContain(
      "/callback/microsoft",
    );

    const start = await post(publicAuth, "/sign-in/social", {
      provider: "microsoft",
      callbackURL: `${origin}/`,
    });
    expect(start.status).toBe(404);

    const callback = await publicAuth.handler(
      new Request(`${baseUrl}/callback/microsoft?code=fake&state=missing`, {
        headers: { cookie: "letters.state=fake" },
      }),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toContain("error=");
  });

  it("keeps username sign-in on the server-only seam and get-session read-only", async () => {
    const publicAuth = getAuth();

    const directSignIn = await post(publicAuth, "/sign-in/username", {
      username,
      password,
    });
    expect(directSignIn.status).toBe(404);
    expect(await db.session.count({ where: { userId } })).toBe(0);

    const internal = await getInternalAuth().api.signInUsername({
      body: { username, password },
      headers: new Headers(),
    });
    expect(internal.token).toBeTruthy();
    expect(internal.user.id).toBe(userId);

    const anonymous = await publicAuth.handler(
      new Request(`${baseUrl}/get-session`),
    );
    expect(anonymous.status).toBe(200);
    expect((await anonymous.json())?.user ?? null).toBeNull();
  });

  it("ignores forged privilege fields in every direct body", async () => {
    const cookie = await issueCookie();
    const forgedBody = {
      roleId: superAdminRoleId,
      isActive: false,
      mustChangePassword: false,
      emailVerified: true,
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["configure"],
        },
      ],
    };

    const updateUser = await post(
      getAuth(),
      "/update-user",
      {
        ...forgedBody,
        name: "Privilege Escalation",
      },
      cookie,
    );
    expect(updateUser.status).toBe(404);

    const publicSignIn = await post(getAuth(), "/sign-in/username", {
      ...forgedBody,
      username,
      password,
    });
    expect(publicSignIn.status).toBe(404);

    // Even a fully-enabled test instance must not accept privilege fields:
    // provider identity is not an authorization source.
    const enabledSignIn = await post(
      createAuth({ disabledPaths: [] }),
      "/sign-in/username",
      { ...forgedBody, username, password },
    );
    expect(enabledSignIn.status).toBe(200);
    const providerUser = (await enabledSignIn.json()) as {
      user?: Record<string, unknown>;
    };
    expect(providerUser.user?.roleId).toBeUndefined();
    expect(providerUser.user?.isActive).toBeUndefined();
    expect(providerUser.user?.mustChangePassword).toBeUndefined();
    expect(providerUser.user?.scopeGrants).toBeUndefined();
    expect(providerUser.user?.emailVerified).toBe(false);

    const stored = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(stored.roleId).toBe(hoRoleId);
    expect(stored.isActive).toBe(true);
    expect(stored.mustChangePassword).toBe(false);
    expect(stored.emailVerified).toBe(false);
    expect(stored.displayName).toBe("Endpoint Test");
    expect(await db.userScopeGrant.count({ where: { userId } })).toBe(0);
  });

  it("rejects malformed, forged, expired and UUID-shaped unknown provider cookies", async () => {
    const cookie = await issueCookie();
    const publicAuth = getAuth();

    const valid = await publicAuth.api.getSession({
      headers: new Headers({ cookie }),
    });
    expect(valid?.user.id).toBe(userId);

    const separator = cookie.indexOf("=");
    const name = cookie.slice(0, separator);
    const value = cookie.slice(separator + 1);
    const forged = `${name}=${value.slice(0, -1)}${value.endsWith("a") ? "b" : "a"}`;

    const candidates = [
      forged,
      `${name}=not-a-signed-session`,
      `${name}=${randomUUID()}`,
    ];

    const before = await countRows();
    for (const candidate of candidates) {
      const session = await publicAuth.api.getSession({
        headers: new Headers({ cookie: candidate }),
      });
      expect(session, candidate).toBeNull();
    }
    expect(await countRows()).toEqual(before);

    const sessionRow = await db.session.findFirstOrThrow({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    await db.session.update({
      where: { id: sessionRow.id },
      data: {
        expiresAt: new Date(Date.now() - 60_000),
        lastSeenAt: new Date(Date.now() - 3_600_000),
      },
    });
    const expired = await publicAuth.api.getSession({
      headers: new Headers({ cookie }),
    });
    expect(expired).toBeNull();

    withCookie(forged);
    await expect(authApi.requireUser()).rejects.toThrow("redirect:/login");
  });

  it("loads role and grants from the database, never provider metadata", async () => {
    const cookie = await issueCookie();
    withCookie(cookie);

    await db.userScopeGrant.create({
      data: { userId, effect: "ALLOW", actions: ["view"] },
    });
    await db.user.update({
      where: { id: userId },
      data: { roleId: superAdminRoleId },
    });

    const current = await authApi.getCurrentUser();
    expect(current?.id).toBe(userId);
    expect(current?.role.key).toBe("SUPER_ADMIN");
    expect(current?.scopeGrants).toEqual([
      {
        effect: "ALLOW",
        entityId: null,
        projectId: null,
        claimTypeId: null,
        actions: ["view"],
      },
    ]);
  });

  it("exports only GET and POST from the public route handler", async () => {
    const route = await import("@/app/api/auth/[...all]/route");
    expect(Object.keys(route).sort()).toEqual(["GET", "POST"]);
  });
});
