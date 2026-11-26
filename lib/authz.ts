import type { Action, Prisma, RoleKey } from "@/generated/prisma/client";

export const ACTIONS = [
  "view",
  "create",
  "edit",
  "upload",
  "download",
  "submit",
  "verify",
  "approve",
  "close",
  "reopen",
  "reopen_request",
  "export",
  "view_audit",
  "configure",
] as const satisfies readonly Action[];

export type AuthorizationScope = {
  entityId?: string;
  projectId?: string;
  claimTypeId?: string;
};

export type AuthorizationUser = {
  role: {
    key: RoleKey;
    permissions: { action: Action }[];
  };
  scopeGrants: {
    effect: "ALLOW" | "DENY";
    entityId: string | null;
    projectId: string | null;
    claimTypeId: string | null;
    actions: Action[];
  }[];
};

function grantMatches(
  grant: AuthorizationUser["scopeGrants"][number],
  scope: AuthorizationScope,
) {
  return (
    (grant.entityId === null || grant.entityId === scope.entityId) &&
    (grant.projectId === null || grant.projectId === scope.projectId) &&
    (grant.claimTypeId === null || grant.claimTypeId === scope.claimTypeId)
  );
}

export function can(
  user: AuthorizationUser,
  action: Action,
  scope: AuthorizationScope = {},
): boolean {
  if (
    user.scopeGrants.some(
      (grant) =>
        grant.effect === "DENY" &&
        grant.actions.includes(action) &&
        grantMatches(grant, scope),
    )
  ) {
    return false;
  }

  if (user.role.key === "SUPER_ADMIN") return true;
  const roleAllows = user.role.permissions.some(
    (permission) => permission.action === action,
  );
  if (action === "configure" && roleAllows) return true;
  return user.scopeGrants.some(
    (grant) =>
      grant.effect === "ALLOW" &&
      grantMatches(grant, scope) &&
      (roleAllows || grant.actions.includes(action)),
  );
}

export function canManageUsers(user: AuthorizationUser): boolean {
  return user.role.key === "SUPER_ADMIN" && can(user, "configure");
}

function grantWhere(
  grant: AuthorizationUser["scopeGrants"][number],
): Prisma.MatterWhereInput {
  return {
    ...(grant.entityId ? { entityId: grant.entityId } : {}),
    ...(grant.projectId ? { projectId: grant.projectId } : {}),
    ...(grant.claimTypeId ? { claimTypeId: grant.claimTypeId } : {}),
  };
}

export function scopeWhere(
  user: AuthorizationUser,
  action: Action,
): Prisma.MatterWhereInput {
  const denies = user.scopeGrants.filter(
    (grant) => grant.effect === "DENY" && grant.actions.includes(action),
  );
  if (
    denies.some(
      (grant) => !grant.entityId && !grant.projectId && !grant.claimTypeId,
    )
  ) {
    return { id: { in: [] } };
  }
  const isRoleAllowed = user.role.permissions.some(
    (permission) => permission.action === action,
  );
  const allows = user.scopeGrants.filter(
    (grant) =>
      grant.effect === "ALLOW" &&
      (isRoleAllowed || grant.actions.includes(action)),
  );
  const globalAllow = allows.some(
    (grant) => !grant.entityId && !grant.projectId && !grant.claimTypeId,
  );

  const allowed: Prisma.MatterWhereInput =
    user.role.key === "SUPER_ADMIN" ||
    (action === "configure" && isRoleAllowed) ||
    globalAllow
      ? {}
      : allows.length > 0
        ? { OR: allows.map(grantWhere) }
        : { id: { in: [] } };

  if (denies.length === 0) return allowed;
  return {
    AND: [allowed, { NOT: { OR: denies.map(grantWhere) } }],
  };
}
