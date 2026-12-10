import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";

import type { Prisma } from "@/generated/prisma/client";
import { verifyPassword } from "@/lib/auth/password";
import { CLAIM_TYPES, DOCUMENT_TYPES, STATUSES } from "@/prisma/seed/masters";
import { seedWith } from "@/prisma/seed/seed";
import { db } from "./support/test-db";

const password = "correct horse battery";

async function inRolledBackTransaction(
  run: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  const rollback = new Error("Roll back the seed fixture.");
  await expect(
    db.$transaction(
      async (tx) => {
        await run(tx);
        throw rollback;
      },
      { timeout: 30_000 },
    ),
  ).rejects.toBe(rollback);
}

afterAll(async () => {
  await db.$disconnect();
});

test("creates roles with defaults and a Super Admin who must change password", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `admin-${randomUUID()}`;
    const result = await seedWith(tx, {
      adminUsername: username,
      adminPassword: password,
    });
    expect(result.adminCreated).toBe(true);

    const roles = await tx.role.findMany({ include: { permissions: true } });
    expect(roles.map((role) => role.key).sort()).toEqual([
      "HO_USER",
      "PROJECT_MANAGER",
      "SUPER_ADMIN",
    ]);
    const pm = roles.find((role) => role.key === "PROJECT_MANAGER")!;
    const pmActions = pm.permissions.map((permission) => permission.action);
    expect(pmActions).toContain("submit");
    expect(pmActions).not.toContain("verify");
    expect(pmActions).not.toContain("close");
    expect(pmActions).not.toContain("view_audit");

    const ho = roles.find((role) => role.key === "HO_USER")!;
    const hoActions = ho.permissions.map((permission) => permission.action);
    expect(hoActions).not.toContain("view_audit");

    const adminRole = roles.find((role) => role.key === "SUPER_ADMIN")!;
    if (result.rolesCreated.includes("SUPER_ADMIN")) {
      expect(
        adminRole.permissions.map((permission) => permission.action),
      ).toContain("view_audit");
    }

    const admin = await tx.user.findUniqueOrThrow({
      where: { username },
      include: { role: true },
    });
    expect(admin.role.key).toBe("SUPER_ADMIN");
    expect(admin.authSource).toBe("LOCAL");
    expect(admin.mustChangePassword).toBe(true);
    expect(admin.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(admin.passwordHash, password)).toBe(true);
    expect(admin.authEmail).toBeNull();

    const adminAccounts = await tx.account.findMany({
      where: { userId: admin.id, providerId: "credential" },
    });
    expect(adminAccounts).toHaveLength(1);
    expect(adminAccounts[0]).toMatchObject({
      accountId: admin.id,
      userId: admin.id,
      password: admin.passwordHash,
    });

    const audit = await tx.auditEvent.findFirstOrThrow({
      where: { entityType: "User", entityId: admin.id },
    });
    expect(audit.action).toBe("user.seeded");
  });
});

test("is idempotent and never changes an existing user", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `admin-${randomUUID()}`;
    await seedWith(tx, { adminUsername: username, adminPassword: password });
    const before = await tx.user.findUniqueOrThrow({ where: { username } });
    const permissionCount = await tx.rolePermission.count();

    const second = await seedWith(tx, {
      adminUsername: username,
      adminPassword: "a different long password",
    });

    expect(second).toEqual({ rolesCreated: [], adminCreated: false });
    expect(await tx.rolePermission.count()).toBe(permissionCount);
    const after = await tx.user.findUniqueOrThrow({ where: { username } });
    expect(after.passwordHash).toBe(before.passwordHash);
  });
});

test("requires a policy-compliant password to create the Super Admin", async () => {
  await inRolledBackTransaction(async (tx) => {
    await expect(
      seedWith(tx, { adminUsername: `admin-${randomUUID()}` }),
    ).rejects.toThrow(/SEED_ADMIN_PASSWORD is required/);
    await expect(
      seedWith(tx, {
        adminUsername: `admin-${randomUUID()}`,
        adminPassword: "short",
      }),
    ).rejects.toThrow(/at least 12/);
  });
});

test("creates an Entra Super Admin without a local password or credential account", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `entra-admin-${randomUUID()}`;
    const oid = randomUUID();
    const tenantId = randomUUID();
    const result = await seedWith(tx, {
      adminUsername: username,
      adminAuthSource: "ENTRA",
      adminOid: oid.toUpperCase(),
      adminTenantId: tenantId.toUpperCase(),
    });

    expect(result.adminCreated).toBe(true);

    const admin = await tx.user.findUniqueOrThrow({
      where: { username },
      include: { role: true, accounts: true },
    });
    expect(admin.role.key).toBe("SUPER_ADMIN");
    expect(admin.authSource).toBe("ENTRA");
    expect(admin.isActive).toBe(true);
    expect(admin.mustChangePassword).toBe(false);
    expect(admin.authEmail).toBeNull();
    expect(admin.passwordHash).toMatch(/^\$argon2id\$/);
    expect(
      await verifyPassword(admin.passwordHash, "correct horse battery"),
    ).toBe(false);
    expect(admin.accounts).toHaveLength(1);
    expect(admin.accounts[0]).toMatchObject({
      providerId: "microsoft",
      accountId: oid.toLowerCase(),
      entraTenantId: tenantId.toLowerCase(),
    });
    expect(
      admin.accounts.some((account) => account.providerId === "credential"),
    ).toBe(false);

    const audit = await tx.auditEvent.findFirstOrThrow({
      where: { action: "user.seeded", entityId: admin.id },
    });
    expect(audit.after).toMatchObject({
      username,
      role: "SUPER_ADMIN",
      authSource: "ENTRA",
      oid: oid.toLowerCase(),
      mustChangePassword: false,
    });
    expect(JSON.stringify(audit.after)).not.toContain(admin.passwordHash);
    expect(JSON.stringify(audit.after)).not.toMatch(/passwordHash|argon2/i);
  });
});

test("the seeded Entra Super Admin satisfies the session identity trigger", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `entra-session-${randomUUID()}`;
    const oid = randomUUID();
    const tenantId = randomUUID();
    await seedWith(tx, {
      adminUsername: username,
      adminAuthSource: "ENTRA",
      adminOid: oid,
      adminTenantId: tenantId,
    });
    const admin = await tx.user.findUniqueOrThrow({ where: { username } });

    const session = await tx.session.create({
      data: {
        userId: admin.id,
        token: randomUUID(),
        authIdentity: `microsoft:${oid.toLowerCase()}:${tenantId.toLowerCase()}`,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    expect(session.authIdentity).toBe(
      `microsoft:${oid.toLowerCase()}:${tenantId.toLowerCase()}`,
    );
  });
});

test("rejects an ENTRA seed missing its tenant or oid without writing anything", async () => {
  await inRolledBackTransaction(async (tx) => {
    const before = {
      users: await tx.user.count(),
      roles: await tx.role.count(),
      accounts: await tx.account.count(),
    };

    await expect(
      seedWith(tx, {
        adminUsername: `entra-missing-oid-${randomUUID()}`,
        adminAuthSource: "ENTRA",
        adminTenantId: randomUUID(),
      }),
    ).rejects.toThrow(/SEED_ADMIN_OID is required/);
    await expect(
      seedWith(tx, {
        adminUsername: `entra-missing-tenant-${randomUUID()}`,
        adminAuthSource: "ENTRA",
        adminOid: randomUUID(),
      }),
    ).rejects.toThrow(/ENTRA_TENANT_ID is required/);

    expect(await tx.user.count()).toBe(before.users);
    expect(await tx.role.count()).toBe(before.roles);
    expect(await tx.account.count()).toBe(before.accounts);
  });
});

test("rejects non-GUID ENTRA values without writing anything", async () => {
  await inRolledBackTransaction(async (tx) => {
    const before = {
      users: await tx.user.count(),
      roles: await tx.role.count(),
      accounts: await tx.account.count(),
    };

    await expect(
      seedWith(tx, {
        adminUsername: `entra-bad-oid-${randomUUID()}`,
        adminAuthSource: "ENTRA",
        adminTenantId: randomUUID(),
        adminOid: "not-an-oid",
      }),
    ).rejects.toThrow(/SEED_ADMIN_OID must be a GUID/);
    await expect(
      seedWith(tx, {
        adminUsername: `entra-bad-tenant-${randomUUID()}`,
        adminAuthSource: "ENTRA",
        adminTenantId: "common",
        adminOid: randomUUID(),
      }),
    ).rejects.toThrow(/ENTRA_TENANT_ID must be a GUID/);

    expect(await tx.user.count()).toBe(before.users);
    expect(await tx.role.count()).toBe(before.roles);
    expect(await tx.account.count()).toBe(before.accounts);
  });
});

test("refuses an Entra oid already linked to another user and creates nothing new", async () => {
  await inRolledBackTransaction(async (tx) => {
    const oid = randomUUID();
    const tenantId = randomUUID();
    const firstUsername = `entra-duplicate-first-${randomUUID()}`;
    await seedWith(tx, {
      adminUsername: firstUsername,
      adminAuthSource: "ENTRA",
      adminOid: oid,
      adminTenantId: tenantId,
    });

    const before = {
      users: await tx.user.count(),
      accounts: await tx.account.count(),
    };
    const secondUsername = `entra-duplicate-second-${randomUUID()}`;

    await expect(
      seedWith(tx, {
        adminUsername: secondUsername,
        adminAuthSource: "ENTRA",
        adminOid: oid.toUpperCase(),
        adminTenantId: tenantId,
      }),
    ).rejects.toThrow(/already linked to another user/);

    expect(await tx.user.count()).toBe(before.users);
    expect(await tx.account.count()).toBe(before.accounts);
    expect(
      await tx.user.findUnique({ where: { username: secondUsername } }),
    ).toBeNull();
  });
});

test("does not convert an existing LOCAL username when ENTRA bootstrap is requested", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `local-then-entra-${randomUUID()}`;
    await seedWith(tx, { adminUsername: username, adminPassword: password });
    const before = await tx.user.findUniqueOrThrow({
      where: { username },
      include: { accounts: true },
    });

    const result = await seedWith(tx, {
      adminUsername: username,
      adminAuthSource: "ENTRA",
      adminOid: randomUUID(),
      adminTenantId: randomUUID(),
    });

    expect(result.adminCreated).toBe(false);
    const after = await tx.user.findUniqueOrThrow({
      where: { username },
      include: { accounts: true },
    });
    expect(after.authSource).toBe("LOCAL");
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.accounts.map((account) => account.providerId)).toEqual([
      "credential",
    ]);
  });
});

test("does not convert an existing ENTRA username when LOCAL bootstrap is requested", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `entra-then-local-${randomUUID()}`;
    const oid = randomUUID();
    const tenantId = randomUUID();
    await seedWith(tx, {
      adminUsername: username,
      adminAuthSource: "ENTRA",
      adminOid: oid,
      adminTenantId: tenantId,
    });
    const before = await tx.user.findUniqueOrThrow({
      where: { username },
      include: { accounts: true },
    });

    const result = await seedWith(tx, {
      adminUsername: username,
      adminPassword: password,
    });

    expect(result.adminCreated).toBe(false);
    const after = await tx.user.findUniqueOrThrow({
      where: { username },
      include: { accounts: true },
    });
    expect(after.authSource).toBe("ENTRA");
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.accounts).toHaveLength(1);
    expect(after.accounts[0]).toMatchObject({
      providerId: "microsoft",
      accountId: oid.toLowerCase(),
      entraTenantId: tenantId.toLowerCase(),
    });
  });
});

test("is idempotent for an Entra Super Admin and never rewrites its identity", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `entra-idempotent-${randomUUID()}`;
    const oid = randomUUID();
    const tenantId = randomUUID();
    const options = {
      adminUsername: username,
      adminAuthSource: "ENTRA" as const,
      adminOid: oid,
      adminTenantId: tenantId,
    };

    expect((await seedWith(tx, options)).adminCreated).toBe(true);
    const before = await tx.user.findUniqueOrThrow({
      where: { username },
      include: { accounts: true },
    });

    expect((await seedWith(tx, options)).adminCreated).toBe(false);
    const after = await tx.user.findUniqueOrThrow({
      where: { username },
      include: { accounts: true },
    });
    expect(after.authSource).toBe("ENTRA");
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.accounts).toHaveLength(1);
    expect(after.accounts[0]).toMatchObject({
      providerId: "microsoft",
      accountId: oid.toLowerCase(),
      entraTenantId: tenantId.toLowerCase(),
    });
    expect(await tx.account.count({ where: { userId: after.id } })).toBe(1);
  });
});

test("normalizes an Entra username so a case-different rerun is idempotent", async () => {
  await inRolledBackTransaction(async (tx) => {
    const lower = `entra-case-${randomUUID()}`;
    const mixed = lower.replace("entra-case", "Entra-Case");
    const oid = randomUUID();
    const tenantId = randomUUID();
    const options = {
      adminUsername: mixed,
      adminAuthSource: "ENTRA" as const,
      adminOid: oid,
      adminTenantId: tenantId,
    };

    expect((await seedWith(tx, options)).adminCreated).toBe(true);
    const [created] = await tx.user.findMany({
      where: { username: { equals: lower, mode: "insensitive" } },
      include: { accounts: true },
    });
    expect(created.username).toBe(lower);

    expect((await seedWith(tx, options)).adminCreated).toBe(false);
    const users = await tx.user.findMany({
      where: { username: { equals: lower, mode: "insensitive" } },
      include: { accounts: true },
    });
    expect(users).toHaveLength(1);
    expect(users[0].id).toBe(created.id);
    expect(users[0].passwordHash).toBe(created.passwordHash);
    expect(users[0].accounts).toHaveLength(1);
  });
});

test("leaves a case-variant LOCAL username unchanged for ENTRA bootstrap", async () => {
  await inRolledBackTransaction(async (tx) => {
    const localName = `CaseUser-${randomUUID()}`;
    await seedWith(tx, { adminUsername: localName, adminPassword: password });
    const before = await tx.user.findUniqueOrThrow({
      where: { username: localName },
    });

    const result = await seedWith(tx, {
      adminUsername: localName.toUpperCase(),
      adminAuthSource: "ENTRA",
      adminOid: randomUUID(),
      adminTenantId: randomUUID(),
    });

    expect(result.adminCreated).toBe(false);
    const users = await tx.user.findMany({
      where: { username: { equals: localName, mode: "insensitive" } },
    });
    expect(users).toHaveLength(1);
    expect(users[0].id).toBe(before.id);
    expect(users[0].authSource).toBe("LOCAL");
  });
});

test("rejects a changed tenant for an already seeded Entra username", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `entra-tenant-change-${randomUUID()}`;
    const oid = randomUUID();
    await seedWith(tx, {
      adminUsername: username,
      adminAuthSource: "ENTRA",
      adminOid: oid,
      adminTenantId: randomUUID(),
    });
    const before = await tx.user.findUniqueOrThrow({
      where: { username },
    });

    await expect(
      seedWith(tx, {
        adminUsername: username,
        adminAuthSource: "ENTRA",
        adminOid: oid,
        adminTenantId: randomUUID(),
      }),
    ).rejects.toThrow(/linked to a different tenant/);

    const after = await tx.user.findUniqueOrThrow({ where: { username } });
    expect(after.authSource).toBe("ENTRA");
    expect(after.passwordHash).toBe(before.passwordHash);
  });
});

test("seeds the supplied projects and preserves existing master and policy edits", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `admin-${randomUUID()}`;
    await seedWith(tx, { adminUsername: username, adminPassword: password });
    const projects = await tx.project.findMany({
      where: {
        entity: {
          code: { in: ["NHIT-EASTERN", "NHIT-SOUTHERN", "NHIT-WESTERN"] },
        },
      },
      include: { entity: true },
    });
    expect(projects).toHaveLength(28);
    expect(projects.find((project) => project.code === "KRK")).toMatchObject({
      name: "Kachugaon-Kalijhar",
      state: "Assam",
      tollPlaza: "Patagaon, Dhalapara",
      entity: { code: "NHIT-EASTERN" },
    });
    await tx.project.update({
      where: { code: "KRK" },
      data: { name: "Edited" },
    });
    await tx.setting.update({
      where: { key: "loginFailureThreshold" },
      data: { value: 3 },
    });
    await seedWith(tx, { adminUsername: username, adminPassword: password });
    expect(
      (await tx.project.findUniqueOrThrow({ where: { code: "KRK" } })).name,
    ).toBe("Edited");
    expect(
      (
        await tx.setting.findUniqueOrThrow({
          where: { key: "loginFailureThreshold" },
        })
      ).value,
    ).toBe(3);
    expect(
      (
        await tx.setting.findUniqueOrThrow({
          where: { key: "allowedFileExtensions" },
        })
      ).value,
    ).toEqual([
      "pdf",
      "doc",
      "docx",
      "xls",
      "xlsx",
      "jpg",
      "jpeg",
      "png",
      "msg",
      "eml",
    ]);
    expect(
      (
        await tx.setting.findUniqueOrThrow({
          where: { key: "futureDatePolicy" },
        })
      ).value,
    ).toBe("warn");
    expect(
      (
        await tx.setting.findUniqueOrThrow({
          where: { key: "maxFileSizeBytes" },
        })
      ).value,
    ).toBe(50 * 1024 * 1024);
    expect(
      await tx.project.count({
        where: {
          entity: {
            code: { in: ["NHIT-EASTERN", "NHIT-SOUTHERN", "NHIT-WESTERN"] },
          },
        },
      }),
    ).toBe(28);
  });
});

test("seeds scope masters and illustrative transitions without overwriting edits", async () => {
  await inRolledBackTransaction(async (tx) => {
    const username = `admin-${randomUUID()}`;
    await seedWith(tx, { adminUsername: username, adminPassword: password });
    expect(
      await tx.claimType.count({
        where: { code: { in: CLAIM_TYPES.map((claimType) => claimType.code) } },
      }),
    ).toBe(9);
    expect(
      await tx.documentType.count({
        where: { name: { in: [...DOCUMENT_TYPES] } },
      }),
    ).toBe(11);
    expect(
      await tx.status.count({
        where: { name: { in: STATUSES.map((status) => status.name) } },
      }),
    ).toBe(12);
    expect(await tx.ageingBucket.count()).toBe(6);
    expect(await tx.statusTransition.count()).toBe(17);
    expect(
      await tx.ageingBucket.findFirstOrThrow({ where: { label: "over 90" } }),
    ).toMatchObject({
      minDays: 91,
      maxDays: null,
    });
    expect(
      await tx.documentType.findUniqueOrThrow({
        where: { name: "Closure Document" },
      }),
    ).toMatchObject({
      isClosureDocument: true,
    });
    const closing = await tx.statusTransition.findFirstOrThrow({
      where: { fromStatus: { name: "Under Review" }, actionKey: "close" },
      include: { allowedRoles: true, toStatus: true },
    });
    expect(closing.toStatus.name).toBe("Verified and Closed");
    expect(closing.requiresRemarks).toBe(true);
    expect(closing.requiresClosureDocument).toBe(true);
    expect(closing.allowedRoles.map((role) => role.key).sort()).toEqual([
      "HO_USER",
      "SUPER_ADMIN",
    ]);
    expect(
      await tx.status.findUniqueOrThrow({
        where: { name: "Reopen Requested" },
      }),
    ).toMatchObject({ category: "CLOSED" });
    expect(
      await tx.statusTransition.findFirstOrThrow({
        where: { fromStatus: { name: "Active/Open" }, actionKey: "submit" },
      }),
    ).toMatchObject({
      requiresRemarks: true,
      requiresSupportingDocument: true,
    });

    await tx.ageingBucket.update({
      where: { id: "968114a5-2269-5725-81ef-10bd016340be" },
      data: { label: "First week" },
    });
    await tx.statusTransition.update({
      where: { id: closing.id },
      data: { label: "Edited" },
    });
    await seedWith(tx, { adminUsername: username, adminPassword: password });
    expect(await tx.ageingBucket.count()).toBe(6);
    expect(
      (
        await tx.statusTransition.findUniqueOrThrow({
          where: { id: closing.id },
        })
      ).label,
    ).toBe("Edited");
    expect(await tx.statusTransition.count()).toBe(17);
  });
});
