import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { ValidateUserInfoSource } from "better-auth";
import { AUTH_SETTING_DEFAULTS } from "@/lib/auth/policy";
import { db } from "./support/test-db";

const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "22222222-2222-4222-8222-222222222222";
const AUTHORITY = "https://login.microsoftonline.com";
const savedEnv: Record<string, string | undefined> = {};
for (const key of [
  "NODE_ENV",
  "BETTER_AUTH_URL",
  "APP_ORIGIN",
  "ENTRA_TENANT_ID",
  "ENTRA_CLIENT_ID",
  "ENTRA_CLIENT_SECRET",
]) {
  savedEnv[key] = process.env[key];
}
(process.env as Record<string, string | undefined>).NODE_ENV = "test";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
process.env.APP_ORIGIN = "http://localhost:3000";
process.env.ENTRA_TENANT_ID = TENANT;
process.env.ENTRA_CLIENT_ID = CLIENT_ID;
process.env.ENTRA_CLIENT_SECRET = "session-test-secret";

const provider = vi.hoisted(() => ({
  current: null as { sessionId: string; userId: string; token: string } | null,
}));

vi.mock("@/lib/auth/provider", () => ({
  getProviderSession: async () => provider.current,
  signInWithUsername: async () => {
    throw new Error("not used");
  },
  revokeProviderSession: async () => {},
}));
vi.mock("@/lib/auth/session", () => ({ clearSessionCookie: async () => {} }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("test redirect");
  },
}));

const { getCurrentUser } = await import("@/lib/auth");
const {
  clampEntraSessionExpiry,
  entraIdentityBinding,
  SSO_SESSION_MAX_AGE_SECONDS,
  validateEntraUserInfo,
} = await import("@/lib/auth/sso");

const MAX_AGE_MS = SSO_SESSION_MAX_AGE_SECONDS * 1000;

function entraSource(): ValidateUserInfoSource {
  return {
    action: "sign-in",
    method: "oauth",
    oauth: {
      providerId: "microsoft",
      profile: {
        iss: `${AUTHORITY}/${TENANT}/v2.0`,
        aud: CLIENT_ID,
        tid: TENANT,
        oid: entraOid,
        sub: entraOid,
      },
    },
  } as ValidateUserInfoSource;
}
let roleId: string;
let entraUserId: string;
let entraOid: string;
let localUserId: string;
const createdUserIds: string[] = [];
const originalSettings: { key: string; value: unknown }[] = [];

async function createSession(userId: string, createdAt: Date, expiresAt: Date) {
  const account =
    userId === entraUserId
      ? await db.account.findFirstOrThrow({
          where: { userId, providerId: "microsoft" },
        })
      : null;
  const row = await db.session.create({
    data: {
      userId,
      token: randomUUID(),
      createdAt,
      expiresAt,
      lastSeenAt: new Date(),
      authIdentity: account
        ? entraIdentityBinding(account.accountId, account.entraTenantId ?? "")
        : null,
    },
  });
  provider.current = {
    sessionId: row.id,
    userId,
    token: row.token,
  };
  return row;
}

beforeAll(async () => {
  const role = await db.role.upsert({
    where: { key: "HO_USER" },
    create: { key: "HO_USER", name: "HO User" },
    update: {},
  });
  roleId = role.id;

  const entra = await db.user.create({
    data: {
      username: `entra-session-${randomUUID()}`,
      displayName: "Entra Session",
      passwordHash: "unusable",
      authSource: "ENTRA",
      roleId,
      mustChangePassword: false,
    },
  });
  const local = await db.user.create({
    data: {
      username: `local-session-${randomUUID()}`,
      displayName: "Local Session",
      passwordHash: "unusable",
      authSource: "LOCAL",
      roleId,
      mustChangePassword: false,
    },
  });
  entraUserId = entra.id;
  localUserId = local.id;
  createdUserIds.push(entra.id, local.id);
  entraOid = randomUUID().toLowerCase();
  await db.account.create({
    data: {
      providerId: "microsoft",
      accountId: entraOid,
      entraTenantId: TENANT,
      userId: entra.id,
    },
  });
  await db.account.create({
    data: {
      providerId: "credential",
      accountId: local.id,
      userId: local.id,
      password: "unusable",
    },
  });

  const existing = await db.setting.findMany({
    where: { key: { in: Object.keys(AUTH_SETTING_DEFAULTS) } },
  });
  originalSettings.push(...existing);
  for (const [key, value] of Object.entries(AUTH_SETTING_DEFAULTS)) {
    await db.setting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
});

beforeEach(async () => {
  provider.current = null;
  await db.session.deleteMany({ where: { userId: { in: createdUserIds } } });
});

afterAll(async () => {
  await db.session.deleteMany({ where: { userId: { in: createdUserIds } } });
  await db.account.deleteMany({ where: { userId: { in: createdUserIds } } });
  await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  for (const key of Object.keys(AUTH_SETTING_DEFAULTS)) {
    const original = originalSettings.find((setting) => setting.key === key);
    if (!original) await db.setting.deleteMany({ where: { key } });
    else {
      const value = JSON.stringify(original.value);
      await db.$executeRaw`
        UPDATE "Setting" SET "value" = ${value}::jsonb WHERE "key" = ${key}
      `;
    }
  }
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else (process.env as Record<string, string | undefined>)[key] = value;
  }
  await db.$disconnect();
});

test("an Entra session is accepted at 47:59 and its expiry is clamped to the cap", async () => {
  const now = new Date();
  const createdAt = new Date(now.getTime() - (MAX_AGE_MS - 60_000));
  const session = await createSession(
    entraUserId,
    createdAt,
    new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
  );

  const user = await getCurrentUser();
  expect(user?.id).toBe(entraUserId);

  const refreshed = await db.session.findUniqueOrThrow({
    where: { id: session.id },
  });
  const cap = new Date(createdAt.getTime() + MAX_AGE_MS);
  expect(Math.abs(refreshed.expiresAt.getTime() - cap.getTime())).toBeLessThan(
    2_000,
  );
});

test("an Entra session is rejected at exactly 48:00 and at 48:01", async () => {
  for (const offset of [MAX_AGE_MS, MAX_AGE_MS + 60_000]) {
    const createdAt = new Date(Date.now() - offset);
    const session = await createSession(
      entraUserId,
      createdAt,
      new Date(Date.now() + 60 * 60 * 1000),
    );

    expect(await getCurrentUser()).toBeNull();
    expect(
      await db.session.findUnique({ where: { id: session.id } }),
    ).toBeNull();
  }
});

test("local sessions keep their existing idle behaviour past 48 hours", async () => {
  const now = new Date();
  const createdAt = new Date(now.getTime() - 72 * 60 * 60 * 1000);
  const session = await createSession(
    localUserId,
    createdAt,
    new Date(now.getTime() + 60 * 60 * 1000),
  );

  const user = await getCurrentUser();
  expect(user?.id).toBe(localUserId);
  const refreshed = await db.session.findUniqueOrThrow({
    where: { id: session.id },
  });
  expect(refreshed.expiresAt.getTime()).toBeGreaterThan(
    now.getTime() + 20 * 60 * 1000,
  );
});

test("an inactive Entra user is rejected even with a live session", async () => {
  const session = await createSession(
    entraUserId,
    new Date(),
    new Date(Date.now() + 60 * 60 * 1000),
  );
  await db.user.update({
    where: { id: entraUserId },
    data: { isActive: false },
  });
  try {
    expect(await getCurrentUser()).toBeNull();
  } finally {
    await db.user.update({
      where: { id: entraUserId },
      data: { isActive: true },
    });
    await db.session.deleteMany({ where: { id: session.id } });
  }
});

test("the database trigger rejects a stale Entra binding at insert time", async () => {
  const account = await db.account.findFirstOrThrow({
    where: { userId: entraUserId, providerId: "microsoft" },
  });
  const replacement = randomUUID().toLowerCase();
  await db.account.update({
    where: { id: account.id },
    data: { accountId: replacement },
  });
  try {
    await expect(
      db.session.create({
        data: {
          userId: entraUserId,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
          authIdentity: entraIdentityBinding(entraOid, TENANT),
        },
      }),
    ).rejects.toThrow(/Session identity binding rejected/);
    expect(await db.session.count({ where: { userId: entraUserId } })).toBe(0);

    const valid = await createSession(
      entraUserId,
      new Date(),
      new Date(Date.now() + 60_000),
    );
    expect(valid.authIdentity).toBe(entraIdentityBinding(replacement, TENANT));
  } finally {
    await db.session.deleteMany({ where: { userId: entraUserId } });
    await db.account.update({
      where: { id: account.id },
      data: { accountId: entraOid },
    });
  }
});

test("the database trigger rejects local sessions without current credential state", async () => {
  await db.user.update({
    where: { id: localUserId },
    data: { isActive: false },
  });
  try {
    await expect(
      db.session.create({
        data: {
          userId: localUserId,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      }),
    ).rejects.toThrow(/Session identity binding rejected/);
  } finally {
    await db.user.update({
      where: { id: localUserId },
      data: { isActive: true },
    });
  }

  await expect(
    db.session.create({
      data: {
        userId: localUserId,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
        authIdentity: entraIdentityBinding(entraOid, TENANT),
      },
    }),
  ).rejects.toThrow(/Session identity binding rejected/);

  const noCredential = await db.user.create({
    data: {
      username: `no-credential-${randomUUID()}`,
      displayName: "No Credential",
      passwordHash: "unusable",
      authSource: "LOCAL",
      roleId,
      mustChangePassword: false,
    },
  });
  createdUserIds.push(noCredential.id);
  await expect(
    db.session.create({
      data: {
        userId: noCredential.id,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    }),
  ).rejects.toThrow(/Session identity binding rejected/);
});

test("the database trigger rejects an Entra session after conversion to local", async () => {
  await db.user.update({
    where: { id: entraUserId },
    data: { authSource: "LOCAL" },
  });
  try {
    await expect(
      db.session.create({
        data: {
          userId: entraUserId,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      }),
    ).rejects.toThrow(/Session identity binding rejected/);
    await expect(
      db.session.create({
        data: {
          userId: entraUserId,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
          authIdentity: entraIdentityBinding(entraOid, TENANT),
        },
      }),
    ).rejects.toThrow(/Session identity binding rejected/);
  } finally {
    await db.user.update({
      where: { id: entraUserId },
      data: { authSource: "ENTRA" },
    });
  }
});

test("the provider session-create hook clamps only Entra sessions", async () => {
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + 7 * 24 * 60 * 60 * 1000);
  const base = { userId: entraUserId, createdAt, expiresAt, token: "t" };
  const context = {};
  await expect(
    validateEntraUserInfo(
      { user: { id: entraUserId }, source: entraSource() },
      context,
    ),
  ).resolves.toBeUndefined();

  const clamped = await clampEntraSessionExpiry(base, context);
  expect(clamped).toMatchObject({
    data: {
      expiresAt: new Date(createdAt.getTime() + MAX_AGE_MS),
      authIdentity: entraIdentityBinding(entraOid, TENANT),
    },
  });

  await expect(
    clampEntraSessionExpiry({ ...base, userId: localUserId }, {}),
  ).resolves.toBeUndefined();
});

test("relink after validation aborts the in-flight session issuance", async () => {
  const account = await db.account.findFirstOrThrow({
    where: { userId: entraUserId, providerId: "microsoft" },
  });
  const replacement = randomUUID().toLowerCase();
  const context = {};
  await validateEntraUserInfo(
    { user: { id: entraUserId }, source: entraSource() },
    context,
  );
  await db.account.update({
    where: { id: account.id },
    data: { accountId: replacement },
  });
  try {
    await expect(
      clampEntraSessionExpiry(
        {
          userId: entraUserId,
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          token: "race",
        },
        context,
      ),
    ).resolves.toBe(false);
  } finally {
    await db.account.update({
      where: { id: account.id },
      data: { accountId: entraOid },
    });
  }
});

test("a session whose bound identity no longer matches is revoked on read", async () => {
  const account = await db.account.findFirstOrThrow({
    where: { userId: entraUserId, providerId: "microsoft" },
  });
  const session = await createSession(
    entraUserId,
    new Date(),
    new Date(Date.now() + 60 * 60 * 1000),
  );
  const replacement = randomUUID().toLowerCase();
  await db.account.update({
    where: { id: account.id },
    data: { accountId: replacement },
  });
  try {
    expect(await getCurrentUser()).toBeNull();
    expect(
      await db.session.findUnique({ where: { id: session.id } }),
    ).toBeNull();
  } finally {
    await db.account.update({
      where: { id: account.id },
      data: { accountId: entraOid },
    });
  }
});

test("a local login converted to Entra before issuance aborts the session", async () => {
  await db.user.update({
    where: { id: localUserId },
    data: { authSource: "ENTRA" },
  });
  try {
    await expect(
      clampEntraSessionExpiry(
        {
          userId: localUserId,
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          token: "converted-entra",
        },
        {},
      ),
    ).resolves.toBe(false);
  } finally {
    await db.user.update({
      where: { id: localUserId },
      data: { authSource: "LOCAL" },
    });
  }
});

test("a provider marker on a now-local user aborts session issuance", async () => {
  const context = {};
  await validateEntraUserInfo(
    { user: { id: entraUserId }, source: entraSource() },
    context,
  );
  await db.user.update({
    where: { id: entraUserId },
    data: { authSource: "LOCAL" },
  });
  try {
    await expect(
      clampEntraSessionExpiry(
        {
          userId: entraUserId,
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          token: "converted-local",
        },
        context,
      ),
    ).resolves.toBe(false);
  } finally {
    await db.user.update({
      where: { id: entraUserId },
      data: { authSource: "ENTRA" },
    });
  }
});
