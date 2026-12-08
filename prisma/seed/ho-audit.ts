import type { Prisma } from "../../generated/prisma/client";

export type HoAuditCorrection = {
  rolePermissions: number;
  grantActions: number;
};

/**
 * Idempotent security correction for databases seeded before Head Office lost
 * audit access. It removes `view_audit` from the HO role and strips that one
 * action from HO users' allow grants. Other roles, actions and scopes are
 * untouched, so re-running it is safe.
 */
export async function removeHoAuditAccess(
  tx: Prisma.TransactionClient,
): Promise<HoAuditCorrection> {
  const role = await tx.role.findUnique({
    where: { key: "HO_USER" },
    select: { id: true },
  });
  if (!role) return { rolePermissions: 0, grantActions: 0 };

  const removedPermission = await tx.rolePermission.deleteMany({
    where: { roleId: role.id, action: "view_audit" },
  });

  const hoUsers = await tx.user.findMany({
    where: { roleId: role.id },
    select: { id: true },
  });
  if (hoUsers.length === 0) {
    return { rolePermissions: removedPermission.count, grantActions: 0 };
  }

  const grants = await tx.userScopeGrant.findMany({
    where: {
      userId: { in: hoUsers.map((user) => user.id) },
      effect: "ALLOW",
      actions: { has: "view_audit" },
    },
    select: { id: true, actions: true },
  });

  for (const grant of grants) {
    await tx.userScopeGrant.update({
      where: { id: grant.id },
      data: {
        actions: {
          set: grant.actions.filter((action) => action !== "view_audit"),
        },
      },
    });
  }

  return {
    rolePermissions: removedPermission.count,
    grantActions: grants.length,
  };
}
