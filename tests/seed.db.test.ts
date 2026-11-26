import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";

import type { Prisma } from "@/generated/prisma/client";
import { verifyPassword } from "@/lib/auth/password";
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

    const admin = await tx.user.findUniqueOrThrow({
      where: { username },
      include: { role: true },
    });
    expect(admin.role.key).toBe("SUPER_ADMIN");
    expect(admin.mustChangePassword).toBe(true);
    expect(admin.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(admin.passwordHash, password)).toBe(true);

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
