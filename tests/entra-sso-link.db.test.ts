import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { db } from "./support/test-db";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { entraIdentityBinding } from "@/lib/auth/sso";

const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "22222222-2222-4222-8222-222222222222";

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
process.env.ENTRA_CLIENT_SECRET = "link-test-secret";

const {
  convertEntraToLocal,
  convertLocalToEntra,
  provisionEntraUser,
  relinkEntraAccount,
  SsoLinkError,
  validateApprovalJustification,
} = await import("@/lib/auth/sso-link");

let actorId: string;
let hoRoleId: string;
let adminRoleId: string;
const createdUserIds: string[] = [];

async function createLocalUser(input: {
  roleId?: string;
  isActive?: boolean;
  password?: string;
}) {
  const password = input.password ?? "local exception password";
  const hash = await hashPassword(password);
  const user = await db.user.create({
    data: {
      username: `local-${randomUUID()}`,
      displayName: "Local Exception",
      email: "local@example.test",
      authEmail: null,
      passwordHash: hash,
      authSource: "LOCAL",
      roleId: input.roleId ?? hoRoleId,
      isActive: input.isActive ?? true,
      mustChangePassword: false,
    },
  });
  createdUserIds.push(user.id);
  await db.account.create({
    data: {
      providerId: "credential",
      accountId: user.id,
      userId: user.id,
      password: hash,
    },
  });
  return { user, password };
}

beforeAll(async () => {
  const ho = await db.role.upsert({
    where: { key: "HO_USER" },
    create: { key: "HO_USER", name: "HO User" },
    update: {},
  });
  const admin = await db.role.upsert({
    where: { key: "SUPER_ADMIN" },
    create: { key: "SUPER_ADMIN", name: "Super Admin" },
    update: {},
  });
  hoRoleId = ho.id;
  adminRoleId = admin.id;
  const actorUser = await db.user.create({
    data: {
      username: `actor-${randomUUID()}`,
      displayName: "Actor",
      passwordHash: "unused",
      roleId: admin.id,
      authSource: "LOCAL",
      mustChangePassword: false,
    },
  });
  actorId = actorUser.id;
  createdUserIds.push(actorUser.id);
});

afterAll(async () => {
  await db.session.deleteMany({ where: { userId: { in: createdUserIds } } });
  await db.auditEvent.deleteMany({ where: { userId: { in: createdUserIds } } });
  await db.auditEvent.deleteMany({
    where: { entityId: { in: createdUserIds } },
  });
  await db.account.deleteMany({ where: { userId: { in: createdUserIds } } });
  await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await db.$disconnect();
});

test("rejects email, token and secret text in approval justifications", () => {
  for (const value of [
    "contact alice@example.test",
    "ａｌｉｃｅ＠ｅｘａｍｐｌｅ．ｔｅｓｔ",
    "ghp_abcdefghijklmnopqrstuvwxyz1234567890",
    "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlMTIzNDU2",
    "Bearer abcdefghijklmnopqrstuvwxyz",
    "token=abcdefghijklmnop",
    "access_token: abcdef123456",
    "api key: abcdef123456",
    "client_secret=abcdefghijklmnop",
    "Abcdefghijklmnopqrstuvwxyz123456",
    "x".repeat(60),
  ]) {
    expect(() => validateApprovalJustification(value)).toThrow(SsoLinkError);
  }
  expect(
    validateApprovalJustification("Approved by CISO, reference SEC-2026-014"),
  ).toBe("Approved by CISO, reference SEC-2026-014");
  expect(validateApprovalJustification("bearer of this approval")).toBe(
    "bearer of this approval",
  );
});

test("an unsafe justification is rejected before any conversion or audit write", async () => {
  const local = await createLocalUser({});
  const before = await db.auditEvent.count();

  for (const justification of [
    "contact alice@example.test",
    "ａｌｉｃｅ＠ｅｘａｍｐｌｅ．ｔｅｓｔ",
    "ghp_abcdefghijklmnopqrstuvwxyz1234567890",
    "access_token: abcdef123456",
    "api key: abcdef123456",
  ]) {
    await expect(
      db.$transaction((tx) =>
        convertLocalToEntra(tx, {
          actorId,
          userId: local.user.id,
          oid: randomUUID(),
          justification,
        }),
      ),
    ).rejects.toBeInstanceOf(SsoLinkError);
  }

  expect(
    (await db.user.findUniqueOrThrow({ where: { id: local.user.id } }))
      .authSource,
  ).toBe("LOCAL");
  expect(
    await db.account.count({
      where: { userId: local.user.id, providerId: "microsoft" },
    }),
  ).toBe(0);
  expect(await db.auditEvent.count()).toBe(before);
});

test("provisions an Entra user with no credential account and an undisclosed random hash", async () => {
  const oid = randomUUID();
  const user = await db.$transaction((tx) =>
    provisionEntraUser(tx, {
      actorId,
      username: `entra-${randomUUID()}`,
      displayName: "Entra User",
      email: "contact@example.test",
      roleId: hoRoleId,
      oid,
      justification: "B2B guest onboarding",
    }),
  );
  createdUserIds.push(user.id);

  const stored = await db.user.findUniqueOrThrow({
    where: { id: user.id },
    include: { accounts: true },
  });
  expect(stored.authSource).toBe("ENTRA");
  expect(stored.email).toBe("contact@example.test");
  expect(stored.authEmail).toBeNull();
  expect(stored.mustChangePassword).toBe(false);
  expect(stored.accounts).toHaveLength(1);
  expect(stored.accounts[0]).toMatchObject({
    providerId: "microsoft",
    accountId: oid,
    entraTenantId: TENANT,
  });
  expect(stored.accounts.some((a) => a.providerId === "credential")).toBe(
    false,
  );
  expect(
    await verifyPassword(stored.passwordHash, "contact@example.test"),
  ).toBe(false);

  const audit = await db.auditEvent.findFirstOrThrow({
    where: { action: "auth.sso.user.provisioned", entityId: user.id },
  });
  expect(JSON.stringify(audit.after)).not.toContain("@");
  expect(
    await db.auditEvent.count({
      where: {
        action: "auth.sso.account.linked",
        entityId: stored.accounts[0].id,
      },
    }),
  ).toBe(1);
});

test("refuses to provision a duplicate Entra oid or tenant mismatch", async () => {
  const oid = randomUUID();
  const first = await db.$transaction((tx) =>
    provisionEntraUser(tx, {
      actorId,
      username: `entra-${randomUUID()}`,
      displayName: "First",
      email: null,
      roleId: hoRoleId,
      oid,
      justification: "guest",
    }),
  );
  createdUserIds.push(first.id);

  await expect(
    db.$transaction((tx) =>
      provisionEntraUser(tx, {
        actorId,
        username: `entra-${randomUUID()}`,
        displayName: "Second",
        email: null,
        roleId: hoRoleId,
        oid,
        justification: "guest",
      }),
    ),
  ).rejects.toBeInstanceOf(SsoLinkError);

  await expect(
    db.$transaction((tx) =>
      provisionEntraUser(tx, {
        actorId,
        username: `entra-${randomUUID()}`,
        displayName: "Third",
        email: null,
        roleId: hoRoleId,
        oid: randomUUID(),
        tenantId: "55555555-5555-4555-8555-555555555555",
        justification: "guest",
      }),
    ),
  ).rejects.toBeInstanceOf(SsoLinkError);
});

test("relinks the oid, revokes sessions and audits the change", async () => {
  const oid = randomUUID();
  const user = await db.$transaction((tx) =>
    provisionEntraUser(tx, {
      actorId,
      username: `entra-${randomUUID()}`,
      displayName: "Relink",
      email: null,
      roleId: hoRoleId,
      oid,
      justification: "guest",
    }),
  );
  createdUserIds.push(user.id);
  const session = await db.session.create({
    data: {
      userId: user.id,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
      authIdentity: entraIdentityBinding(oid, TENANT),
    },
  });

  const nextOid = randomUUID();
  await db.$transaction((tx) =>
    relinkEntraAccount(tx, {
      actorId,
      userId: user.id,
      oid: nextOid,
      justification: "guest account recreated",
    }),
  );

  const account = await db.account.findFirstOrThrow({
    where: { userId: user.id, providerId: "microsoft" },
  });
  expect(account.accountId).toBe(nextOid);
  expect(await db.session.findUnique({ where: { id: session.id } })).toBeNull();
  expect(
    await db.auditEvent.count({
      where: { action: "auth.sso.account.relinked", entityId: user.id },
    }),
  ).toBe(1);
});

test("converts a local exception to Entra without leaving a credential account", async () => {
  const local = await createLocalUser({});
  const oid = randomUUID();
  await db.$transaction((tx) =>
    convertLocalToEntra(tx, {
      actorId,
      userId: local.user.id,
      oid,
      justification: "approved exception converted to SSO",
    }),
  );

  const stored = await db.user.findUniqueOrThrow({
    where: { id: local.user.id },
    include: { accounts: true },
  });
  expect(stored.authSource).toBe("ENTRA");
  expect(stored.authEmail).toBeNull();
  expect(stored.accounts.some((a) => a.providerId === "credential")).toBe(
    false,
  );
  expect(
    stored.accounts.find((a) => a.providerId === "microsoft"),
  ).toMatchObject({
    accountId: oid,
    entraTenantId: TENANT,
  });
  expect(await verifyPassword(stored.passwordHash, local.password)).toBe(false);
});

test("never converts the last active local Super Admin to Entra", async () => {
  await db.user.updateMany({
    where: { id: { in: createdUserIds }, role: { key: "SUPER_ADMIN" } },
    data: { isActive: false },
  });
  const last = await createLocalUser({ roleId: adminRoleId, isActive: true });

  await expect(
    db.$transaction((tx) =>
      convertLocalToEntra(tx, {
        actorId,
        userId: last.user.id,
        oid: randomUUID(),
        justification: "should be blocked",
      }),
    ),
  ).rejects.toBeInstanceOf(SsoLinkError);

  const second = await createLocalUser({ roleId: adminRoleId, isActive: true });
  await expect(
    db.$transaction((tx) =>
      convertLocalToEntra(tx, {
        actorId,
        userId: last.user.id,
        oid: randomUUID(),
        justification: "second local admin exists",
      }),
    ),
  ).resolves.toBeTruthy();
  expect(second.user.id).toBeTruthy();
});

test("converts an Entra user to a local exception with a credential account", async () => {
  const oid = randomUUID();
  const user = await db.$transaction((tx) =>
    provisionEntraUser(tx, {
      actorId,
      username: `entra-${randomUUID()}`,
      displayName: "Convert Local",
      email: "contact@example.test",
      roleId: hoRoleId,
      oid,
      justification: "guest",
    }),
  );
  createdUserIds.push(user.id);
  const session = await db.session.create({
    data: {
      userId: user.id,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
      authIdentity: entraIdentityBinding(oid, TENANT),
    },
  });

  const password = "local exception password";
  await db.$transaction((tx) =>
    convertEntraToLocal(tx, {
      actorId,
      userId: user.id,
      password,
      justification: "approved break-glass exception",
    }),
  );

  const stored = await db.user.findUniqueOrThrow({
    where: { id: user.id },
    include: { accounts: true },
  });
  expect(stored.authSource).toBe("LOCAL");
  expect(stored.mustChangePassword).toBe(true);
  expect(stored.accounts).toHaveLength(1);
  expect(stored.accounts[0].providerId).toBe("credential");
  expect(await verifyPassword(stored.passwordHash, password)).toBe(true);
  expect(await db.session.findUnique({ where: { id: session.id } })).toBeNull();
  expect(
    await db.auditEvent.count({
      where: { action: "auth.sso.user.converted_to_local", entityId: user.id },
    }),
  ).toBe(1);
});
