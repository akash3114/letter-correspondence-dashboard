import { describe, expect, it } from "vitest";
import type { Action } from "@/generated/prisma/client";
import {
  adminEmptyState,
  adminPeopleHref,
  filterAdminPeople,
  parseAdminPeopleFilters,
  projectScopeSummary,
  summarizeAdminPeople,
  type AdminDirectoryUser,
} from "@/lib/admin-users";

function person(
  overrides: Partial<AdminDirectoryUser> = {},
): AdminDirectoryUser {
  return {
    id: "person-1",
    displayName: "Laxmi Khilnani",
    username: "laxmikhilnani.os",
    email: "laxmi@example.com",
    authSource: "LOCAL",
    roleKey: "HO_USER",
    isActive: true,
    mustChangePassword: false,
    ...overrides,
  };
}

describe("admin people filters", () => {
  it("normalises supported filters and ignores unknown values", () => {
    expect(parseAdminPeopleFilters({})).toEqual({
      q: "",
      role: "all",
      status: "all",
      authSource: "all",
      person: null,
    });
    expect(
      parseAdminPeopleFilters({
        q: ["  Laxmi  "],
        role: ["HO_USER", "PROJECT_MANAGER"],
        status: "inactive",
        person: "  person-1  ",
      }),
    ).toEqual({
      q: "Laxmi",
      role: "HO_USER",
      status: "inactive",
      authSource: "all",
      person: "person-1",
    });
    expect(
      parseAdminPeopleFilters({
        role: "ADMIN",
        status: "unknown",
        q: "   ",
        person: "",
      }),
    ).toEqual({
      q: "",
      role: "all",
      status: "all",
      authSource: "all",
      person: null,
    });
  });

  it("builds canonical, shareable people links", () => {
    expect(adminPeopleHref({})).toBe("/admin/users");
    expect(
      adminPeopleHref({
        q: "legal fees",
        role: "PROJECT_MANAGER",
        status: "active",
      }),
    ).toBe("/admin/users?q=legal+fees&role=PROJECT_MANAGER&status=active");
    expect(adminPeopleHref({ tab: "roles" })).toBe("/admin/users?tab=roles");
    expect(adminPeopleHref({ person: "person-1" })).toBe(
      "/admin/users?person=person-1#manage-user",
    );
    expect(
      adminPeopleHref({
        tab: "people",
        q: "asha",
        person: "person-2",
      }),
    ).toBe("/admin/users?q=asha&person=person-2#manage-user");
  });

  it("filters by search text, role and account status together", () => {
    const people = [
      person(),
      person({
        id: "person-2",
        displayName: "Asha Rao",
        username: "asha.rao",
        email: "asha@example.com",
        roleKey: "PROJECT_MANAGER",
        isActive: false,
      }),
      person({
        id: "person-3",
        displayName: "Super Admin",
        username: "admin",
        email: null,
        roleKey: "SUPER_ADMIN",
      }),
    ];

    expect(
      filterAdminPeople(people, {
        q: "asha",
        role: "all",
        status: "all",
        authSource: "all",
        person: null,
      }).map((item) => item.id),
    ).toEqual(["person-2"]);
    expect(
      filterAdminPeople(people, {
        q: "example.com",
        role: "PROJECT_MANAGER",
        status: "inactive",
        authSource: "all",
        person: null,
      }).map((item) => item.id),
    ).toEqual(["person-2"]);
    expect(
      filterAdminPeople(people, {
        q: "ADMIN",
        role: "SUPER_ADMIN",
        status: "active",
        authSource: "all",
        person: null,
      }).map((item) => item.id),
    ).toEqual(["person-3"]);
  });

  it("filters by sign-in source", () => {
    const people = [
      person(),
      person({ id: "entra", username: "entra.user", authSource: "ENTRA" }),
    ];

    expect(
      filterAdminPeople(people, {
        q: "",
        role: "all",
        status: "all",
        authSource: "ENTRA",
        person: null,
      }).map((item) => item.id),
    ).toEqual(["entra"]);
    expect(
      filterAdminPeople(people, {
        q: "",
        role: "all",
        status: "all",
        authSource: "LOCAL",
        person: null,
      }).map((item) => item.id),
    ).toEqual(["person-1"]);
  });

  it("searches the visible email case-insensitively and tolerates a missing email", () => {
    const people = [
      person({ email: "Laxmi@Example.com" }),
      person({ id: "no-email", email: null }),
    ];

    expect(
      filterAdminPeople(people, {
        q: "LAXMI@example",
        role: "all",
        status: "all",
        authSource: "all",
        person: null,
      }).map((item) => item.id),
    ).toEqual(["person-1"]);
    expect(
      filterAdminPeople(people, {
        q: "",
        role: "all",
        status: "all",
        authSource: "all",
        person: null,
      }),
    ).toHaveLength(2);
  });

  it("counts every role, total people and active state", () => {
    const summary = summarizeAdminPeople([
      person(),
      person({ id: "pm-1", roleKey: "PROJECT_MANAGER" }),
      person({ id: "pm-2", roleKey: "PROJECT_MANAGER", isActive: false }),
      person({ id: "admin", roleKey: "SUPER_ADMIN" }),
    ]);

    expect(summary).toEqual({
      total: 4,
      active: 3,
      inactive: 1,
      byRole: {
        SUPER_ADMIN: 1,
        HO_USER: 1,
        PROJECT_MANAGER: 2,
      },
    });
  });
});

describe("admin project scope", () => {
  const projects = [
    { id: "p-1", code: "KRK" },
    { id: "p-2", code: "NH48" },
    { id: "p-3", code: "GQ" },
  ];
  const grant = (
    projectId: string | null,
    effect: "ALLOW" | "DENY" = "ALLOW",
  ) => ({
    effect,
    entityId: null,
    projectId,
    claimTypeId: null,
    actions: ["view"] as Action[],
  });

  it("states All projects for Super Admins and HO users", () => {
    expect(
      projectScopeSummary({
        roleKey: "SUPER_ADMIN",
        grants: [],
        projects,
      }),
    ).toMatchObject({ kind: "all", count: 3, codes: [] });
    expect(
      projectScopeSummary({ roleKey: "HO_USER", grants: [], projects }),
    ).toMatchObject({ kind: "all", count: 3, codes: [] });
  });

  it("lists distinct project codes and a count for project managers", () => {
    expect(
      projectScopeSummary({
        roleKey: "PROJECT_MANAGER",
        grants: [
          grant("p-1"),
          grant("p-1"),
          grant("p-2"),
          grant("p-3", "DENY"),
        ],
        projects,
      }),
    ).toEqual({ kind: "projects", count: 2, codes: ["KRK", "NH48"] });
  });

  it("expands an entity-wide grant to that entity's projects", () => {
    expect(
      projectScopeSummary({
        roleKey: "PROJECT_MANAGER",
        grants: [{ ...grant(null), entityId: "entity-1" }],
        projects: [
          { id: "p-1", code: "KRK", entityId: "entity-1" },
          { id: "p-2", code: "NH48", entityId: "entity-1" },
          { id: "p-3", code: "GQ", entityId: "entity-2" },
        ],
      }),
    ).toEqual({ kind: "projects", count: 2, codes: ["KRK", "NH48"] });
  });

  it("explains when a project manager has no assigned projects", () => {
    expect(
      projectScopeSummary({
        roleKey: "PROJECT_MANAGER",
        grants: [],
        projects,
      }),
    ).toEqual({ kind: "none", count: 0, codes: [] });
  });

  it("treats a global allow grant as All projects for a project manager", () => {
    expect(
      projectScopeSummary({
        roleKey: "PROJECT_MANAGER",
        grants: [grant(null)],
        projects,
      }),
    ).toEqual({ kind: "all", count: 3, codes: [] });
  });
});

describe("admin people empty states", () => {
  it("offers a way back when filters match nobody", () => {
    expect(adminEmptyState(true)).toEqual({
      title: "No people match these filters.",
      body: "Try a different name, email, role or account status.",
      action: "Clear filters",
    });
  });

  it("invites the first account when nobody exists yet", () => {
    expect(adminEmptyState(false)).toEqual({
      title: "No accounts yet.",
      body: "Create the first account with the form above. The person can change their temporary password at first sign-in.",
      action: "Add a person",
    });
  });
});
