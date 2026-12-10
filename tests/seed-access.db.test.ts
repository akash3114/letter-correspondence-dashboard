import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";

import type { Prisma } from "@/generated/prisma/client";
import { verifyPassword } from "@/lib/auth/password";
import {
  ASSIGNMENTS,
  HO_ACCOUNT,
  PROJECT_MANAGER_ACCOUNTS,
} from "@/prisma/seed/assignments";
import { seedAccess } from "@/prisma/seed/access";
import { seedWith } from "@/prisma/seed/seed";
import { db } from "./support/test-db";

const temporaryPassword = `${randomUUID()}!A1`;

async function inRolledBackTransaction(
  run: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  const rollback = new Error("Roll back the access seed fixture.");
  await expect(
    db.$transaction(
      async (tx) => {
        await run(tx);
        throw rollback;
      },
      { timeout: 60_000 },
    ),
  ).rejects.toBe(rollback);
}

afterAll(async () => {
  await db.$disconnect();
});

test("seeds 18 project managers and one HO with exact grants and independent hashes", async () => {
  await inRolledBackTransaction(async (tx) => {
    const adminUsername = `access-admin-${randomUUID()}`;
    await seedWith(tx, {
      adminUsername,
      adminPassword: `${randomUUID()}!A1`,
    });
    const adminBefore = await tx.user.findUniqueOrThrow({
      where: { username: adminUsername },
    });

    const result = await seedAccess(tx, { temporaryPassword });
    expect(result).toMatchObject({
      projectManagers: 18,
      hoUsers: 1,
      projectGrants: 28,
      globalGrants: 1,
    });

    const users = await tx.user.findMany({
      where: {
        username: {
          in: [
            ...PROJECT_MANAGER_ACCOUNTS.map((account) => account.username),
            HO_ACCOUNT.username,
          ],
        },
      },
      include: {
        role: true,
        scopeGrants: true,
      },
    });
    expect(users).toHaveLength(19);
    expect(
      users.filter((user) => user.role.key === "PROJECT_MANAGER"),
    ).toHaveLength(18);
    expect(users.filter((user) => user.role.key === "HO_USER")).toHaveLength(1);

    const hashes = new Set<string>();
    for (const user of users) {
      expect(user.mustChangePassword).toBe(true);
      expect(user.passwordChangedAt).toBeNull();
      expect(user.isActive).toBe(true);
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect(await verifyPassword(user.passwordHash, temporaryPassword)).toBe(
        true,
      );
      hashes.add(user.passwordHash);
      expect(user.email?.split("@")[0]).toBe(user.username);
    }
    expect(hashes.size).toBe(19);

    const ho = users.find((user) => user.username === HO_ACCOUNT.username)!;
    expect(ho.displayName).toBe("Laxmi Khilnani");
    expect(ho.scopeGrants).toHaveLength(1);
    expect(ho.scopeGrants[0]).toMatchObject({
      effect: "ALLOW",
      entityId: null,
      projectId: null,
      claimTypeId: null,
    });
    expect(ho.scopeGrants[0].actions).not.toContain("view_audit");
    const hoRole = await tx.role.findUniqueOrThrow({
      where: { key: "HO_USER" },
      include: { permissions: true },
    });
    expect(
      hoRole.permissions.map((permission) => permission.action),
    ).not.toContain("view_audit");

    for (const account of PROJECT_MANAGER_ACCOUNTS) {
      const user = users.find((row) => row.username === account.username)!;
      expect(user.scopeGrants).toHaveLength(account.projectCodes.length);
      const grantedProjectIds = user.scopeGrants.flatMap((grant) =>
        grant.projectId ? [grant.projectId] : [],
      );
      const projects = await tx.project.findMany({
        where: { id: { in: grantedProjectIds } },
        select: { code: true },
      });
      expect(projects.map((project) => project.code).sort()).toEqual(
        account.projectCodes,
      );
      expect(
        user.scopeGrants.every(
          (grant) =>
            grant.effect === "ALLOW" &&
            grant.projectId !== null &&
            grant.entityId === null &&
            grant.claimTypeId === null,
        ),
      ).toBe(true);
    }

    expect(
      await tx.userScopeGrant.count({
        where: {
          userId: {
            in: users
              .filter((user) => user.role.key === "PROJECT_MANAGER")
              .map((user) => user.id),
          },
        },
      }),
    ).toBe(ASSIGNMENTS.length);

    const adminAfter = await tx.user.findUniqueOrThrow({
      where: { username: adminUsername },
    });
    expect(adminAfter.passwordHash).toBe(adminBefore.passwordHash);
    expect(adminAfter.mustChangePassword).toBe(adminBefore.mustChangePassword);
  });
});

test("preserves an Entra bootstrap Super Admin while seeding local access users", async () => {
  await inRolledBackTransaction(async (tx) => {
    const adminUsername = `access-entra-admin-${randomUUID()}`;
    const oid = randomUUID();
    const tenantId = randomUUID();
    await seedWith(tx, {
      adminUsername,
      adminAuthSource: "ENTRA",
      adminOid: oid,
      adminTenantId: tenantId,
    });
    const before = await tx.user.findUniqueOrThrow({
      where: { username: adminUsername },
      include: { accounts: true },
    });

    const result = await seedAccess(tx, {
      temporaryPassword,
      preserveUsername: adminUsername,
    });

    expect(result.projectManagers).toBe(18);
    const after = await tx.user.findUniqueOrThrow({
      where: { username: adminUsername },
      include: { accounts: true, role: true },
    });
    expect(after.role.key).toBe("SUPER_ADMIN");
    expect(after.authSource).toBe("ENTRA");
    expect(after.mustChangePassword).toBe(false);
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.accounts).toHaveLength(1);
    expect(after.accounts[0]).toMatchObject({
      providerId: "microsoft",
      accountId: oid.toLowerCase(),
      entraTenantId: tenantId.toLowerCase(),
    });
    expect(
      await tx.user.count({
        where: {
          authSource: "LOCAL",
          role: { key: "SUPER_ADMIN" },
          isActive: true,
        },
      }),
    ).toBe(0);
  });
});

test("is idempotent and replaces rather than duplicates grants", async () => {
  await inRolledBackTransaction(async (tx) => {
    await seedWith(tx, {
      adminUsername: `access-idempotent-${randomUUID()}`,
      adminPassword: `${randomUUID()}!A1`,
    });
    const first = await seedAccess(tx, { temporaryPassword });
    const second = await seedAccess(tx, { temporaryPassword });

    expect(second).toMatchObject({
      projectManagers: first.projectManagers,
      hoUsers: first.hoUsers,
      projectGrants: first.projectGrants,
      globalGrants: first.globalGrants,
    });
    expect(
      await tx.userScopeGrant.count({
        where: {
          user: {
            username: {
              in: [
                ...PROJECT_MANAGER_ACCOUNTS.map((account) => account.username),
                HO_ACCOUNT.username,
              ],
            },
          },
        },
      }),
    ).toBe(29);
  });
});

test("keeps credential accounts in step when resetting temporary passwords", async () => {
  await inRolledBackTransaction(async (tx) => {
    await seedWith(tx, {
      adminUsername: `access-reset-${randomUUID()}`,
      adminPassword: `${randomUUID()}!A1`,
    });
    await seedAccess(tx, { temporaryPassword });
    const usernames = [
      ...PROJECT_MANAGER_ACCOUNTS.map((account) => account.username),
      HO_ACCOUNT.username,
    ];
    const before = await tx.user.findMany({
      where: { username: { in: usernames } },
      select: { id: true, passwordHash: true },
    });
    const resetPassword = `${randomUUID()}!A1`;

    await seedAccess(tx, {
      temporaryPassword: resetPassword,
      resetCredentials: true,
    });

    const after = await tx.user.findMany({
      where: { username: { in: usernames } },
      select: {
        id: true,
        email: true,
        authEmail: true,
        passwordHash: true,
      },
    });
    expect(after).toHaveLength(before.length);
    for (const user of after) {
      const previous = before.find((candidate) => candidate.id === user.id)!;
      expect(user.passwordHash).not.toBe(previous.passwordHash);
      expect(await verifyPassword(user.passwordHash, resetPassword)).toBe(true);
      expect(user.authEmail).toBe(user.email);
      const accounts = await tx.account.findMany({
        where: { userId: user.id, providerId: "credential" },
      });
      expect(accounts).toHaveLength(1);
      expect(accounts[0]).toMatchObject({
        accountId: user.id,
        password: user.passwordHash,
      });
    }
  });
});

test("refuses to overwrite the preserved Super Admin username", async () => {
  await inRolledBackTransaction(async (tx) => {
    await seedWith(tx, {
      adminUsername: HO_ACCOUNT.username,
      adminPassword: `${randomUUID()}!A1`,
    });
    await expect(
      seedAccess(tx, {
        temporaryPassword,
        preserveUsername: HO_ACCOUNT.username,
      }),
    ).rejects.toThrow(/preserved/i);
  });
});
