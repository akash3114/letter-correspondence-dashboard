import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { Action, RoleKey } from "@/generated/prisma/client";
import {
  canViewDashboard,
  DASHBOARD_ROLES,
  landingPathFor,
  type AuthorizationUser,
} from "@/lib/authz";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  );

function user(role: RoleKey): AuthorizationUser {
  return {
    role: {
      key: role,
      permissions: [{ action: "view" as Action }],
    },
    scopeGrants: [],
  };
}

const calls = vi.hoisted(() => ({ count: 0 }));

vi.mock("@/lib/db", () => {
  const track = () => {
    calls.count += 1;
    return Promise.resolve([]);
  };
  return {
    db: {
      matter: {
        aggregate: () =>
          Promise.resolve({
            _count: { _all: 0 },
            _sum: {
              currentClaimedAmount: 0n,
              approvedAmount: 0n,
              rejectedAmount: 0n,
              settledAmount: 0n,
            },
          }),
        groupBy: track,
        findMany: track,
      },
      ageingBucket: { findMany: track },
      status: { findMany: track },
      entity: { findMany: track },
      project: { findMany: track },
      claimType: { findMany: track },
      party: { findMany: track },
      user: { findMany: track },
    },
  };
});

const { emptyDashboardData, getDashboardData } =
  await import("@/lib/analytics");

describe("dashboard capability", () => {
  it("names exactly SUPER_ADMIN and HO_USER as dashboard roles", () => {
    expect([...DASHBOARD_ROLES]).toEqual(["SUPER_ADMIN", "HO_USER"]);
    expect(DASHBOARD_ROLES).not.toContain("PROJECT_MANAGER");
  });

  it("allows admin and super admin, and denies project managers", () => {
    expect(canViewDashboard(user("SUPER_ADMIN"))).toBe(true);
    expect(canViewDashboard(user("HO_USER"))).toBe(true);
    expect(canViewDashboard(user("PROJECT_MANAGER"))).toBe(false);
  });

  it("ignores grants and permissions: the role key is the only input", () => {
    const denied: AuthorizationUser = {
      role: { key: "PROJECT_MANAGER", permissions: [{ action: "view" }] },
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["view", "export"],
        },
      ],
    };
    expect(canViewDashboard(denied)).toBe(false);
  });

  it("lands project managers on the register and admins on the dashboard", () => {
    expect(landingPathFor(user("PROJECT_MANAGER"))).toBe("/register");
    expect(landingPathFor(user("HO_USER"))).toBe("/dashboard");
    expect(landingPathFor(user("SUPER_ADMIN"))).toBe("/dashboard");
  });
});

describe("getDashboardData authorization", () => {
  it("returns an empty payload and runs no query for a project manager", async () => {
    calls.count = 0;
    const data = await getDashboardData(user("PROJECT_MANAGER") as never);

    expect(data).toEqual(emptyDashboardData());
    expect(data.total).toBe(0);
    expect(data.ageingBuckets).toEqual([]);
    expect(data.distributions.entity).toEqual([]);
    expect(calls.count).toBe(0);
  });

  it("still aggregates for admin and super admin roles", async () => {
    calls.count = 0;
    const data = await getDashboardData(user("HO_USER") as never);

    expect(calls.count).toBeGreaterThan(0);
    expect(data.total).toBe(0);
    expect(Array.isArray(data.monthlyTrends)).toBe(true);
  });
});

describe("route and landing enforcement", () => {
  const dashboard = source("app/(workspace)/dashboard/page.tsx");

  it("gates the dashboard page before any analytics call and redirects to /register", () => {
    expect(dashboard).toContain(
      'import { canViewDashboard } from "@/lib/authz";',
    );
    expect(dashboard).toContain(
      'if (!canViewDashboard(user)) redirect("/register");',
    );
    // The gate must come before the analytics query, so no aggregate is built
    // for a role that cannot view the dashboard.
    expect(dashboard.indexOf("canViewDashboard(user)")).toBeLessThan(
      dashboard.indexOf("await getDashboardData(user, filters)"),
    );
    expect(dashboard).toContain('import { redirect } from "next/navigation";');
  });

  it("keeps getDashboardData defense-in-depth even if a caller forgets the gate", () => {
    const analytics = source("lib/analytics.ts");
    expect(analytics).toContain("import { canViewDashboard, scopeWhere }");
    expect(analytics).toContain(
      "if (!canViewDashboard(user)) return emptyDashboardData();",
    );
  });

  it("derives the home redirect and both auth destinations from the session role", () => {
    const home = source("app/page.tsx");
    expect(home).toContain('import { landingPathFor } from "@/lib/authz";');
    expect(home).toContain("landingPathFor(user)");

    const actions = source("lib/auth/actions.ts");
    expect(actions).toContain(
      'redirect(user ? landingPathFor(user) : "/login")',
    );
    expect(actions).toContain("destination: landingPathFor(user)");
  });

  it("keeps the proxy presence-only, with no database role lookup", () => {
    const proxy = source("proxy.ts");
    // Constants and the idle-timeout ceiling are fine; a session/role lookup is
    // not: authorization stays in the page, data and auth layers.
    expect(proxy).not.toMatch(/@\/lib\/db/);
    expect(proxy).not.toMatch(
      /getCurrentUser|requireUser|canViewDashboard|canManageUsers/,
    );
    expect(proxy).not.toMatch(/roleKey|role\.key|\.role\b/);
  });
});
