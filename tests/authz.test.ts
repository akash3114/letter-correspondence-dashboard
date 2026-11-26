import { describe, expect, test } from "vitest";
import type { Action } from "@/generated/prisma/client";
import {
  can,
  canManageUsers,
  scopeWhere,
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
