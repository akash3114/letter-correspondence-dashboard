import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  getRedirectUrl,
  unstable_getResponseFromNextConfig,
} from "next/experimental/testing/server";
import nextConfig from "../next.config";
import { registerRedirectHref } from "@/lib/matters";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  );

describe("canonical routes", () => {
  it("preserves the query on /claims -> /register without leaking dashboard filters", () => {
    expect(registerRedirectHref({})).toBe("/register");
    expect(
      registerRedirectHref({
        number: " NH48/2026 ",
        status: ["Open", "Closed"],
        sort: "number",
        legacyFlag: "1",
        df_status: ["must-not-leak"],
        df_q: "also-must-not-leak",
      }),
    ).toBe(
      "/register?number=+NH48%2F2026+&status=Open&status=Closed&sort=number&legacyFlag=1",
    );
    expect(registerRedirectHref({ q: ["first", "second"] })).toBe(
      "/register?q=first&q=second",
    );
  });

  it("redirects legacy list routes with permanentRedirect and awaited searchParams", () => {
    for (const page of [
      "app/(workspace)/claims/page.tsx",
      "app/(workspace)/correspondence/page.tsx",
    ]) {
      const text = source(page);
      expect(text).toContain('from "next/navigation"');
      expect(text).toContain("permanentRedirect");
      expect(text).toContain("return permanentRedirect(registerRedirectHref");
      expect(text).toContain("searchParams: Promise<SearchParams>");
      expect(text).toContain("<Suspense fallback={<PageLoading />}>");
    }
  });

  it("permanently redirects /admin/roles from config with a canonical 308", async () => {
    const redirects = await nextConfig.redirects?.();
    const legacyRoles = redirects?.find(
      (redirect) => redirect.source === "/admin/roles",
    );

    expect(legacyRoles).toMatchObject({
      source: "/admin/roles",
      destination: "/admin/users?tab=roles",
      permanent: true,
    });
    // No conditionals: every incoming query param is carried through, while
    // the destination's tab=roles overrides any legacy tab value.
    expect(legacyRoles?.has).toBeUndefined();
    expect(legacyRoles?.missing).toBeUndefined();
    expect(legacyRoles?.statusCode).toBeUndefined();

    // Exercise Next's own config routing: 308, canonical destination, query
    // preserved, and an incoming tab overridden. (This experimental helper
    // comma-joins repeated keys, so repeated-key preservation is asserted
    // against the live server instead.)
    const response = await unstable_getResponseFromNextConfig({
      url: "https://example.com/admin/roles?tab=people&legacy=1",
      nextConfig,
    });
    expect(response.status).toBe(308);
    expect(getRedirectUrl(response)).toBe(
      "https://example.com/admin/users?tab=roles&legacy=1",
    );
  });

  it("permanently redirects /admin/roles to the roles tab", () => {
    const rolesRedirect = source("app/(workspace)/admin/roles/page.tsx");
    expect(rolesRedirect).toContain("permanentRedirect");
    expect(rolesRedirect).toContain("legacyRolesRedirectHref");
    expect(rolesRedirect).toContain("searchParams: Promise<AdminSearchParams>");
    expect(rolesRedirect).toContain("export const instant = false");
  });

  it("keeps the legacy /matters redirect permanent and query-preserving", () => {
    const mattersRedirect = source(
      "app/(workspace)/matters/[[...path]]/page.tsx",
    );
    expect(mattersRedirect).toContain("permanentRedirect");
    expect(mattersRedirect).toContain("searchParams");
    expect(mattersRedirect).toContain("/claims");
  });

  it("keeps /claims/new, /claims/[id] and nested routes while exposing no /documents page", () => {
    for (const route of [
      "app/(workspace)/claims/new/page.tsx",
      "app/(workspace)/claims/[id]/page.tsx",
      "app/(workspace)/claims/[id]/letters/new/page.tsx",
    ]) {
      expect(
        existsSync(fileURLToPath(new URL(`../${route}`, import.meta.url))),
      ).toBe(true);
    }
    expect(
      existsSync(
        fileURLToPath(
          new URL("../app/(workspace)/documents/page.tsx", import.meta.url),
        ),
      ),
    ).toBe(false);
    const catchAll = source("app/(workspace)/[...section]/page.tsx");
    expect(catchAll).not.toMatch(
      /^\s*(documents|correspondence|register):\s*\{/m,
    );
  });

  it("exposes a single sidebar Claims destination plus the canonical register", () => {
    const sidebar = source("components/app-sidebar.tsx");
    const navigationGroups = sidebar.slice(
      sidebar.indexOf("const navigationGroups"),
      sidebar.indexOf("const NAV_ID"),
    );
    expect(navigationGroups).toContain(
      '{ href: "/dashboard", label: "Claims", icon: BriefcaseBusiness }',
    );
    expect(navigationGroups).toContain(
      '{ href: "/register", label: "Register", icon: ClipboardList }',
    );
    expect(navigationGroups.match(/href:\s*"\/[^"]+"/g)).toEqual([
      'href: "/dashboard"',
      'href: "/register"',
      'href: "/admin/users"',
      'href: "/admin/masters"',
      'href: "/admin/workflow"',
      'href: "/admin/audit"',
      'href: "/admin/settings"',
    ]);
    // No peer tabs for the legacy /claims and /correspondence routes, and no
    // separate /documents page: they all redirect to the canonical register.
    expect(navigationGroups).not.toMatch(/Correspondence|Documents/);
    expect(navigationGroups).not.toContain('href: "/claims"');
  });

  it("serves one user access page with URL-backed People and Roles & departments views", () => {
    const page = source("app/(workspace)/admin/users/page.tsx");
    expect(page).toContain("parseAdminTab");
    expect(page).toContain("adminUsersHref");
    expect(page).toContain("People");
    expect(page).toContain("Roles &amp; departments");
    expect(page).toContain("<PeopleSection");
    expect(page).toContain("<RolesSection");
    expect(page).toContain(
      'aria-current={tab === "people" ? "page" : undefined}',
    );
    expect(page).toContain(
      'aria-current={tab === "roles" ? "page" : undefined}',
    );
  });

  it("keeps register export independent while the summary export reuses filters", () => {
    const dashboard = source("app/(workspace)/dashboard/page.tsx");
    const exportRoute = source("app/api/export/route.ts");
    const summaryRoute = source("app/api/export/project-summary/route.ts");
    expect(dashboard).toContain(
      'return query ? `/register?${query}` : "/register"',
    );
    expect(dashboard).toContain('href="/api/export?format=xlsx"');
    expect(dashboard).toContain("projectSummaryExportHref(filters)");
    expect(dashboard).not.toContain('href="/api/export?format=xlsx&raw=1"');
    expect(dashboard).not.toContain("/api/export?format=xlsx&df_");
    for (const token of [
      "DASHBOARD_QUERY_KEYS",
      "parseDashboardFilters",
      "dashboardFilterWhere",
      "dashboardFiltersHref",
    ]) {
      expect(exportRoute).not.toContain(token);
    }
    // The focused summary route is the only export that understands df_* and
    // it is gated by the dashboard capability.
    expect(summaryRoute).toContain("parseDashboardFilters(params)");
    expect(summaryRoute).toContain("canViewDashboard(user)");
    expect(summaryRoute).toContain("getProjectSummary(user, filters)");
  });
});
