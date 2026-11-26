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
  action: Action,
  scope: AuthorizationScope,
) {
  if (!grant.actions.includes(action)) return false;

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
      (grant) => grant.effect === "DENY" && grantMatches(grant, action, scope),
    )
  ) {
    return false;
  }

  if (user.role.key === "SUPER_ADMIN") return true;
  if (
    user.role.permissions.some((permission) => permission.action === action)
  ) {
    return true;
  }

  return user.scopeGrants.some(
    (grant) => grant.effect === "ALLOW" && grantMatches(grant, action, scope),
  );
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
  const isRoleAllowed =
    user.role.key === "SUPER_ADMIN" ||
    user.role.permissions.some((permission) => permission.action === action);
  const allows = user.scopeGrants.filter(
    (grant) => grant.effect === "ALLOW" && grant.actions.includes(action),
  );

  const allowed: Prisma.MatterWhereInput = isRoleAllowed
    ? {}
    : allows.length > 0
      ? { OR: allows.map(grantWhere) }
      : { id: { in: [] } };

  if (denies.length === 0) return allowed;
  return {
    AND: [allowed, { NOT: { OR: denies.map(grantWhere) } }],
  };
}
