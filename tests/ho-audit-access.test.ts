import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Action, RoleKey } from "@/generated/prisma/client";
import { can, canAny, type AuthorizationUser } from "@/lib/authz";
import { isNavigationItemVisible } from "@/lib/navigation";
import { ROLE_DEFAULTS } from "@/prisma/seed/roles";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  );

function fromRoleDefaults(key: RoleKey): AuthorizationUser {
  const actions = [...ROLE_DEFAULTS[key].actions] as Action[];
  return {
    role: {
      key,
      permissions: actions.map((action) => ({ action })),
    },
    scopeGrants: [
      {
        effect: "ALLOW",
        entityId: null,
        projectId: null,
        claimTypeId: null,
        actions,
      },
    ],
  };
}

describe("HO audit access defaults", () => {
  it("never seeds view_audit for HO or Project Managers", () => {
    expect(ROLE_DEFAULTS.HO_USER.actions).not.toContain("view_audit");
    expect(ROLE_DEFAULTS.PROJECT_MANAGER.actions).not.toContain("view_audit");
    expect(ROLE_DEFAULTS.SUPER_ADMIN.actions).toContain("view_audit");
  });

  it("denies HO audit with the default role and global grant", () => {
    const ho = fromRoleDefaults("HO_USER");

    expect(ho.scopeGrants[0].actions).not.toContain("view_audit");
    expect(canAny(ho, "view_audit")).toBe(false);
    expect(can(ho, "view_audit", { projectId: "project-1" })).toBe(false);
    expect(canAny(ho, "view")).toBe(true);
  });

  it("keeps audit access for Super Admins and denies Project Managers", () => {
    expect(canAny(fromRoleDefaults("SUPER_ADMIN"), "view_audit")).toBe(true);
    expect(canAny(fromRoleDefaults("PROJECT_MANAGER"), "view_audit")).toBe(
      false,
    );
  });
});

describe("HO audit navigation and route guard", () => {
  it("hides the audit navigation entry unless the permission is held", () => {
    const sidebar = source("components/app-sidebar.tsx");
    const layout = source("app/(workspace)/layout.tsx");
    expect(sidebar).toContain("isNavigationItemVisible(href,");
    expect(layout).toContain('canViewAudit={canAny(user, "view_audit")}');
  });

  it("keeps audit visible for permission holders without user management", () => {
    expect(
      isNavigationItemVisible("/admin/audit", {
        canManageUsers: false,
        canViewAudit: true,
        canViewDashboard: true,
      }),
    ).toBe(true);
    expect(
      isNavigationItemVisible("/admin/audit", {
        canManageUsers: true,
        canViewAudit: false,
        canViewDashboard: true,
      }),
    ).toBe(false);
    expect(
      isNavigationItemVisible("/admin/users", {
        canManageUsers: false,
        canViewAudit: true,
        canViewDashboard: true,
      }),
    ).toBe(false);
    expect(
      isNavigationItemVisible("/register", {
        canManageUsers: false,
        canViewAudit: false,
        canViewDashboard: false,
      }),
    ).toBe(true);
  });

  it("keeps /admin/audit server-blocked with a 404", () => {
    const auditPage = source("app/(workspace)/admin/audit/page.tsx");
    expect(auditPage).toContain('if (!canAny(user, "view_audit")) notFound();');
    expect(auditPage).toContain('from "next/navigation"');
  });
});
