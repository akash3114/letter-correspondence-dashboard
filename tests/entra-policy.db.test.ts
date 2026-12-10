import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ValidateUserInfoSource } from "better-auth";
import { db } from "./support/test-db";

const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "22222222-2222-4222-8222-222222222222";
const AUTHORITY = "https://login.microsoftonline.com";
const WRONG_TENANT = "55555555-5555-4555-8555-555555555555";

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
process.env.ENTRA_CLIENT_SECRET = "policy-test-secret";

const { mapEntraProfileToUser, validateEntraUserInfo } =
  await import("@/lib/auth/sso");

const userIds: string[] = [];
let roleId: string;

async function createUser(input: {
  authSource: "LOCAL" | "ENTRA";
  isActive?: boolean;
  authEmail?: string | null;
  email?: string | null;
}) {
  const user = await db.user.create({
    data: {
      username: `policy-${randomUUID()}`,
      displayName: "Policy Test",
      passwordHash: "unused-test-hash",
      email: input.email ?? null,
      authEmail: input.authEmail ?? null,
      authSource: input.authSource,
      isActive: input.isActive ?? true,
      roleId,
      mustChangePassword: false,
    },
  });
  userIds.push(user.id);
  return user;
}

async function linkMicrosoft(
  userId: string,
  accountId: string,
  entraTenantId: string | null = TENANT,
) {
  return db.account.create({
    data: {
      providerId: "microsoft",
      accountId,
      entraTenantId,
      userId,
    },
  });
}

async function linkCredential(userId: string) {
  return db.account.create({
    data: { providerId: "credential", accountId: userId, userId },
  });
}

function source(
  overrides: {
    action?: ValidateUserInfoSource["action"];
    method?: ValidateUserInfoSource["method"];
    providerId?: string;
    profile?: Record<string, unknown>;
  } = {},
): ValidateUserInfoSource {
  return {
    action: overrides.action ?? "sign-in",
    method: overrides.method ?? "oauth",
    oauth: {
      providerId: overrides.providerId ?? "microsoft",
      profile: {
        iss: `${AUTHORITY}/${TENANT}/v2.0`,
        aud: CLIENT_ID,
        tid: TENANT,
        oid: randomUUID(),
        sub: randomUUID(),
        name: "Policy Test",
        ...overrides.profile,
      },
    },
  } as ValidateUserInfoSource;
}

beforeAll(async () => {
  const role = await db.role.upsert({
    where: { key: "HO_USER" },
    create: { key: "HO_USER", name: "HO User" },
    update: {},
  });
  roleId = role.id;
});

afterAll(async () => {
  await db.account.deleteMany({ where: { userId: { in: userIds } } });
  await db.session.deleteMany({ where: { userId: { in: userIds } } });
  await db.auditEvent.deleteMany({ where: { userId: { in: userIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await db.$disconnect();
});

test("accepts an active linked ENTRA user even when the profile omits email", async () => {
  const oid = randomUUID();
  const user = await createUser({ authSource: "ENTRA" });
  await linkMicrosoft(user.id, oid);

  await expect(
    validateEntraUserInfo({
      user: { id: user.id },
      source: source({ profile: { oid } }),
    }),
  ).resolves.toBeUndefined();
});

test("rejects any action other than a Microsoft sign-in", async () => {
  const oid = randomUUID();
  const user = await createUser({ authSource: "ENTRA" });
  await linkMicrosoft(user.id, oid);

  for (const action of ["create-user", "link-account"] as const) {
    await expect(
      validateEntraUserInfo({
        user: { id: user.id },
        source: source({ action, profile: { oid } }),
      }),
    ).resolves.toMatchObject({ error: "sso_denied" });
  }
  await expect(
    validateEntraUserInfo({
      user: { email: "x@example.test" },
      source: source({ providerId: "google" }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });
});

test("rejects a tenant, issuer or audience mismatch", async () => {
  const oid = randomUUID();
  const user = await createUser({ authSource: "ENTRA" });
  await linkMicrosoft(user.id, oid);

  for (const profile of [
    { oid, tid: WRONG_TENANT },
    { oid, iss: `${AUTHORITY}/${WRONG_TENANT}/v2.0` },
    { oid, aud: "not-our-client" },
  ]) {
    await expect(
      validateEntraUserInfo({
        user: { id: user.id },
        source: source({ profile }),
      }),
    ).resolves.toMatchObject({ error: "sso_denied" });
  }
});

test("rejects an unknown oid and an oid linked to a different user", async () => {
  const oid = randomUUID();
  const otherOid = randomUUID();
  const user = await createUser({ authSource: "ENTRA" });
  await linkMicrosoft(user.id, oid);
  const other = await createUser({ authSource: "ENTRA" });
  await linkMicrosoft(other.id, otherOid);

  await expect(
    validateEntraUserInfo({
      user: { id: user.id },
      source: source({ profile: { oid: randomUUID() } }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });
  await expect(
    validateEntraUserInfo({
      user: { id: user.id },
      source: source({ profile: { oid: otherOid } }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });
  await expect(
    validateEntraUserInfo({
      user: { id: other.id },
      source: source({ profile: { oid } }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });
});

test("rejects inactive, local, duplicated, credential-bearing and authEmail users", async () => {
  const inactiveOid = randomUUID();
  const inactive = await createUser({ authSource: "ENTRA", isActive: false });
  await linkMicrosoft(inactive.id, inactiveOid);
  await expect(
    validateEntraUserInfo({
      user: { id: inactive.id },
      source: source({ profile: { oid: inactiveOid } }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });

  const local = await createUser({ authSource: "LOCAL" });
  await linkCredential(local.id);
  await expect(
    validateEntraUserInfo({
      user: { id: local.id },
      source: source({ profile: { oid: randomUUID() } }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });

  const duplicatedOid = randomUUID();
  const duplicated = await createUser({ authSource: "ENTRA" });
  await linkMicrosoft(duplicated.id, duplicatedOid);
  await linkMicrosoft(duplicated.id, randomUUID());
  await expect(
    validateEntraUserInfo({
      user: { id: duplicated.id },
      source: source({ profile: { oid: duplicatedOid } }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });

  const credentialOid = randomUUID();
  const credential = await createUser({ authSource: "ENTRA" });
  await linkMicrosoft(credential.id, credentialOid);
  await linkCredential(credential.id);
  await expect(
    validateEntraUserInfo({
      user: { id: credential.id },
      source: source({ profile: { oid: credentialOid } }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });

  const authEmailOid = randomUUID();
  const withAuthEmail = await createUser({
    authSource: "ENTRA",
    email: "contact@example.test",
    authEmail: "contact@example.test",
  });
  await linkMicrosoft(withAuthEmail.id, authEmailOid);
  await expect(
    validateEntraUserInfo({
      user: { id: withAuthEmail.id },
      source: source({ profile: { oid: authEmailOid } }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });
});

test("rejects a linked account whose stored tenant is not the configured tenant", async () => {
  const oid = randomUUID();
  const user = await createUser({ authSource: "ENTRA" });
  await linkMicrosoft(user.id, oid, WRONG_TENANT);

  await expect(
    validateEntraUserInfo({
      user: { id: user.id },
      source: source({ profile: { oid } }),
    }),
  ).resolves.toMatchObject({ error: "sso_denied" });
});

test("records a denial without persisting the email or token", async () => {
  const oid = randomUUID();
  const user = await createUser({ authSource: "ENTRA" });
  await linkMicrosoft(user.id, oid);

  await validateEntraUserInfo({
    user: { id: user.id },
    source: source({ profile: { oid, tid: WRONG_TENANT } }),
  });

  const audit = await db.auditEvent.findFirstOrThrow({
    where: { action: "auth.sso.login.denied", entityId: user.id },
    orderBy: { at: "desc" },
  });
  expect(JSON.stringify(audit.meta)).not.toContain("@");
  expect(JSON.stringify(audit.meta)).not.toContain("eyJ");
});

test("maps a missing email to a deterministic non-deliverable placeholder", () => {
  const oid = randomUUID();
  expect(mapEntraProfileToUser({ oid })).toEqual({
    email: `${oid}@entra.placeholder.invalid`,
  });
  expect(mapEntraProfileToUser({ oid, email: "person@example.test" })).toEqual({
    email: "person@example.test",
  });
});
