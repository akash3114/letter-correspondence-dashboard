import { describe, expect, test } from "vitest";
import type { Action } from "@/generated/prisma/client";
import { can, scopeWhere, type AuthorizationUser } from "@/lib/authz";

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
  test("allows actions granted to the role", () => {
    expect(can(user({ permissions: ["view"] }), "view")).toBe(true);
    expect(can(user(), "view")).toBe(false);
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
    const roleUser = user({ permissions: ["view"], grants: [denied] });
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
