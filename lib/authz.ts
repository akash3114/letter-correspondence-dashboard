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

export type AccessGrant = {
  effect: "ALLOW" | "DENY";
  entityId: string | null;
  projectId: string | null;
  claimTypeId: string | null;
  actions: Action[];
};

export type EffectiveAccessInput = {
  rolePermissions: readonly { action: Action }[];
  personalScopeGrants: readonly AccessGrant[];
  customRole: {
    id: string;
    isActive: boolean;
    permissions: readonly { action: Action }[];
    scopeGrants: readonly AccessGrant[];
  } | null;
};

export type EffectiveAccess = {
  permissions: { action: Action }[];
  scopeGrants: AccessGrant[];
  customRoleId: string | null;
};

export function mergeEffectiveAccess(
  input: EffectiveAccessInput,
): EffectiveAccess {
  const customRole = input.customRole?.isActive ? input.customRole : null;
  const permissions = [...input.rolePermissions];

  if (customRole) {
    for (const permission of customRole.permissions) {
      if (
        permission.action !== "configure" &&
        !permissions.some((existing) => existing.action === permission.action)
      ) {
        permissions.push(permission);
      }
    }
  }

  const customGrants = (customRole?.scopeGrants ?? []).map((grant) => ({
    effect: grant.effect,
    entityId: grant.entityId,
    projectId: grant.projectId,
    claimTypeId: grant.claimTypeId,
    actions: grant.actions.filter((action) => action !== "configure"),
  }));

  return {
    permissions,
    scopeGrants: [...input.personalScopeGrants, ...customGrants],
    customRoleId: customRole?.id ?? null,
  };
}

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

/** True when the action is permitted in at least one scope. Scoped denies are
 * applied to individual rows by `scopeWhere`, not here. */
export function canAny(user: AuthorizationUser, action: Action): boolean {
  if (
    user.scopeGrants.some(
      (grant) =>
        grant.effect === "DENY" &&
        grant.actions.includes(action) &&
        !grant.entityId &&
        !grant.projectId &&
        !grant.claimTypeId,
    )
  ) {
    return false;
  }

  if (user.role.key === "SUPER_ADMIN") return true;
  const isRoleAllowed = user.role.permissions.some(
    (permission) => permission.action === action,
  );
  if (action === "configure" && isRoleAllowed) return true;
  return user.scopeGrants.some(
    (grant) =>
      grant.effect === "ALLOW" &&
      (isRoleAllowed || grant.actions.includes(action)),
  );
}

export function canManageUsers(user: AuthorizationUser): boolean {
  return user.role.key === "SUPER_ADMIN" && can(user, "configure");
}

/**
 * Roles that may open the analytics dashboard. `HO_USER` is the Head Office
 * admin role; `PROJECT_MANAGER` works only in the claims register. Only these
 * three role keys exist (prisma/seed/roles.ts), so an exhaustive list keeps the
 * intent explicit and fails to compile when a role is added.
 */
export const DASHBOARD_ROLES = [
  "SUPER_ADMIN",
  "HO_USER",
] as const satisfies readonly RoleKey[];

/** Minimal role shape shared by `AuthorizationUser` and the session user. */
type RoleHolder = { role: { key: RoleKey } };

/**
 * Pure dashboard capability. Authorization for the dashboard route and for
 * `getDashboardData` is derived from the session role only — never from request
 * input — so a project manager cannot reach analytics by URL alone.
 */
export function canViewDashboard(user: RoleHolder): boolean {
  return (DASHBOARD_ROLES as readonly RoleKey[]).includes(user.role.key);
}

/**
 * Server-owned landing destination for a signed-in user. The role comes from
 * the database session, so it cannot be influenced by form data, query strings
 * or any other request input (no open-redirect surface).
 */
export function landingPathFor(user: RoleHolder): string {
  return canViewDashboard(user) ? "/dashboard" : "/register";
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

function projectGrantWhere(
  grant: AuthorizationUser["scopeGrants"][number],
): Prisma.ProjectWhereInput {
  // A claim-type-only grant imposes no project constraint; the claim type is
  // checked against the matter itself once a project has been selected.
  return {
    ...(grant.entityId ? { entityId: grant.entityId } : {}),
    ...(grant.projectId ? { id: grant.projectId } : {}),
  };
}

/** Project-level equivalent of `scopeWhere` for create pickers. */
export function projectScopeWhere(
  user: AuthorizationUser,
  action: Action,
): Prisma.ProjectWhereInput {
  if (
    user.scopeGrants.some(
      (grant) =>
        grant.effect === "DENY" &&
        grant.actions.includes(action) &&
        !grant.entityId &&
        !grant.projectId &&
        !grant.claimTypeId,
    )
  ) {
    return { id: { in: [] } };
  }

  // Claim-type-only DENYs cannot constrain a project picker: they are enforced
  // on the matter after the project and claim type are known.
  const denies = user.scopeGrants.filter(
    (grant) =>
      grant.effect === "DENY" &&
      grant.actions.includes(action) &&
      (Boolean(grant.entityId) || Boolean(grant.projectId)),
  );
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

  const allowed: Prisma.ProjectWhereInput =
    user.role.key === "SUPER_ADMIN" ||
    (action === "configure" && isRoleAllowed) ||
    globalAllow
      ? {}
      : allows.length > 0
        ? { OR: allows.map(projectGrantWhere) }
        : { id: { in: [] } };

  if (denies.length === 0) return allowed;
  return {
    AND: [allowed, { NOT: { OR: denies.map(projectGrantWhere) } }],
  };
}

/**
 * Claim-type equivalent of `projectScopeWhere` for create pickers. Claim types
 * are global reference data (they have no entity/project relation), so an
 * ALLOW grant without a claimTypeId permits every claim type and a scoped
 * entity/project DENY is enforced by the project picker and the Server Action
 * once a project is selected. Only claim-type-specific grants constrain this
 * picker; the Server Action re-checks the full triple with `can()`.
 */
export function claimTypeScopeWhere(
  user: AuthorizationUser,
  action: Action,
): Prisma.ClaimTypeWhereInput {
  if (
    user.scopeGrants.some(
      (grant) =>
        grant.effect === "DENY" &&
        grant.actions.includes(action) &&
        !grant.entityId &&
        !grant.projectId &&
        !grant.claimTypeId,
    )
  ) {
    return { id: { in: [] } };
  }

  const denies = user.scopeGrants.filter(
    (grant) =>
      grant.effect === "DENY" &&
      grant.actions.includes(action) &&
      Boolean(grant.claimTypeId) &&
      !grant.entityId &&
      !grant.projectId,
  );
  const isRoleAllowed = user.role.permissions.some(
    (permission) => permission.action === action,
  );
  const allows = user.scopeGrants.filter(
    (grant) =>
      grant.effect === "ALLOW" &&
      (isRoleAllowed || grant.actions.includes(action)),
  );
  const globalAllow =
    user.role.key === "SUPER_ADMIN" ||
    (action === "configure" && isRoleAllowed) ||
    allows.some((grant) => !grant.claimTypeId);
  const specificAllows = allows.flatMap((grant) =>
    grant.claimTypeId ? [{ id: grant.claimTypeId }] : [],
  );

  const allowed: Prisma.ClaimTypeWhereInput = globalAllow
    ? {}
    : specificAllows.length > 0
      ? { OR: specificAllows }
      : { id: { in: [] } };

  if (denies.length === 0) return allowed;
  return {
    AND: [
      allowed,
      {
        NOT: {
          OR: denies.flatMap((grant) =>
            grant.claimTypeId ? [{ id: grant.claimTypeId }] : [],
          ),
        },
      },
    ],
  };
}
