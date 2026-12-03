import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_SIDEBAR_STATE, parseSidebarState } from "@/lib/ui/preferences";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  ).replaceAll("\r\n", "\n");

const sidebar = source("components/app-sidebar.tsx");
const layout = source("app/(workspace)/layout.tsx");
const dashboard = source("app/(workspace)/dashboard/page.tsx");
const panels = source("components/dashboard/analytics-panel.tsx");
const filters = source("components/dashboard/dashboard-filters.tsx");
const projectList = source("components/dashboard/project-histogram.tsx");
const ageingChart = source("components/dashboard/ageing-line-chart.tsx");
const workspace = source("components/dashboard/analytics-workspace.tsx");
const viewToggle = source("components/dashboard/dashboard-view-toggle.tsx");
const summaryTable = source("components/dashboard/project-summary-table.tsx");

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
    expect(sidebar).toContain('"min-w-0 truncate whitespace-nowrap"');
    expect(sidebar).toContain('!expanded && "lg:sr-only"');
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
    expect(sidebar).toContain('expanded ? "lg:w-60" : "lg:w-16"');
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
  it("shows exactly the four approved financial KPIs and no legacy measures", () => {
    const kpiSource = source("lib/dashboard-kpis.ts");
    expect(dashboard).toContain("const kpis = buildDashboardKpis(");
    expect(dashboard).toContain("data.financials");
    expect(dashboard).toContain("registerHref");
    // Labels are exact and the legacy measures are gone from the KPI block.
    for (const label of [
      "Total claimed",
      "Approved claim",
      "Received amount",
      "Balance claim",
    ]) {
      expect(kpiSource).toContain(`"${label}"`);
    }
    for (const label of [
      "Total claims",
      "Open claims",
      "Closed claims",
      "Outstanding exposure",
      "Aged",
    ]) {
      expect(kpiSource).not.toContain(label);
    }
    expect(dashboard).not.toContain("Outstanding exposure");
    // Guard the rendered KPI block itself: it may only render the builder
    // output, so a hardcoded fifth card or legacy label cannot slip back in.
    const summaryStart = dashboard.indexOf('aria-labelledby="summary-heading"');
    const summarySource = dashboard.slice(
      summaryStart,
      dashboard.indexOf("</section>", summaryStart),
    );
    expect(summarySource).toContain("kpis.map(");
    expect((summarySource.match(/<Link/g) ?? []).length).toBe(1);
    for (const legacy of [
      "Total claims",
      "Open claims",
      "Closed claims",
      "Outstanding exposure",
      "Aged 30+ days",
    ]) {
      expect(summarySource).not.toContain(legacy);
    }
    // Four equal cards in one wide row, never a fifth or a double-width card.
    expect(dashboard).toContain(
      "grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4",
    );
    expect(dashboard).toContain("group relative flex min-h-20");
    expect(dashboard).not.toContain("sm:col-span-2");
    expect(dashboard).not.toContain("xl:col-span-2");
    expect(dashboard).not.toContain("min-h-36");
  });

  it("removes the permanent filter column and gives analytics the full width", () => {
    // Short heading, no reserved rail, and a full-width KPI row.
    expect(dashboard).toContain("font-display text-ink text-2xl");
    expect(dashboard).not.toContain("lg:grid-cols-[minmax(11rem,13rem)");
    expect(dashboard).not.toContain('aria-label="Dashboard filters"');
    expect(dashboard).toContain("min-w-0 space-y-3");
    expect(dashboard).toContain(
      "grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4",
    );
    expect(workspace).toContain(
      "xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]",
    );
    expect(dashboard).not.toContain("Five measures");
    // Charts are compact cards with real content, not oversized bodies.
    expect(panels).toContain("rounded-xl");
    expect(panels).toContain("px-4 py-2");
    expect(filters).toContain("space-y-3");
    expect(filters).toContain("border-b");
  });

  it("renders the four approved views in three consolidated panels", () => {
    const primary = dashboard.slice(
      dashboard.indexOf('aria-labelledby="charts-heading"'),
      dashboard.indexOf(
        "</section>",
        dashboard.indexOf('aria-labelledby="charts-heading"'),
      ),
    );
    expect(primary).toContain("<AnalyticsWorkspace");
    expect((dashboard.match(/<AnalyticsPanel/g) ?? []).length).toBe(3);
    // Every chart keeps an accessible fallback table; the combined panel
    // carries two tables (entity and claim type).
    expect((dashboard.match(/table=\{/g) ?? []).length).toBe(3);
    expect((dashboard.match(/<DataTable/g) ?? []).length).toBe(4);
    for (const id of ["distribution", "ageing", "project"]) {
      expect(dashboard).toContain(`id="${id}"`);
    }
    // Claim type is anchored inside the combined panel.
    expect(dashboard).toContain('id="share"');
    expect(dashboard).toContain("<EntityClaimPanel");
    // Entity is still the first primary view.
    expect(dashboard.indexOf('id="distribution"')).toBeLessThan(
      dashboard.indexOf('id="ageing"'),
    );
    expect(dashboard.indexOf('id="distribution"')).toBeLessThan(
      dashboard.indexOf('id="project"'),
    );
    expect(dashboard).toContain("<AgeingLineChart");
    expect(dashboard).toContain("<ProjectHistogram");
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
    // The report export survives; the three obsolete heading actions do not.
    expect(dashboard).toContain('href="/api/export?format=xlsx"');
    expect(dashboard).not.toContain('href="/api/export?format=xlsx&raw=1"');
    expect(dashboard).not.toContain("Open register");
    expect(dashboard).not.toContain("Refresh");
    expect(dashboard).not.toContain("Raw amounts");
    // Register drill-down links are still built for every chart.
    expect(dashboard).toContain(
      'return query ? `/register?${query}` : "/register"',
    );
    expect(dashboard).toContain("registerHref({ project: item.code })");
  });

  it("uses an accessible compact ageing line chart with a fallback table", () => {
    const ageingStart = dashboard.indexOf('id="ageing"');
    const ageing = dashboard.slice(
      ageingStart,
      dashboard.indexOf("</AnalyticsPanel>", ageingStart),
    );
    expect(ageing).toContain("<AgeingLineChart");
    expect(ageing).toContain("agedFromDays={ageDays}");
    expect(ageing).toContain("bucket.label");
    expect(ageing).toContain("bucket.count.toLocaleString");
    expect(ageing).toContain("formatRupeesAsCrore(BigInt(bucket.amount))");
    expect(ageing).not.toContain("<VerticalBarPanel");
    expect(ageing).not.toContain("overflow-x-auto");
    expect(ageing).not.toContain("<table");

    // The visual is a real line chart, and the aged marker keeps the shared
    // threshold rule rather than duplicating the comparison in the view.
    expect(ageingChart).toContain("isAgedAgeingBucket(bucket, agedFromDays)");
    expect(ageingChart).toContain("<polyline");
    expect(ageingChart).toContain("vectorEffect");
    expect(ageingChart).toContain('role="img"');
    expect(ageingChart).toContain("Aged ({agedFromDays}+ days)");
    expect(ageingChart).not.toContain("overflow-x-auto");
    expect(ageingChart).not.toContain("<table");
    expect(panels).toContain('<div className="sr-only">{table}</div>');
  });

  it("combines entity ranking and the claim-type donut with a compact legend", () => {
    const combined = dashboard.slice(
      dashboard.indexOf("function EntityClaimPanel"),
      dashboard.indexOf("// Darker shades"),
    );
    expect(dashboard).toContain("<EntityClaimPanel");
    expect(combined).toContain('id="share"');
    expect(combined).toContain("Entity (SPV)");
    expect(combined).toContain("Claim mix");
    expect(combined).toContain("<EntityRanking");
    expect(combined).toContain("<ClaimTypeDonut");
    expect(dashboard).toContain("Claimed amount by claim type");
    expect(dashboard).toContain("amountBig");
    expect(dashboard).toContain("item.amountBig * 10_000n");
    expect(combined).toContain("by claimed amount");
    expect(dashboard).toContain("strokeDasharray=");
    expect(dashboard).toContain('<title id="claim-type-title">');
    expect(dashboard).toContain('<desc id="claim-type-desc">');
    expect(dashboard).toContain("registerHref({ type: item.label })");
    expect(dashboard).not.toContain("h-32 w-full max-w-32");
    // The donut gains a compact visible legend; the sr-only table still lists
    // every claim type individually.
    const donut = dashboard.slice(dashboard.indexOf("function ClaimTypeDonut"));
    expect(donut).toContain("<ul");
    expect(donut).toContain("size-28");
  });

  it("renders project-wise claims as horizontal ranked bars with drill-down", () => {
    const projectStart = dashboard.indexOf('id="project"');
    const project = dashboard.slice(
      projectStart,
      dashboard.indexOf("</AnalyticsPanel>", projectStart),
    );
    expect(project).toContain("<ProjectHistogram");
    expect(project).toContain("Project-wise claims");
    expect(project).toContain("data.distributions.projectStatus");
    expect(dashboard).toContain("registerHref({ project: item.code })");
    expect(project).not.toContain("<ProjectBarPanel");
    expect(dashboard).not.toContain("function ProjectBarPanel");
    expect(projectList).toContain('"use client"');
    expect(projectList).toContain("initialCount");
    expect(projectList).toContain("Show all");
    expect(projectList).toContain("approved");
    expect(projectList).toContain("closed");
    expect(projectList).not.toContain("overflow-x-auto");
    expect(projectList).toContain("aria-label");
    expect(projectList).toContain("Projects by claims");
    // Approved and closed are horizontal ranked bars scaled by width: project
    // names stay on the left, bars extend right and counts sit at the end.
    expect(projectList).toContain(
      "style={{ width: percent(item.approved, max) }}",
    );
    expect(projectList).toContain(
      "style={{ width: percent(item.closed, max) }}",
    );
    expect(projectList).not.toContain("style={{ height:");
    expect(projectList).toContain("grid-cols-");
    expect(projectList).toContain('{item.approved.toLocaleString("en-IN")}');
    expect(projectList).toContain('{item.closed.toLocaleString("en-IN")}');
    expect(projectList).toContain("Show first");
    expect(projectList).toContain("bg-amber-500");
    expect(projectList).toContain(
      "No approved or closed claims for these filters.",
    );
    expect(dashboard.replace(/\s+/g, " ")).toContain("can overlap");
  });

  it("renders only filtered individual claims in summary mode", () => {
    const start = dashboard.indexOf('id="project-summary"');
    const summarySection = dashboard.slice(
      start,
      dashboard.indexOf("</section>", start),
    );
    expect(summarySection).toContain("Individual claims");
    expect(summarySection).toContain("<ProjectClaimTable");
    expect(summarySection).toContain("claims={data.projectClaims}");
    expect(summarySection).toContain("data.projectClaims.length");
    expect(summarySection).toContain("Download summary");
    expect(summarySection).not.toContain("<ProjectSummaryTable");
    expect(summarySection).not.toContain("formatProjectSummaryDescription");
    expect(summarySection).not.toContain("data.projectSummary");
    expect(summarySection).not.toContain("projects ·");
    expect(summaryTable).toContain("function ProjectClaimTable");
    expect(summaryTable).toContain("Claim number");
    expect(summaryTable).toContain("Description");
    expect(summaryTable).toContain("claim.description");
    expect(summaryTable).toContain("claim.number");
    expect(summaryTable).toContain("claim.project");
    expect(summaryTable).toContain("claim.balance");
    // Desktop table plus stacked mobile cards, with no horizontal scroller.
    expect(summaryTable).toContain("hidden sm:block");
    expect(summaryTable).toContain("sm:hidden");
    expect(summaryTable).not.toContain("overflow-x-auto");
  });
});

describe("dashboard view and project summary", () => {
  it("switches Analytics and Project summary without dropping filters", () => {
    expect(viewToggle).toContain('aria-label="Dashboard view"');
    expect(viewToggle).toContain('aria-current={active ? "page" : undefined}');
    expect(viewToggle).toContain(
      "dashboardFiltersHref({ ...filters, view: key })",
    );
    expect(viewToggle).toContain('{ key: "analytics", label: "Analytics" }');
    expect(viewToggle).toContain(
      '{ key: "summary", label: "Project summary" }',
    );
    expect(dashboard).toContain("<DashboardViewToggle filters={filters} />");
    expect(dashboard).toContain('filters.view === "summary"');
    // The filter drawer's native GET form carries the active view forward.
    expect(filters).toContain("name={DASHBOARD_QUERY_KEYS.view}");
    expect(filters).toContain("value={filters.view}");
  });

  it("renders the filtered individual claims and an authorized XLSX download", () => {
    expect(dashboard).not.toContain("<ProjectSummaryTable");
    expect(dashboard).toContain(
      "<ProjectClaimTable claims={data.projectClaims} />",
    );
    expect(dashboard).toContain("projectSummaryExportHref(filters)");
    expect(dashboard).toContain("Download summary");
    expect(dashboard).toContain('id="project-summary"');
    expect(summaryTable).toContain("function ProjectClaimTable");
    expect(summaryTable).toContain("Claim number");
    expect(summaryTable).toContain("Description");
    expect(summaryTable).toContain("claim.description");
    expect(summaryTable).toContain("claim.number");
    expect(summaryTable).toContain("claim.project");
    expect(summaryTable).toContain("claim.balance");
    // The claim table keeps all columns visible with no horizontal scroller.
    expect(summaryTable).toContain("table-fixed");
    expect(summaryTable).not.toContain("overflow-x-auto");
    expect(summaryTable).toContain("Balance is approved less received");
    expect(dashboard).not.toContain("Open register");
    expect(dashboard).not.toContain("Refresh");
    expect(dashboard).not.toContain("Raw amounts");
  });

  it("omits the aggregate description and keeps claim descriptions", () => {
    const start = dashboard.indexOf('id="project-summary"');
    const summarySection = dashboard.slice(
      start,
      dashboard.indexOf("</section>", start),
    );
    expect(summarySection).not.toContain(
      "formatProjectSummaryDescription(data.projectSummary)",
    );
    expect(summarySection).not.toContain(
      "formatProjectSummaryDescription(data.financials)",
    );
    expect(summarySection).not.toContain("max-w-4xl");
    expect(summarySection).not.toContain("text-pretty");
    // Individual claim descriptions still use the subject -> remarks -> number
    // fallback supplied by the analytics layer.
    expect(summarySection).toContain("<ProjectClaimTable");
    expect(summaryTable).toContain("claim.description");
  });

  it("keeps the chart selector compact and every focused panel mounted", () => {
    expect(workspace).toContain('aria-label="Chart focus"');
    expect(workspace).toContain("aria-pressed={active}");
    expect(workspace).toContain('{ key: "all", label: "All" }');
    expect(workspace).toContain("Entity & type");
    expect(workspace).toContain('{ key: "ageing", label: "Ageing" }');
    expect(workspace).toContain('{ key: "project", label: "Projects" }');
    // Focus mode hides non-selected panels but never unmounts them, so their
    // sr-only fallback tables stay in the document.
    expect(workspace).toContain(
      '!showingAll && focus !== panel.id && "hidden"',
    );
    expect(workspace).toContain("panels.map(");
    expect(workspace).not.toContain("fixed");
    expect(workspace).not.toContain("sticky");
  });
});

describe("on-demand filter surface", () => {
  it("uses a compact trigger with an active count and a clear action", () => {
    expect(filters).toContain("countActiveDashboardFilters(filters)");
    expect(filters).toContain("activeCount");
    expect(filters).toContain("Filters");
    expect(filters).toContain('aria-haspopup="dialog"');
    expect(filters).toContain("aria-expanded={open}");
    expect(filters).toContain("aria-controls={filterPanelId}");
    expect(filters).toContain('href="/dashboard"');
    expect(filters).toContain("Clear all");
  });

  it("opens a side drawer and reserves no layout column when closed", () => {
    expect(filters).toContain("<dialog");
    expect(filters).toContain("filterPanelId");
    expect(filters).toContain("showModal()");
    expect(filters).toContain("onCancel");
    expect(filters).toContain("fixed");
    expect(filters).toContain("max-sm:mt-auto");
    expect(filters).toContain("backdrop:bg-ink/30");
    expect(dashboard).toContain("<DashboardFilters");
    expect(dashboard).not.toContain("lg:grid-cols-[minmax(11rem,13rem)");
  });

  it("shows every supported multi-select in the drawer and excludes removed fields", () => {
    expect(filters).not.toContain("More filters");
    expect(filters).not.toContain("Advanced");
    expect(filters).not.toContain("Created in the last");
    expect(filters).not.toContain("Custom days");
    expect(filters).not.toContain("Ageing threshold");
    expect(filters).not.toContain("RANGE_PRESET_DAYS");
    expect(filters).not.toContain("ageDays");
    // A legacy claim-number URL stays visible as a removable chip, but there is
    // still no claim-number input in the drawer.
    expect(filters).not.toContain("name={DASHBOARD_QUERY_KEYS.number}");
    expect(filters).not.toContain('type="number"');
    expect(filters).toContain("Claim number: ${filters.number}");
    expect(filters).toContain('clearDashboardFilter(filters, "number")');
    expect(filters).toContain("DASHBOARD_MULTI_FIELDS.map");
    expect(filters).toContain("<MultiSelect");
    const filterModel = source("lib/dashboard-filters.ts");
    for (const label of [
      "Entity",
      "Project",
      "Claim type",
      "Status",
      "Party",
    ]) {
      expect(filterModel).toContain(`label: "${label}"`);
    }
    expect(filterModel).not.toContain('label: "Owner"');
    expect(filterModel).not.toContain('label: "HO handler"');
    expect(filterModel).not.toContain("df_owner");
    expect(filterModel).not.toContain("df_handler");
    expect(filters).not.toContain("owner");
    expect(filters).not.toContain("hoHandler");
    expect(dashboard).not.toContain("data.options.owner");
    expect(dashboard).not.toContain("data.options.hoHandler");
    expect(filters).toContain('type="checkbox"');
    expect(filters).toContain("name={DASHBOARD_QUERY_KEYS[fieldKey]}");
    // Active-filter chips stay inside the drawer without forcing overflow.
    expect(filters).toContain("max-w-full min-w-0");
    expect(filters).not.toContain("max-w-44");
    expect(filters).toContain("Search claims");
    expect(filters).toContain("Created between");
    expect(filters).toContain("From");
    expect(filters).toContain("To");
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
