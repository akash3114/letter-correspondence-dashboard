import { describe, expect, test } from "vitest";
import type { Action } from "@/generated/prisma/client";
import {
  can,
  canAny,
  canManageUsers,
  claimTypeScopeWhere,
  mergeEffectiveAccess,
  projectScopeWhere,
  scopeWhere,
  type AccessGrant,
  type AuthorizationUser,
} from "@/lib/authz";

function user(
  options: {
    role?: "SUPER_ADMIN" | "HO_USER" | "PROJECT_MANAGER";
    permissions?: Action[];
    grants?: AuthorizationUser["scopeGrants"];
  } = {},
): AuthorizationUser {
  return {
    role: {
      key: options.role ?? "HO_USER",
      permissions: (options.permissions ?? []).map((action) => ({ action })),
    },
    scopeGrants: options.grants ?? [],
  };
}

describe("can", () => {
  test("only Super Admins can manage user access, subject to denies", () => {
    expect(
      canManageUsers(user({ role: "HO_USER", permissions: ["configure"] })),
    ).toBe(false);
    expect(canManageUsers(user({ role: "SUPER_ADMIN" }))).toBe(true);
    expect(
      canManageUsers(
        user({
          role: "SUPER_ADMIN",
          grants: [
            {
              effect: "DENY",
              entityId: null,
              projectId: null,
              claimTypeId: null,
              actions: ["configure"],
            },
          ],
        }),
      ),
    ).toBe(false);
  });

  test("requires an assigned scope for role permissions", () => {
    const roleUser = user({
      role: "PROJECT_MANAGER",
      permissions: ["view", "edit"],
      grants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: "project-a",
          claimTypeId: null,
          actions: ["view"],
        },
      ],
    });
    expect(
      can(user({ role: "PROJECT_MANAGER", permissions: ["view"] }), "view", {
        projectId: "project-a",
      }),
    ).toBe(false);
    expect(can(roleUser, "view", { projectId: "project-a" })).toBe(true);
    expect(can(roleUser, "edit", { projectId: "project-a" })).toBe(true);
    expect(can(roleUser, "view", { projectId: "project-b" })).toBe(false);
    expect(can(user({ permissions: ["configure"] }), "configure")).toBe(true);
  });

  test("allows user grants only for the matching scope", () => {
    const scoped = user({
      grants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: "project-a",
          claimTypeId: null,
          actions: ["edit"],
        },
      ],
    });

    expect(can(scoped, "edit", { projectId: "project-a" })).toBe(true);
    expect(can(scoped, "edit", { projectId: "project-b" })).toBe(false);
    expect(can(scoped, "edit")).toBe(false);
  });

  test("a matching deny overrides role permissions, grants, and Super Admin", () => {
    const denied = {
      effect: "DENY" as const,
      entityId: "entity-a",
      projectId: null,
      claimTypeId: "type-a",
      actions: ["view"] as Action[],
    };
    const roleUser = user({
      permissions: ["view"],
      grants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["view"],
        },
        denied,
      ],
    });
    const adminUser = user({ role: "SUPER_ADMIN", grants: [denied] });

    expect(
      can(roleUser, "view", { entityId: "entity-a", claimTypeId: "type-a" }),
    ).toBe(false);
    expect(
      can(roleUser, "view", { entityId: "entity-a", claimTypeId: "type-b" }),
    ).toBe(true);
    expect(
      can(adminUser, "view", { entityId: "entity-a", claimTypeId: "type-a" }),
    ).toBe(false);
    expect(can(adminUser, "view", { entityId: "entity-b" })).toBe(true);
  });
});

describe("provider metadata isolation", () => {
  test("ignores provider-supplied role, state and grant claims", () => {
    const forgedProviderClaims = {
      roleId: "forged-super-admin",
      role: "SUPER_ADMIN",
      isActive: true,
      mustChangePassword: false,
      emailVerified: true,
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["configure", "view"],
        },
      ],
    };
    const forged = {
      ...user({ role: "HO_USER" }),
      session: { user: forgedProviderClaims },
      providerClaims: forgedProviderClaims,
    } as unknown as AuthorizationUser;

    expect(can(forged, "configure")).toBe(false);
    expect(can(forged, "view")).toBe(false);
    expect(canAny(forged, "configure")).toBe(false);
    expect(canAny(forged, "view")).toBe(false);
    expect(scopeWhere(forged, "view")).toEqual({ id: { in: [] } });
  });
});

describe("scopeWhere", () => {
  test("a global deny excludes all rows, even for Super Admin", () => {
    const admin = user({
      role: "SUPER_ADMIN",
      grants: [
        {
          effect: "DENY",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["view"],
        },
      ],
    });
    expect(can(admin, "view", { projectId: "project-a" })).toBe(false);
    expect(scopeWhere(admin, "view")).toEqual({ id: { in: [] } });
  });

  test("returns an impossible filter when there is no role or scope permission", () => {
    expect(scopeWhere(user(), "view")).toEqual({ id: { in: [] } });
  });

  test("combines scoped allow filters and deny exclusions", () => {
    const where = scopeWhere(
      user({
        grants: [
          {
            effect: "ALLOW",
            entityId: null,
            projectId: "project-a",
            claimTypeId: null,
            actions: ["view"],
          },
          {
            effect: "DENY",
            entityId: "entity-a",
            projectId: null,
            claimTypeId: null,
            actions: ["view"],
          },
        ],
      }),
      "view",
    );

    expect(where).toEqual({
      AND: [
        { OR: [{ projectId: "project-a" }] },
        { NOT: { OR: [{ entityId: "entity-a" }] } },
      ],
    });
  });

  test("applies deny filters even when the role has global access", () => {
    expect(
      scopeWhere(
        user({
          permissions: ["view"],
          grants: [
            {
              effect: "ALLOW",
              entityId: null,
              projectId: null,
              claimTypeId: null,
              actions: ["view"],
            },
            {
              effect: "DENY",
              entityId: null,
              projectId: "project-a",
              claimTypeId: null,
              actions: ["view"],
            },
          ],
        }),
        "view",
      ),
    ).toEqual({
      AND: [{}, { NOT: { OR: [{ projectId: "project-a" }] } }],
    });
  });
});

describe("canAny", () => {
  test("needs an applicable ALLOW grant, even when the role names the action", () => {
    expect(canAny(user(), "create")).toBe(false);
    expect(canAny(user({ permissions: ["create"] }), "create")).toBe(false);
    expect(
      canAny(
        user({
          grants: [
            {
              effect: "ALLOW",
              entityId: null,
              projectId: "project-a",
              claimTypeId: null,
              actions: ["view"],
            },
          ],
        }),
        "create",
      ),
    ).toBe(false);
  });

  test("accepts a grant that lists the action or any grant when the role allows it", () => {
    const grant = {
      effect: "ALLOW" as const,
      entityId: null,
      projectId: "project-a",
      claimTypeId: null,
      actions: ["view"] as Action[],
    };
    expect(
      canAny(user({ grants: [{ ...grant, actions: ["create"] }] }), "create"),
    ).toBe(true);
    expect(
      canAny(user({ permissions: ["create"], grants: [grant] }), "create"),
    ).toBe(true);
  });

  test("Super Admins and role-level configurers are allowed without grants", () => {
    expect(canAny(user({ role: "SUPER_ADMIN" }), "export")).toBe(true);
    expect(canAny(user({ permissions: ["configure"] }), "configure")).toBe(
      true,
    );
    expect(canAny(user(), "configure")).toBe(false);
  });

  test("a global deny blocks everything, while a scoped deny does not", () => {
    const scopedDeny = {
      effect: "DENY" as const,
      entityId: null,
      projectId: "project-b",
      claimTypeId: null,
      actions: ["create"] as Action[],
    };
    const admin = user({ role: "SUPER_ADMIN", grants: [scopedDeny] });
    expect(canAny(admin, "create")).toBe(true);
    expect(projectScopeWhere(admin, "create")).toEqual({
      AND: [{}, { NOT: { OR: [{ id: "project-b" }] } }],
    });

    const globallyDenied = user({
      role: "SUPER_ADMIN",
      grants: [
        {
          effect: "DENY",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["create"],
        },
      ],
    });
    expect(canAny(globallyDenied, "create")).toBe(false);
    expect(projectScopeWhere(globallyDenied, "create")).toEqual({
      id: { in: [] },
    });
  });
});

describe("projectScopeWhere", () => {
  test("a scoped create grant allows its project and no others", () => {
    const scoped = user({
      grants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: "project-a",
          claimTypeId: null,
          actions: ["create"],
        },
      ],
    });

    expect(canAny(scoped, "create")).toBe(true);
    expect(projectScopeWhere(scoped, "create")).toEqual({
      OR: [{ id: "project-a" }],
    });
    // The grant does not enable unrelated actions.
    expect(projectScopeWhere(scoped, "view")).toEqual({ id: { in: [] } });
  });

  test("maps entity-scoped grants onto entityId and projectId", () => {
    expect(
      projectScopeWhere(
        user({
          grants: [
            {
              effect: "ALLOW",
              entityId: "entity-a",
              projectId: "project-a",
              claimTypeId: null,
              actions: ["create"],
            },
          ],
        }),
        "create",
      ),
    ).toEqual({ OR: [{ entityId: "entity-a", id: "project-a" }] });
  });

  test("a scoped DENY removes only that project, even for global creators", () => {
    const deny = {
      effect: "DENY" as const,
      entityId: null,
      projectId: "project-b",
      claimTypeId: null,
      actions: ["create"] as Action[],
    };
    const globalCreator = user({
      permissions: ["create"],
      grants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["create"],
        },
        deny,
      ],
    });
    const expected = {
      AND: [{}, { NOT: { OR: [{ id: "project-b" }] } }],
    };

    expect(projectScopeWhere(globalCreator, "create")).toEqual(expected);
    expect(canAny(globalCreator, "create")).toBe(true);
    const admin = user({ role: "SUPER_ADMIN", grants: [deny] });
    expect(projectScopeWhere(admin, "create")).toEqual(expected);
    expect(canAny(admin, "create")).toBe(true);
    const serialized = JSON.stringify(projectScopeWhere(admin, "create"));
    expect(serialized).toContain("project-b");
    expect(serialized).not.toContain("project-a");
  });

  test("a claim-type-only ALLOW grant imposes no project constraint", () => {
    const where = projectScopeWhere(
      user({
        grants: [
          {
            effect: "ALLOW",
            entityId: null,
            projectId: null,
            claimTypeId: "type-a",
            actions: ["create"],
          },
        ],
      }),
      "create",
    );

    expect(where).not.toEqual({ id: { in: [] } });
    expect(JSON.stringify(where)).not.toContain('"id"');
    expect(JSON.stringify(where)).not.toContain('"entityId"');
  });

  test("a claim-type-only DENY is enforced on the matter, not the picker", () => {
    const userWithClaimDeny = user({
      permissions: ["create"],
      grants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["create"],
        },
        {
          effect: "DENY",
          entityId: null,
          projectId: null,
          claimTypeId: "type-a",
          actions: ["create"],
        },
      ],
    });

    const picker = projectScopeWhere(userWithClaimDeny, "create");
    expect(picker).not.toEqual({ id: { in: [] } });
    expect(JSON.stringify(picker)).not.toContain('"NOT"');
    expect(can(userWithClaimDeny, "create", { claimTypeId: "type-a" })).toBe(
      false,
    );
  });

  test("a role without grants, or a global DENY, yields an impossible filter", () => {
    expect(
      projectScopeWhere(user({ permissions: ["create"] }), "create"),
    ).toEqual({
      id: { in: [] },
    });
    const denied = user({
      role: "SUPER_ADMIN",
      grants: [
        {
          effect: "DENY",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["create"],
        },
      ],
    });
    expect(projectScopeWhere(denied, "create")).toEqual({ id: { in: [] } });
    expect(canAny(denied, "create")).toBe(false);
  });
});

describe("claimTypeScopeWhere", () => {
  test("limits the picker to claim types named by scoped create grants", () => {
    const scoped = user({
      grants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: "project-a",
          claimTypeId: "type-a",
          actions: ["create"],
        },
      ],
    });
    expect(claimTypeScopeWhere(scoped, "create")).toEqual({
      OR: [{ id: "type-a" }],
    });
  });

  test("allows every claim type when a grant has no claim-type constraint", () => {
    const byProject = user({
      grants: [
        {
          effect: "ALLOW",
          entityId: "entity-a",
          projectId: null,
          claimTypeId: null,
          actions: ["create"],
        },
      ],
    });
    expect(claimTypeScopeWhere(byProject, "create")).toEqual({});
    expect(
      can(byProject, "create", {
        entityId: "entity-a",
        projectId: "project-a",
        claimTypeId: "any-type",
      }),
    ).toBe(true);
  });

  test("excludes a globally denied claim type but keeps scoped project denies for the caller", () => {
    const deniedType = user({
      grants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["create"],
        },
        {
          effect: "DENY",
          entityId: null,
          projectId: null,
          claimTypeId: "type-b",
          actions: ["create"],
        },
        {
          effect: "DENY",
          entityId: "entity-a",
          projectId: null,
          claimTypeId: "type-c",
          actions: ["create"],
        },
      ],
    });
    expect(claimTypeScopeWhere(deniedType, "create")).toEqual({
      AND: [{}, { NOT: { OR: [{ id: "type-b" }] } }],
    });
    // The entity-scoped deny is applied when the full triple is known.
    expect(
      can(deniedType, "create", {
        entityId: "entity-a",
        projectId: "project-a",
        claimTypeId: "type-c",
      }),
    ).toBe(false);
    expect(
      can(deniedType, "create", {
        entityId: "entity-b",
        projectId: "project-b",
        claimTypeId: "type-c",
      }),
    ).toBe(true);
  });

  test("returns no options when create is globally denied or ungranted", () => {
    const denied = user({
      role: "SUPER_ADMIN",
      grants: [
        {
          effect: "DENY",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["create"],
        },
      ],
    });
    expect(claimTypeScopeWhere(denied, "create")).toEqual({ id: { in: [] } });
    expect(claimTypeScopeWhere(user(), "create")).toEqual({ id: { in: [] } });
    expect(
      claimTypeScopeWhere(user({ role: "SUPER_ADMIN" }), "create"),
    ).toEqual({});
  });
});

describe("mergeEffectiveAccess", () => {
  test("adds active custom-role permissions once and keeps system order", () => {
    const result = mergeEffectiveAccess({
      rolePermissions: [{ action: "view" }, { action: "edit" }],
      personalScopeGrants: [],
      customRole: {
        id: "custom-reviewer",
        isActive: true,
        permissions: [{ action: "view" }, { action: "approve" }],
        scopeGrants: [],
      },
    });

    expect(result.permissions).toEqual([
      { action: "view" },
      { action: "edit" },
      { action: "approve" },
    ]);
    expect(result.customRoleId).toBe("custom-reviewer");
  });

  test("ignores an inactive custom role but keeps personal grants", () => {
    const personalGrant: AccessGrant = {
      effect: "ALLOW",
      entityId: null,
      projectId: "project-a",
      claimTypeId: null,
      actions: ["view"],
    };
    const result = mergeEffectiveAccess({
      rolePermissions: [{ action: "view" }],
      personalScopeGrants: [personalGrant],
      customRole: {
        id: "custom-reviewer",
        isActive: false,
        permissions: [{ action: "approve" }],
        scopeGrants: [
          {
            effect: "ALLOW",
            entityId: null,
            projectId: "project-b",
            claimTypeId: null,
            actions: ["approve"],
          },
        ],
      },
    });

    expect(result.permissions).toEqual([{ action: "view" }]);
    expect(result.scopeGrants).toEqual([personalGrant]);
    expect(result.customRoleId).toBeNull();
  });

  test("filters configure from custom-role permissions and grants", () => {
    const result = mergeEffectiveAccess({
      rolePermissions: [{ action: "view" }],
      personalScopeGrants: [],
      customRole: {
        id: "custom-reviewer",
        isActive: true,
        permissions: [{ action: "configure" }, { action: "approve" }],
        scopeGrants: [
          {
            effect: "ALLOW",
            entityId: null,
            projectId: "project-a",
            claimTypeId: null,
            actions: ["configure", "view"],
          },
          {
            effect: "DENY",
            entityId: null,
            projectId: "project-b",
            claimTypeId: null,
            actions: ["configure"],
          },
        ],
      },
    });

    expect(result.permissions).toEqual([
      { action: "view" },
      { action: "approve" },
    ]);
    expect(result.scopeGrants).toEqual([
      {
        effect: "ALLOW",
        entityId: null,
        projectId: "project-a",
        claimTypeId: null,
        actions: ["view"],
      },
      {
        effect: "DENY",
        entityId: null,
        projectId: "project-b",
        claimTypeId: null,
        actions: [],
      },
    ]);
  });

  test("appends custom-role grants after personal grants and keeps denies effective", () => {
    const personalGrant: AccessGrant = {
      effect: "ALLOW",
      entityId: null,
      projectId: "project-a",
      claimTypeId: null,
      actions: ["view"],
    };
    const result = mergeEffectiveAccess({
      rolePermissions: [{ action: "view" }],
      personalScopeGrants: [personalGrant],
      customRole: {
        id: "custom-reviewer",
        isActive: true,
        permissions: [],
        scopeGrants: [
          {
            effect: "DENY",
            entityId: null,
            projectId: "project-a",
            claimTypeId: null,
            actions: ["view"],
          },
        ],
      },
    });

    expect(result.scopeGrants).toHaveLength(2);
    expect(result.scopeGrants[0]).toEqual(personalGrant);
    expect(
      can(
        {
          role: { key: "HO_USER", permissions: result.permissions },
          scopeGrants: result.scopeGrants,
        },
        "view",
        { projectId: "project-a" },
      ),
    ).toBe(false);
  });
});
