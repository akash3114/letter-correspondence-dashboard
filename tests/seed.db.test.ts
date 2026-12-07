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
