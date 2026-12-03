import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  ).replaceAll("\r\n", "\n");

const dashboard = source("app/(workspace)/dashboard/page.tsx");
const filters = source("components/dashboard/dashboard-filters.tsx");
const ageingChart = source("components/dashboard/ageing-line-chart.tsx");

/** Slice source between two literal anchors, failing loudly if either is gone. */
function sliceBetween(text: string, startNeedle: string, endNeedle: string) {
  const start = text.indexOf(startNeedle);
  expect(start, `missing start anchor: ${startNeedle}`).toBeGreaterThanOrEqual(
    0,
  );
  const end = text.indexOf(endNeedle, start + startNeedle.length);
  expect(end, `missing end anchor: ${endNeedle}`).toBeGreaterThan(start);
  return text.slice(start, end);
}

describe("density refactor: combined entity and claim-type panel", () => {
  it("keeps every entity and claim-type row in the two sr-only fallback tables", () => {
    const distribution = sliceBetween(
      dashboard,
      'id="distribution"',
      "</AnalyticsPanel>",
    );

    // The fallbacks must be fed the complete distributions, not the compact
    // visual lists (which may rank or fold rows).
    expect(distribution).toContain(
      "rows={data.distributions.entity.map((item) => [",
    );
    expect(distribution).toContain(
      "rows={amountShareRows(data.distributions.claimType)}",
    );
    expect(distribution).toContain('caption="Claims by entity (SPV)"');
    expect(distribution).toContain('caption="Claimed amount by claim type"');

    // A fallback table that renders only its first N rows is worse than no
    // fallback: assistive tech would silently lose the omitted values.
    const dataTable = sliceBetween(
      dashboard,
      "function DataTable(",
      "function EntityRanking(",
    );
    expect(dataTable).toContain("{rows.map((row) => (");
    expect(dataTable).not.toContain("rows.slice(");

    // Zero-amount claim types still belong in the sr-only table even though the
    // visible donut folds them into "Other" or drops them.
    const shareRows = sliceBetween(
      dashboard,
      "function amountShareRows(",
      "function buildFilterOptions(",
    );
    expect(shareRows).toContain("items.map((item) => [");
    expect(shareRows).not.toContain("items.filter(");
  });
});

describe("density refactor: compact ageing line chart", () => {
  it("keeps exact values accessible and only marks buckets that are fully aged", () => {
    const ageingPanel = sliceBetween(
      dashboard,
      'id="ageing"',
      "</AnalyticsPanel>",
    );
    expect(ageingPanel).toContain("agedFromDays={ageDays}");
    expect(ageingPanel).toContain("<AgeingLineChart");
    expect(dashboard).toContain("const ageDays = filters.ageDays;");

    // The visual can be compact, but the fallback table still exposes count and
    // amount for every bucket.
    expect(ageingPanel).toContain('bucket.count.toLocaleString("en-IN")');
    expect(ageingPanel).toContain("formatRupeesAsCrore(BigInt(bucket.amount))");
    expect(ageingPanel).toContain("<DataTable");
    expect(ageingPanel).toContain('caption="Open claims by ageing bucket"');

    // Only configured buckets at or past the threshold get the amber marker.
    // Use the shared, unit-tested bucket rule rather than duplicating the
    // threshold comparison in the view.
    expect(ageingChart).toContain("isAgedAgeingBucket(bucket, agedFromDays)");
    expect(ageingChart).toContain("<polyline");
    expect(ageingChart).toContain("Aged ({agedFromDays}+ days)");
    expect(ageingChart).toContain("formatRupeesAsCrore");
    expect(ageingChart).not.toContain("overflow-x-auto");
  });
});

describe("density refactor: project histogram", () => {
  it("orders by combined approved+closed and keeps every project in the fallback table", () => {
    const ranking = sliceBetween(
      dashboard,
      "const rankedProjects =",
      "return (",
    );
    // Ordering by approved alone would demote projects whose activity is
    // mostly closures; the ranking contract is the combined activity.
    expect(ranking).toContain(
      "b.approved + b.closed - (a.approved + a.closed)",
    );
    expect(ranking).toContain("a.code.localeCompare(b.code)");

    const projectPanel = sliceBetween(
      dashboard,
      'id="project"',
      "</AnalyticsPanel>",
    );
    // The sr-only table is the full filtered set, not the six visible rows.
    expect(projectPanel).toContain(
      "rows={data.distributions.projectStatus.map((item) => [",
    );
    // The histogram receives the whole array; ProjectHistogram owns the
    // collapsed/expanded count so "Show all" can actually reveal everyone.
    expect(projectPanel).toContain(
      "<ProjectHistogram items={rankedProjects} />",
    );
    expect(projectPanel).not.toContain("rankedProjects.slice(");
    expect(projectPanel).not.toContain("rankedProjects.map(");
  });
});

describe("density refactor: compact filter trigger", () => {
  it("shows the numeric selected-value count and clears only when active", () => {
    expect(filters).toContain(
      "const activeCount = countActiveDashboardFilters(filters);",
    );
    expect(filters).toContain("const active = activeCount > 0;");

    const controlStart = filters.indexOf('aria-haspopup="dialog"');
    const triggerStart = filters.lastIndexOf("<button", controlStart);
    const triggerEnd = filters.indexOf("</button>", controlStart);
    const trigger = filters.slice(triggerStart, triggerEnd);

    // A boolean dot would leave "how many filters are on?" unanswerable, both
    // visually and in the trigger's accessible name.
    expect(trigger).toContain("activeCount > 0 && (");
    expect(trigger).toContain("{activeCount}");
    expect(trigger).toContain("<span>active</span>");
    expect(trigger).toContain("Filters, ${activeCount} active");

    // "Clear all" is bound to the same value-derived active state, so it cannot
    // appear when nothing is selected or disappear while values are applied.
    expect(filters).toMatch(
      /\{active && \(\s*<Link\b[\s\S]*?href="\/dashboard"[\s\S]*?Clear all/,
    );
  });
});

describe("density refactor: no permanent filter column", () => {
  it("keeps filters in the header and never pins a page-level rail", () => {
    // A reintroduced permanent rail would need a fixed/sticky column or an
    // aside sibling; the dashboard page itself must stay in normal flow.
    expect(dashboard).not.toMatch(/\b(?:fixed|sticky)\b/i);
    expect(dashboard).not.toContain("<aside");
    expect(dashboard).not.toContain("h-screen");
    expect(dashboard).not.toContain("w-screen");

    const heading = sliceBetween(
      dashboard,
      "function DashboardHeading(",
      "function amountShareRows(",
    );
    expect(heading).toContain("<header");
    expect(heading).toContain("<DashboardFilters");
    expect(heading.indexOf("<DashboardFilters")).toBeGreaterThan(
      heading.indexOf("<header"),
    );
  });
});
