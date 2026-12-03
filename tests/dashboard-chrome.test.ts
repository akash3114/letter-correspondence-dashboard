import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_SIDEBAR_STATE, parseSidebarState } from "@/lib/ui/preferences";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  ).replace(/\r\n/g, "\n"); // Normalise line endings for CRLF checkouts.

const sidebar = source("components/app-sidebar.tsx");
const layout = source("app/(workspace)/layout.tsx");
const dashboard = source("app/(workspace)/dashboard/page.tsx");
const panels = source("components/dashboard/analytics-panel.tsx");
const filters = source("components/dashboard/dashboard-filters.tsx");

describe("sidebar toggle", () => {
  it("exposes an accessible toggle bound to the navigation it controls", () => {
    expect(sidebar).toContain("aria-controls={NAV_ID}");
    expect(sidebar).toContain("aria-expanded={expanded}");
    expect(sidebar).toContain("id={NAV_ID}");
    expect(sidebar).toContain(
      'const toggleLabel = expanded ? "Collapse navigation" : "Expand navigation";',
    );
    // The link keeps its accessible name in both states.
    expect(sidebar).toContain("aria-label={label}");
    expect(sidebar).toContain("title={label}");
    expect(sidebar).toContain(
      'className={cn(\n                  "min-w-0 truncate whitespace-nowrap",\n                  !expanded && "lg:sr-only",\n                )}',
    );
  });

  it("persists the state in a cookie and renders it from the server", () => {
    expect(sidebar).toContain("setSidebarStateAction");
    expect(source("lib/ui/preferences-actions.ts")).toContain('"use server"');
    expect(layout).toContain("parseSidebarState(");
    expect(layout).toContain("SIDEBAR_STATE_COOKIE");
    expect(layout).toContain("sidebarExpanded={sidebarExpanded}");
    expect(source("lib/ui/preferences.ts")).toContain(
      'export const SIDEBAR_STATE_COOKIE = "letters_sidebar_state"',
    );
  });

  it("defaults to the expanded, name-visible rail and keeps the icon rail sticky", () => {
    expect(DEFAULT_SIDEBAR_STATE).toBe("expanded");
    expect(parseSidebarState(undefined)).toBe("expanded");
    expect(parseSidebarState("collapsed")).toBe("collapsed");
    expect(parseSidebarState("expanded")).toBe("expanded");
    expect(parseSidebarState("<script>")).toBe("expanded");
    expect(parseSidebarState("%3Cscript%3E")).toBe("expanded");
    expect(sidebar).toContain("lg:sticky lg:top-0");
    expect(sidebar).toContain('expanded ? "lg:w-44" : "lg:w-14"');
  });

  it("hides admin navigation from roles without the capability", () => {
    expect(layout).toContain("canManageUsers={canManageUsers(user)}");
    expect(layout).toContain('canViewAudit={canAny(user, "view_audit")}');
    expect(layout).toContain("canViewDashboard={canViewDashboard(user)}");
    expect(sidebar).toContain(
      'if (href === "/admin/audit") return canViewAudit;',
    );
    expect(sidebar).toContain(
      'if (href === "/dashboard") return canViewDashboard;',
    );
  });
});

describe("dashboard primary board", () => {
  it("shows five KPI cards with the requested blue, red and green totals", () => {
    const kpiSource = dashboard.slice(
      dashboard.indexOf("const kpis = ["),
      dashboard.indexOf("] as const;", dashboard.indexOf("const kpis = [")),
    );
    expect((kpiSource.match(/\blabel: /g) ?? []).length).toBe(5);
    expect(kpiSource).toContain('"bg-blue-50 text-blue-700 border-blue-200"');
    expect(kpiSource).toContain('"bg-red-50 text-red-700 border-red-200"');
    expect(kpiSource).toContain(
      '"bg-green-50 text-green-700 border-green-200"',
    );
    expect(kpiSource).toContain('label: "Total claims"');
    expect(kpiSource).toContain('label: "Open claims"');
    expect(kpiSource).toContain('label: "Closed claims"');
    expect(kpiSource).toContain("bg-violet-50/60");
    expect(kpiSource).toContain("bg-rose-50/60");
    expect(dashboard).toContain(
      "group min-w-0 rounded-md border p-2 transition",
    );
    expect(dashboard).toContain(
      'className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5"',
    );
  });

  it("renders exactly the four approved charts and no secondary analytics", () => {
    const primary = dashboard.slice(
      dashboard.indexOf('aria-label="Primary charts"'),
      dashboard.indexOf(
        "</section>",
        dashboard.indexOf('aria-label="Primary charts"'),
      ),
    );
    expect((primary.match(/<AnalyticsPanel/g) ?? []).length).toBe(4);
    for (const id of ["distribution", "share", "ageing", "project"]) {
      expect(primary).toContain(`id="${id}"`);
    }
    // Entity is the first primary chart.
    expect(primary.indexOf('id="distribution"')).toBeLessThan(
      primary.indexOf('id="share"'),
    );
    expect(primary.indexOf('id="distribution"')).toBeLessThan(
      primary.indexOf('id="ageing"'),
    );
    expect(primary.indexOf('id="distribution"')).toBeLessThan(
      primary.indexOf('id="project"'),
    );
    expect(dashboard).not.toContain("More analytics");
    expect(dashboard).not.toContain("more-analytics");
    expect(dashboard).not.toContain("WorkloadView");
    expect(dashboard).not.toContain("Operational workload");
    expect(dashboard).not.toContain("WorkloadAlternate");
    expect(dashboard).not.toContain("Monthly claims trend");
    expect(dashboard).not.toContain("data.monthlyTrends");
    expect(dashboard).not.toContain("data.workload");
    expect(dashboard).not.toContain("FinancialPanel");
  });

  it("removes the inspected scope header and the claims-overview card", () => {
    expect(dashboard).not.toContain(
      "flex flex-wrap items-center justify-between",
    );
    expect(dashboard).not.toContain("Claims overview");
    expect(dashboard).not.toContain("Claims you can view");
    expect(dashboard).not.toContain("scope summary");
    expect(dashboard).toContain("<h1");
    expect(dashboard).toContain("Dashboard");
    // Export and register actions survive in the compact strip.
    expect(dashboard).toContain('href="/api/export?format=xlsx"');
    expect(dashboard).toContain('href="/register"');
  });

  it("uses a vertical bar chart for ageing with no visible detail table", () => {
    const ageing = dashboard.slice(
      dashboard.indexOf('id="ageing"'),
      dashboard.indexOf('id="project"'),
    );
    expect(ageing).toContain("<VerticalBarPanel");
    expect(dashboard).toContain("flex h-24 items-end");
    expect(ageing).not.toContain("overflow-x-auto");
    expect(ageing).not.toContain("<table");
    expect(dashboard).not.toContain(
      'className="overflow-x-auto border-t border-slate-100',
    );
    expect(panels).toContain('<div className="sr-only">{table}</div>');
  });

  it("shows claim-type amount percentages inside the donut, not in a legend", () => {
    const share = dashboard.slice(
      dashboard.indexOf('id="share"'),
      dashboard.indexOf('id="ageing"'),
    );
    expect(share).toContain("Claim type");
    expect(share).toContain("Claimed amount by claim type");
    expect(share).toContain("<ClaimTypeDonut");
    expect(share).not.toContain("<ul");
    expect(dashboard).toContain("amountBig");
    expect(dashboard).toContain("item.amountBig * 10_000n");
    expect(dashboard).toContain("Share of claimed amount");
    expect(dashboard).toContain("strokeDasharray=");
    expect(dashboard).toContain("<text");
    expect(dashboard).toContain("${Math.round(share)}%");
    expect(dashboard).toContain('<title id="claim-type-title">');
    expect(dashboard).toContain('<desc id="claim-type-desc">');
    expect(dashboard).toContain("registerHref({ type: item.label })");
    // The donut itself has no external legend row; only its sr-only table.
    const donut = dashboard.slice(dashboard.indexOf("function ClaimTypeDonut"));
    expect(donut).not.toContain("<ul");
  });

  it("uses project-wise grouped vertical bars and preserves the register drill-down", () => {
    const project = dashboard.slice(
      dashboard.indexOf('id="project"'),
      dashboard.indexOf("function DashboardHeading"),
    );
    const projectChart = dashboard.slice(
      dashboard.indexOf("function ProjectBarPanel"),
      dashboard.indexOf("// Darker shades"),
    );
    expect(project).toContain("<ProjectBarPanel");
    expect(project).toContain("Project-wise claims");
    expect(project).toContain("data.distributions.projectStatus");
    expect(project).toContain("registerHref({ project: item.code })");
    expect(dashboard).toContain(
      "Claims with an approved amount and claims in a closed status",
    );
    expect(project).not.toContain("<HorizontalBarPanel");
    expect(dashboard).toContain("flex h-28 items-end");
    expect(dashboard).toContain("bg-amber-500");
    expect(dashboard).toContain(
      "No approved or closed claims for these filters.",
    );
    // Projects with neither series are dropped before the chart renders.
    expect(dashboard).toContain(
      "items.filter((item) => item.approved > 0 || item.closed > 0)",
    );
    // Groups wrap into further rows at narrow widths instead of shrinking
    // labels into unreadability or overflowing the card horizontally.
    expect(projectChart).toContain(
      "grid grid-cols-[repeat(auto-fit,minmax(2.5rem,4rem))] items-stretch justify-center gap-x-1 gap-y-2",
    );
    expect(projectChart).toContain(
      "mx-auto flex w-full max-w-16 min-w-0 flex-col",
    );
    expect(projectChart).not.toContain("overflow-x-auto");
    // A compact legend and exact per-series values stay visible.
    expect(projectChart).toContain("Approved");
    expect(projectChart).toContain("Closed");
    expect(projectChart).toContain("{bar.value.toLocaleString(");
    expect(projectChart).toContain("text-[9px]");
  });
});

describe("visible filter rail", () => {
  it("shows every multi-select directly and removes advanced/range/claim-number UI", () => {
    expect(filters).not.toContain("More filters");
    expect(filters).not.toContain("Advanced");
    expect(filters).not.toContain("Claim number");
    expect(filters).not.toContain("Created in the last");
    expect(filters).not.toContain("Custom days");
    expect(filters).not.toContain("Ageing threshold");
    expect(filters).not.toContain("RANGE_PRESET_DAYS");
    expect(filters).not.toContain("ageDays");
    expect(filters).not.toContain("number");
    expect(filters).toContain("DASHBOARD_MULTI_FIELDS.map");
    expect(filters).toContain("<MultiSelect");
    const filterModel = source("lib/dashboard-filters.ts");
    for (const label of [
      "Entity",
      "Project",
      "Claim type",
      "Status",
      "Party",
      "Owner",
      "HO handler",
    ]) {
      expect(filterModel).toContain(`label: "${label}"`);
    }
    expect(filters).toContain('type="checkbox"');
    expect(filters).toContain("name={DASHBOARD_QUERY_KEYS[fieldKey]}");
    expect(filters).toContain("Search claims");
    expect(filters).toContain("Created from");
    expect(filters).toContain("Created to");
    // The rail is visible at every width; no disclosure hides the filters.
    expect(dashboard).toContain('aria-label="Dashboard filters"');
    expect(dashboard).not.toContain("lg:hidden");
    expect(dashboard).not.toContain("hidden lg:block");
    expect(dashboard).toContain(
      "lg:grid-cols-[minmax(11rem,12rem)_minmax(0,1fr)]",
    );
  });

  it("keeps the native GET fallback and repeated URL keys", () => {
    expect(filters).toContain('action="/dashboard"');
    expect(filters).toContain('method="get"');
    expect(filters).toContain('type="submit"');
    expect(filters).toContain("new FormData(event.currentTarget)");
    expect(filters).toContain("params.append(key, value)");
    expect(filters).toContain("toggleDashboardFilter(");
    expect(filters).toContain("dashboardFiltersHref(withLiveInputs(next))");
    // A dropdown change keeps unsaved search/date edits instead of dropping them.
    expect(filters).toContain("withLiveInputs");
    expect(filters).toContain("qRef.current?.value");
    expect(filters).toContain("fromRef.current?.value");
    expect(filters).toContain("toRef.current?.value");
  });
});

describe("route consolidation", () => {
  it("serves /admin/users from the workspace shell", async () => {
    const { existsSync } = await import("node:fs");
    const url = (relative: string) =>
      fileURLToPath(new URL(`../${relative}`, import.meta.url));
    expect(existsSync(url("app/(workspace)/admin/users/page.tsx"))).toBe(true);
    expect(existsSync(url("app/(workspace)/admin/users/actions.ts"))).toBe(
      true,
    );
    expect(existsSync(url("app/(workspace)/admin/users/forms.tsx"))).toBe(true);
    expect(
      existsSync(url("app/(workspace)/admin/users/access-preview.tsx")),
    ).toBe(true);
    // The duplicate (app) shell and its error boundary are gone.
    expect(existsSync(url("app/(app)/layout.tsx"))).toBe(false);
    expect(existsSync(url("app/(app)/admin/users/page.tsx"))).toBe(false);
    expect(existsSync(url("app/(app)/admin/error.tsx"))).toBe(false);
  });

  it("drops the unreachable admin/users catch-all entry", () => {
    const catchAll = source("app/(workspace)/[...section]/page.tsx");
    expect(catchAll).not.toMatch(/^\s*"admin\/users":\s*\{/m);
    expect(catchAll).not.toContain("Users & access");
    expect(catchAll).toContain('"admin/masters": {');
  });
});
