import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";

import type { Prisma } from "@/generated/prisma/client";
import { removeHoAuditAccess } from "@/prisma/seed/ho-audit";
import { seedWith } from "@/prisma/seed/seed";
import { db } from "./support/test-db";

const password = `${randomUUID()}!A1`;

async function inRolledBackTransaction(
  run: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  const rollback = new Error("Roll back the HO audit fixture.");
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

test("the normal seed corrects legacy HO audit access idempotently", async () => {
  await inRolledBackTransaction(async (tx) => {
    const adminUsername = `ho-audit-${randomUUID()}`;
    await seedWith(tx, { adminUsername, adminPassword: password });
    const hoRole = await tx.role.findUniqueOrThrow({
      where: { key: "HO_USER" },
    });
    const adminRole = await tx.role.findUniqueOrThrow({
      where: { key: "SUPER_ADMIN" },
    });
    const adminAudit = await tx.rolePermission.findFirst({
      where: { roleId: adminRole.id, action: "view_audit" },
    });
    if (!adminAudit) {
      await tx.rolePermission.create({
        data: { roleId: adminRole.id, action: "view_audit" },
      });
    }
    const project = await tx.project.findFirstOrThrow({ select: { id: true } });

    // Simulate a database seeded before HO lost audit access.
    await tx.rolePermission.create({
      data: { roleId: hoRole.id, action: "view_audit" },
    });
    const hoUser = await tx.user.create({
      data: {
        username: `legacy-ho-${randomUUID()}`,
        displayName: "Legacy HO",
        passwordHash: "not-used-in-this-test",
        roleId: hoRole.id,
        mustChangePassword: false,
      },
    });
    const globalGrant = await tx.userScopeGrant.create({
      data: {
        userId: hoUser.id,
        effect: "ALLOW",
        entityId: null,
        projectId: null,
        claimTypeId: null,
        actions: ["view", "view_audit"],
      },
    });
    const projectGrant = await tx.userScopeGrant.create({
      data: {
        userId: hoUser.id,
        effect: "ALLOW",
        entityId: null,
        projectId: project.id,
        claimTypeId: null,
        actions: ["edit", "view_audit"],
      },
    });

    // A normal seed (not a reset) must apply the narrow security correction.
    await expect(
      seedWith(tx, { adminUsername, adminPassword: password }),
    ).resolves.toEqual({ rolesCreated: [], adminCreated: false });

    expect(
      await tx.rolePermission.findMany({
        where: { roleId: hoRole.id, action: "view_audit" },
      }),
    ).toHaveLength(0);
    expect(
      (
        await tx.userScopeGrant.findUniqueOrThrow({
          where: { id: globalGrant.id },
        })
      ).actions,
    ).toEqual(["view"]);
    expect(
      (
        await tx.userScopeGrant.findUniqueOrThrow({
          where: { id: projectGrant.id },
        })
      ).actions,
    ).toEqual(["edit"]);
    expect(
      await tx.rolePermission.findMany({
        where: { roleId: adminRole.id, action: "view_audit" },
      }),
    ).toHaveLength(1);

    await expect(removeHoAuditAccess(tx)).resolves.toEqual({
      rolePermissions: 0,
      grantActions: 0,
    });
  });
});
