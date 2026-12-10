import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { db } from "./support/test-db";
import { hashPassword } from "@/lib/auth/password";
import { verifyPassword } from "@/lib/auth/password";
import { AUTH_SETTING_DEFAULTS } from "@/lib/auth/policy";
import { entraIdentityBinding } from "@/lib/auth/sso";

const cookie = vi.hoisted(() => ({ value: null as string | null }));
const providerState = vi.hoisted(() => ({
  current: null as {
    sessionId: string;
    userId: string;
    token: string;
  } | null,
  signInCalls: 0,
}));
vi.mock("@/lib/auth/provider", () => ({
  signInWithUsername: async (input: { username: string; password: string }) => {
    providerState.signInCalls += 1;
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
    providerState.current = { sessionId: row.id, userId: user.id, token };
    cookie.value = token;
    return providerState.current;
  },
  getProviderSession: async () => providerState.current,
  revokeProviderSession: async (session: { sessionId: string }) => {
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
const username = `auth-test-${suffix}`;
const password = "correct horse battery";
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
      displayName: "Test",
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
  cookie.value = null;
  providerState.current = null;
  providerState.signInCalls = 0;
  await db.session.deleteMany({ where: { userId } });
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

test("login, session validation and logout write audit records", async () => {
  const login = await auth.login(username, password);
  expect(login.ok).toBe(true);
  if (!login.ok) throw new Error("login should have succeeded");
  expect(login.user.authSource).toBe("LOCAL");
  expect(providerState.signInCalls).toBe(1);
  expect(cookie.value).not.toBeNull();
  expect((await auth.getCurrentUser())?.id).toBe(userId);
  await auth.logout();
  expect(cookie.value).toBeNull();
  expect(await db.session.count({ where: { userId } })).toBe(0);
  const actions = (await db.auditEvent.findMany({ where: { userId } })).map(
    (event) => event.action,
  );
  expect(actions).toContain("auth.login.succeeded");
  expect(actions).toContain("auth.logout");
});

test("Entra users cannot use password login, password change or a credential account", async () => {
  const role = await db.role.findUniqueOrThrow({ where: { key: "HO_USER" } });
  const entraUsername = `entra-only-${randomUUID()}`;
  const entraUser = await db.user.create({
    data: {
      username: entraUsername,
      displayName: "Entra Only",
      passwordHash: await hashPassword("unusable but hashed"),
      authSource: "ENTRA",
      roleId: role.id,
      mustChangePassword: false,
    },
  });
  const oid = randomUUID();
  await db.account.create({
    data: {
      providerId: "microsoft",
      accountId: oid,
      entraTenantId: "11111111-1111-4111-8111-111111111111",
      userId: entraUser.id,
    },
  });
  try {
    expect(await auth.login(entraUsername, "unusable but hashed")).toEqual({
      ok: false,
      reason: "invalid_credentials",
    });
    expect(providerState.signInCalls).toBe(0);

    const session = await db.session.create({
      data: {
        userId: entraUser.id,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        authIdentity: entraIdentityBinding(
          oid,
          "11111111-1111-4111-8111-111111111111",
        ),
      },
    });
    providerState.current = {
      sessionId: session.id,
      userId: entraUser.id,
      token: session.token,
    };
    cookie.value = session.token;

    expect(
      await auth.changePassword("unusable but hashed", "a new password 123"),
    ).toEqual({ ok: false, reason: "invalid" });
    expect(
      await db.account.count({
        where: { userId: entraUser.id, providerId: "credential" },
      }),
    ).toBe(0);
  } finally {
    await db.session.deleteMany({ where: { userId: entraUser.id } });
    await db.auditEvent.deleteMany({ where: { userId: entraUser.id } });
    await db.account.deleteMany({ where: { userId: entraUser.id } });
    await db.user.delete({ where: { id: entraUser.id } });
  }
});

test("admin password reset is blocked for an Entra user", async () => {
  const { resetUserPasswordAction } =
    await import("@/app/(workspace)/admin/users/actions");
  const role = await db.role.findUniqueOrThrow({ where: { key: "HO_USER" } });
  const entraUser = await db.user.create({
    data: {
      username: `entra-reset-${randomUUID()}`,
      displayName: "Entra Reset",
      passwordHash: await hashPassword("undisclosed random hash"),
      authSource: "ENTRA",
      roleId: role.id,
      mustChangePassword: false,
    },
  });
  await db.account.create({
    data: {
      providerId: "microsoft",
      accountId: randomUUID(),
      entraTenantId: "11111111-1111-4111-8111-111111111111",
      userId: entraUser.id,
    },
  });
  try {
    await asSuperAdmin(async () => {
      expect(
        await resetUserPasswordAction(
          {},
          formOf({
            userId: entraUser.id,
            password: "new temporary password",
          }),
        ),
      ).toEqual({
        error:
          "Microsoft Entra users sign in with Microsoft and have no local password to reset.",
      });
    });
    expect(
      await db.account.count({
        where: { userId: entraUser.id, providerId: "credential" },
      }),
    ).toBe(0);
  } finally {
    await db.session.deleteMany({ where: { userId: entraUser.id } });
    await db.auditEvent.deleteMany({ where: { userId: entraUser.id } });
    await db.account.deleteMany({ where: { userId: entraUser.id } });
    await db.user.delete({ where: { id: entraUser.id } });
  }
});

test("local exception creation rejects email and token justification text", async () => {
  const { createUserAction } =
    await import("@/app/(workspace)/admin/users/actions");
  await asSuperAdmin(async () => {
    const { roleId } = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { roleId: true },
    });
    const before = await db.user.count();
    const beforeAudit = await auditCount();
    for (const justification of [
      "contact alice@example.test",
      "ａｌｉｃｅ＠ｅｘａｍｐｌｅ．ｔｅｓｔ",
      "ghp_abcdefghijklmnopqrstuvwxyz1234567890",
      "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlMTIzNDU2",
    ]) {
      const result = await createUserAction(
        {},
        formOf({
          username: `unsafe-${randomUUID()}`,
          displayName: "Unsafe Justification",
          password: "long enough password",
          roleId,
          exceptionJustification: justification,
        }),
      );
      expect(result.error).toMatch(/must not contain/i);
    }
    expect(await db.user.count()).toBe(before);
    expect(await auditCount()).toBe(beforeAudit);
  });
});

test("configured lockout threshold and duration are enforced", async () => {
  await db.setting.update({
    where: { key: "loginFailureThreshold" },
    data: { value: 2 },
  });
  await db.setting.update({
    where: { key: "loginLockoutSeconds" },
    data: { value: 120 },
  });
  expect(await auth.login(username, "incorrect")).toEqual({
    ok: false,
    reason: "invalid_credentials",
  });
  const before = Date.now();
  expect(await auth.login(username, "incorrect")).toEqual({
    ok: false,
    reason: "locked",
  });
  const record = await db.user.findUniqueOrThrow({ where: { id: userId } });
  expect(record.lockedUntil!.getTime()).toBeGreaterThanOrEqual(
    before + 120_000,
  );
  expect(await auth.login(username, password)).toEqual({
    ok: false,
    reason: "locked",
  });
});

test("shortening the timeout expires and revokes an existing idle session", async () => {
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

test("lengthening the timeout extends a session that has not expired", async () => {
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

test("admin password reset revokes sessions and records the change", async () => {
  const originalRole = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { roleId: true },
  });
  const existingAdminRole = await db.role.findUnique({
    where: { key: "SUPER_ADMIN" },
  });
  const adminRole = await db.role.upsert({
    where: { key: "SUPER_ADMIN" },
    create: { key: "SUPER_ADMIN", name: "Super Admin" },
    update: {},
  });
  const targetHash = await hashPassword(password);
  const target = await db.user.create({
    data: {
      username: `reset-test-${suffix}`,
      displayName: "Reset target",
      passwordHash: targetHash,
      roleId: originalRole.roleId,
      mustChangePassword: false,
    },
  });
  await db.account.create({
    data: {
      accountId: target.id,
      providerId: "credential",
      userId: target.id,
      password: targetHash,
    },
  });
  try {
    await db.user.update({
      where: { id: userId },
      data: { roleId: adminRole.id },
    });
    await db.session.create({
      data: {
        userId: target.id,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect((await auth.login(username, password)).ok).toBe(true);
    const form = new FormData();
    form.set("userId", target.id);
    form.set("password", "new temporary password");
    const { resetUserPasswordAction } =
      await import("@/app/(workspace)/admin/users/actions");
    await expect(resetUserPasswordAction({}, form)).resolves.toEqual({
      ok: true,
    });

    const updated = await db.user.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(updated.mustChangePassword).toBe(true);
    expect(
      await verifyPassword(updated.passwordHash, "new temporary password"),
    ).toBe(true);
    const account = await db.account.findFirstOrThrow({
      where: { userId: target.id, providerId: "credential" },
    });
    expect(account.accountId).toBe(target.id);
    expect(account.password).toBe(updated.passwordHash);
    expect(
      await verifyPassword(account.password!, "new temporary password"),
    ).toBe(true);
    expect(await db.account.count({ where: { userId: target.id } })).toBe(1);
    expect(await db.session.count({ where: { userId: target.id } })).toBe(0);
    expect(
      await db.auditEvent.count({
        where: { userId, entityId: target.id, action: "user.password_reset" },
      }),
    ).toBe(1);
  } finally {
    await db.session.deleteMany({ where: { userId: target.id } });
    await db.account.deleteMany({ where: { userId: target.id } });
    await db.user.delete({ where: { id: target.id } });
    await db.user.update({
      where: { id: userId },
      data: { roleId: originalRole.roleId },
    });
    if (!existingAdminRole)
      await db.role.delete({ where: { id: adminRole.id } });
  }
});

test("creating a user writes one credential account with the same hash and auth email", async () => {
  const { createUserAction } =
    await import("@/app/(workspace)/admin/users/actions");
  const createdUsername = `created-${suffix}`;
  const createdEmail = `created-${suffix}@example.test`;
  const createdPassword = "new user password";

  await asSuperAdmin(async () => {
    try {
      const { roleId } = await db.user.findUniqueOrThrow({
        where: { id: userId },
        select: { roleId: true },
      });
      expect(
        await createUserAction(
          {},
          formOf({
            username: createdUsername,
            displayName: "Created user",
            email: createdEmail,
            roleId,
            password: createdPassword,
            exceptionJustification: "approved local exception",
          }),
        ),
      ).toEqual({ ok: true });

      const created = await db.user.findUniqueOrThrow({
        where: { username: createdUsername },
        include: {
          accounts: { where: { providerId: "credential" } },
        },
      });
      expect(created.email).toBe(createdEmail);
      expect(created.authEmail).toBe(createdEmail);
      expect(created.accounts).toHaveLength(1);
      expect(created.accounts[0]).toMatchObject({
        accountId: created.id,
        userId: created.id,
        password: created.passwordHash,
      });
      expect(await verifyPassword(created.passwordHash, createdPassword)).toBe(
        true,
      );

      const audit = await db.auditEvent.findFirstOrThrow({
        where: { action: "user.created", entityId: created.id },
      });
      expect(audit.userId).toBe(userId);
    } finally {
      const created = await db.user.findUnique({
        where: { username: createdUsername },
        select: { id: true },
      });
      if (created) {
        await db.account.deleteMany({ where: { userId: created.id } });
        await db.auditEvent.deleteMany({ where: { entityId: created.id } });
        await db.user.delete({ where: { id: created.id } });
      }
    }
  });
});

test("creating a user assigns role context and project grants atomically", async () => {
  const { createUserAction } =
    await import("@/app/(workspace)/admin/users/actions");
  const createdUsername = `created-projects-${suffix}`;
  const rejectedUsername = `created-projects-bad-${suffix}`;
  const entities = await Promise.all(
    ["project-a", "project-b"].map((key) =>
      db.entity.create({
        data: { code: `${key}-${suffix}`, name: `Entity ${key}` },
      }),
    ),
  );
  const [projectA, projectB] = await Promise.all([
    db.project.create({
      data: {
        code: `PROJ-A-${suffix}`,
        name: "Project A",
        entityId: entities[0].id,
      },
    }),
    db.project.create({
      data: {
        code: `PROJ-B-${suffix}`,
        name: "Project B",
        entityId: entities[1].id,
      },
    }),
  ]);
  const customRole = await db.customRole.create({
    data: { key: `create-role-${suffix}`, name: "Create role" },
  });
  const department = await db.department.create({
    data: {
      name: `Create department ${suffix}`,
      code: `CD-${suffix}`,
    },
  });
  let createdId: string | null = null;

  try {
    await asSuperAdmin(async () => {
      const { id: roleId } = await db.role.findUniqueOrThrow({
        where: { key: "HO_USER" },
      });
      expect(
        await createUserAction(
          {},
          formOf({
            username: createdUsername,
            displayName: "Created with projects",
            password: "new user password",
            roleId,
            exceptionJustification: "approved local exception",
            customRoleId: customRole.id,
            departmentId: department.id,
            projectIds: [projectA.id, projectA.id, projectB.id],
          }),
        ),
      ).toEqual({ ok: true });

      const created = await db.user.findUniqueOrThrow({
        where: { username: createdUsername },
        include: { scopeGrants: { orderBy: { id: "asc" } } },
      });
      createdId = created.id;
      expect(created.customRoleId).toBe(customRole.id);
      expect(created.departmentId).toBe(department.id);
      expect(created.scopeGrants).toHaveLength(2);
      expect(
        created.scopeGrants.map((grant) => grant.projectId).sort(),
      ).toEqual([projectA.id, projectB.id].sort());
      for (const grant of created.scopeGrants) {
        expect(grant.effect).toBe("ALLOW");
        expect(grant.actions).toEqual([]);
      }
      expect(
        await db.auditEvent.count({
          where: {
            action: "user.scope_grant_created",
            entityId: { in: created.scopeGrants.map((grant) => grant.id) },
          },
        }),
      ).toBe(2);

      const before = await db.user.count();
      expect(
        await createUserAction(
          {},
          formOf({
            username: rejectedUsername,
            displayName: "Rejected project",
            password: "new user password",
            roleId,
            exceptionJustification: "approved local exception",
            projectIds: [projectA.id, randomUUID()],
          }),
        ),
      ).toHaveProperty("error");
      expect(await db.user.count()).toBe(before);
      expect(
        await db.user.findUnique({ where: { username: rejectedUsername } }),
      ).toBeNull();
    });
  } finally {
    if (createdId) {
      const grants = await db.userScopeGrant.findMany({
        where: { userId: createdId },
        select: { id: true },
      });
      await db.auditEvent.deleteMany({
        where: {
          entityId: {
            in: [createdId, ...grants.map((grant) => grant.id)],
          },
        },
      });
      await db.account.deleteMany({ where: { userId: createdId } });
      await db.userScopeGrant.deleteMany({ where: { userId: createdId } });
      await db.user.delete({ where: { id: createdId } });
    }
    await db.project.deleteMany({
      where: { id: { in: [projectA.id, projectB.id] } },
    });
    await db.entity.deleteMany({
      where: { id: { in: entities.map(({ id }) => id) } },
    });
    await db.customRole.delete({ where: { id: customRole.id } });
    await db.department.delete({ where: { id: department.id } });
  }
});

test("a duplicate auth email returns a user-facing error and writes nothing", async () => {
  const { createUserAction } =
    await import("@/app/(workspace)/admin/users/actions");
  const duplicateEmail = `duplicate-${suffix}@example.test`;
  const holderRole = await db.role.findFirstOrThrow();
  const holder = await db.user.create({
    data: {
      username: `holder-${suffix}`,
      displayName: "Email holder",
      email: duplicateEmail,
      authEmail: duplicateEmail,
      passwordHash: "fixture-only",
      roleId: holderRole.id,
    },
  });

  try {
    await asSuperAdmin(async () => {
      const { roleId } = await db.user.findUniqueOrThrow({
        where: { id: userId },
        select: { roleId: true },
      });
      const before = {
        users: await db.user.count(),
        accounts: await db.account.count(),
        audits: await auditCount(),
      };

      expect(
        await createUserAction(
          {},
          formOf({
            username: `duplicate-${suffix}`,
            displayName: "Duplicate email",
            email: duplicateEmail,
            roleId,
            password: "long enough password",
            exceptionJustification: "approved local exception",
          }),
        ),
      ).toEqual({ error: "That email is already in use." });

      expect(await db.user.count()).toBe(before.users);
      expect(await db.account.count()).toBe(before.accounts);
      expect(await auditCount()).toBe(before.audits);
    });
  } finally {
    await db.auditEvent.deleteMany({ where: { entityId: holder.id } });
    await db.account.deleteMany({ where: { userId: holder.id } });
    await db.user.delete({ where: { id: holder.id } });
  }
});

test("deactivation revokes sessions and keeps the account, and reactivation works", async () => {
  const { updateUserAction } =
    await import("@/app/(workspace)/admin/users/actions");
  const hoRole = await db.role.findUniqueOrThrow({ where: { key: "HO_USER" } });
  const targetPasswordHash = await hashPassword(password);
  const target = await db.user.create({
    data: {
      username: `deactivate-${suffix}`,
      displayName: "Deactivation target",
      email: `deactivate-${suffix}@example.test`,
      authEmail: `deactivate-${suffix}@example.test`,
      passwordHash: targetPasswordHash,
      roleId: hoRole.id,
      mustChangePassword: false,
    },
  });
  await db.account.create({
    data: {
      accountId: target.id,
      providerId: "credential",
      userId: target.id,
      password: targetPasswordHash,
    },
  });

  try {
    await asSuperAdmin(async () => {
      await db.session.create({
        data: {
          userId: target.id,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });

      expect(
        await updateUserAction(
          {},
          formOf({ userId: target.id, roleId: hoRole.id }),
        ),
      ).toEqual({ ok: true });
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: target.id } }))
          .isActive,
      ).toBe(false);
      expect(await db.session.count({ where: { userId: target.id } })).toBe(0);
      expect(
        await db.account.count({
          where: { userId: target.id, providerId: "credential" },
        }),
      ).toBe(1);

      expect(
        await updateUserAction(
          {},
          formOf({
            userId: target.id,
            roleId: hoRole.id,
            isActive: "on",
          }),
        ),
      ).toEqual({ ok: true });
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: target.id } }))
          .isActive,
      ).toBe(true);
      expect(
        await db.account.count({
          where: { userId: target.id, providerId: "credential" },
        }),
      ).toBe(1);
    });
  } finally {
    await db.session.deleteMany({ where: { userId: target.id } });
    await db.account.deleteMany({ where: { userId: target.id } });
    await db.auditEvent.deleteMany({ where: { entityId: target.id } });
    await db.user.delete({ where: { id: target.id } });
  }
});

test("password changes revoke other sessions and audit the change", async () => {
  await auth.login(username, password);
  const currentId = providerState.current!.sessionId;
  const other = await db.session.create({
    data: {
      userId,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  expect(
    await auth.changePassword(password, "different valid password"),
  ).toEqual({ ok: true });
  expect(await db.session.findUnique({ where: { id: other.id } })).toBeNull();
  expect(
    await db.session.findUnique({ where: { id: currentId } }),
  ).not.toBeNull();
  expect(
    await db.auditEvent.count({
      where: { userId, action: "auth.password.changed" },
    }),
  ).toBe(1);
});

async function asSuperAdmin(run: () => Promise<void>) {
  const original = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { roleId: true },
  });
  const existingAdminRole = await db.role.findUnique({
    where: { key: "SUPER_ADMIN" },
  });
  const adminRole = await db.role.upsert({
    where: { key: "SUPER_ADMIN" },
    create: { key: "SUPER_ADMIN", name: "Super Admin" },
    update: {},
  });
  try {
    await db.user.update({
      where: { id: userId },
      data: { roleId: adminRole.id },
    });
    const session = await db.session.create({
      data: {
        userId,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    cookie.value = session.token;
    providerState.current = {
      sessionId: session.id,
      userId,
      token: session.token,
    };
    await run();
  } finally {
    await db.user.update({
      where: { id: userId },
      data: { roleId: original.roleId, isActive: true },
    });
    if (!existingAdminRole) {
      await db.role.delete({ where: { id: adminRole.id } });
    }
  }
}

function formOf(values: Record<string, string | string[]>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const item of [value].flat()) form.append(key, item);
  }
  return form;
}

const auditCount = () => db.auditEvent.count({ where: { userId } });

test("rejected user-access changes return an error and write nothing", async () => {
  const actions = await import("@/app/(workspace)/admin/users/actions");
  const entities = await Promise.all(
    ["a", "b"].map((key) =>
      db.entity.create({
        data: { code: `ERR-${key}-${suffix}`, name: `Entity ${key}` },
      }),
    ),
  );
  const project = await db.project.create({
    data: {
      code: `ERR-P-${suffix}`,
      name: "Project",
      entityId: entities[0].id,
    },
  });
  try {
    await asSuperAdmin(async () => {
      const roleId = (
        await db.user.findUniqueOrThrow({ where: { id: userId } })
      ).roleId;
      const before = await auditCount();
      const userCount = await db.user.count();

      expect(
        await actions.createUserAction(
          {},
          formOf({
            username: username.toUpperCase(),
            displayName: "Duplicate",
            password: "long enough password",
            roleId,
            exceptionJustification: "approved local exception",
          }),
        ),
      ).toEqual({ error: "That username is already taken." });

      expect(
        await actions.createScopeGrantAction(
          {},
          formOf({ userId, effect: "ALLOW" }),
        ),
      ).toEqual({ error: "Choose at least one action." });

      expect(
        await actions.createScopeGrantAction(
          {},
          formOf({
            userId,
            effect: "ALLOW",
            entityId: entities[1].id,
            projectId: project.id,
            actions: ["view"],
          }),
        ),
      ).toEqual({
        error: "The selected project does not belong to that entity.",
      });

      expect(
        await actions.resetUserPasswordAction(
          {},
          formOf({ userId, password: "short" }),
        ),
      ).toHaveProperty("error");

      expect(await auditCount()).toBe(before);
      expect(await db.user.count()).toBe(userCount);
      expect(await db.userScopeGrant.count({ where: { userId } })).toBe(0);
    });
  } finally {
    await db.project.delete({ where: { id: project.id } });
    await db.entity.deleteMany({
      where: { id: { in: entities.map(({ id }) => id) } },
    });
  }
});

test("saving access assigns one custom role and one department atomically", async () => {
  const { updateUserAction } =
    await import("@/app/(workspace)/admin/users/actions");
  const customRole = await db.customRole.create({
    data: { key: `access-role-${suffix}`, name: "Access role" },
  });
  const department = await db.department.create({
    data: {
      name: `Access department ${suffix}`,
      code: `AD-${suffix}`,
    },
  });
  try {
    await asSuperAdmin(async () => {
      const roleId = (
        await db.user.findUniqueOrThrow({ where: { id: userId } })
      ).roleId;
      const updatedBefore = await db.auditEvent.count({
        where: { userId, entityId: userId, action: "user.updated" },
      });
      const contextBefore = await db.auditEvent.count({
        where: { userId, entityId: userId, action: "user.context_updated" },
      });

      expect(
        await updateUserAction(
          {},
          formOf({
            userId,
            roleId,
            customRoleId: customRole.id,
            departmentId: department.id,
            isActive: "on",
          }),
        ),
      ).toEqual({ ok: true });

      const saved = await db.user.findUniqueOrThrow({
        where: { id: userId },
        select: { customRoleId: true, departmentId: true },
      });
      expect(saved).toEqual({
        customRoleId: customRole.id,
        departmentId: department.id,
      });
      expect(
        await db.auditEvent.count({
          where: { userId, entityId: userId, action: "user.updated" },
        }),
      ).toBe(updatedBefore + 1);
      expect(
        await db.auditEvent.count({
          where: { userId, entityId: userId, action: "user.context_updated" },
        }),
      ).toBe(contextBefore + 1);
    });
  } finally {
    await db.user.update({
      where: { id: userId },
      data: { customRoleId: null, departmentId: null },
    });
    await db.department.delete({ where: { id: department.id } });
    await db.customRole.delete({ where: { id: customRole.id } });
  }
});

test("the last active Super Admin cannot be deactivated", async () => {
  const { updateUserAction } =
    await import("@/app/(workspace)/admin/users/actions");
  await asSuperAdmin(async () => {
    const otherAdmins = await db.user.findMany({
      where: {
        isActive: true,
        role: { key: "SUPER_ADMIN" },
        id: { not: userId },
      },
      select: { id: true },
    });
    const otherIds = otherAdmins.map(({ id }) => id);
    await db.user.updateMany({
      where: { id: { in: otherIds } },
      data: { isActive: false },
    });
    try {
      const roleId = (
        await db.user.findUniqueOrThrow({ where: { id: userId } })
      ).roleId;
      const before = await auditCount();
      expect(await updateUserAction({}, formOf({ userId, roleId }))).toEqual({
        error: "At least one active local Super Admin must remain.",
      });
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: userId } })).isActive,
      ).toBe(true);
      expect(await auditCount()).toBe(before);
    } finally {
      await db.user.updateMany({
        where: { id: { in: otherIds } },
        data: { isActive: true },
      });
    }
  });
});
