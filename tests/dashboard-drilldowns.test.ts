import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  resetDashboardFilters,
  type DashboardFilters,
} from "@/lib/dashboard-filters";
import {
  buildDashboardKpis,
  type DashboardKpiHref,
} from "@/lib/dashboard-kpis";
import {
  dashboardExportHref,
  dashboardRegisterHref,
  projectDrilldownLinks,
} from "@/lib/dashboard-view";
import {
  emptyMatterFilters,
  parseExportFilters,
  parseRegisterFilters,
  type MatterFilterState,
} from "@/lib/matter-filters";

const ENTITY_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const CLAIM_TYPE_ID = "33333333-3333-4333-8333-333333333333";
const STATUS_ID = "44444444-4444-4444-8444-444444444444";
const PARTY_ID = "55555555-5555-4555-8555-555555555555";

function source(relative: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  ).replaceAll("\r\n", "\n");
}

function query(href: string): URLSearchParams {
  return new URL(href, "http://localhost").searchParams;
}

function parseRegister(href: string): MatterFilterState {
  return parseRegisterFilters(query(href));
}

function activeFilters(): DashboardFilters {
  return {
    ...resetDashboardFilters(),
    q: "bridge",
    number: "NH48",
    entity: [ENTITY_ID],
    project: [PROJECT_ID],
    claimType: [CLAIM_TYPE_ID],
    status: [STATUS_ID],
    party: [PARTY_ID],
    dateFrom: "2026-01-01",
    dateTo: "2026-01-31",
  };
}

/** Explicit oracle: no call to the production adapter under test. */
function expected(patch: Partial<MatterFilterState> = {}): MatterFilterState {
  return {
    ...emptyMatterFilters(),
    q: "bridge",
    number: "NH48",
    entityIds: [ENTITY_ID],
    projectIds: [PROJECT_ID],
    claimTypeIds: [CLAIM_TYPE_ID],
    statusIds: [STATUS_ID],
    raisedBy: [PARTY_ID],
    dateFrom: "2026-01-01",
    dateTo: "2026-01-31",
    ...patch,
  };
}

describe("dashboard drill-down register links", () => {
  it("round-trips active dashboard filters and canonical patches", () => {
    const href = dashboardRegisterHref(activeFilters(), {
      approvedOnly: true,
    });

    expect(href.startsWith("/register?")).toBe(true);
    expect(href).not.toContain("df_");
    expect(parseRegister(href)).toEqual(expected({ approvedOnly: true }));
  });

  it("links the four KPI amounts through canonical filter flags", () => {
    const hrefFor: DashboardKpiHref = (patch = {}) =>
      dashboardRegisterHref(activeFilters(), patch);
    const [total, approved, received, balance] = buildDashboardKpis(
      { claimed: "100", approved: "60", settled: "20" },
      hrefFor,
    );

    expect(parseRegister(total?.href ?? "")).toEqual(expected());
    expect(parseRegister(approved?.href ?? "")).toEqual(
      expected({
        approvedOnly: true,
        columns: ["number", "claimed", "approved", "settled", "balance"],
      }),
    );
    expect(parseRegister(received?.href ?? "")).toEqual(
      expected({
        settledOnly: true,
        columns: ["number", "claimed", "approved", "settled", "balance"],
      }),
    );
    expect(parseRegister(balance?.href ?? "")).toEqual(
      expected({
        columns: ["number", "claimed", "approved", "settled", "balance"],
      }),
    );
  });

  it("uses claim-type and entity ids rather than display labels", () => {
    const claimTypeHref = dashboardRegisterHref(activeFilters(), {
      claimTypeIds: [CLAIM_TYPE_ID],
    });
    const entityHref = dashboardRegisterHref(activeFilters(), {
      entityIds: [ENTITY_ID],
    });

    expect(claimTypeHref).toContain(encodeURIComponent(CLAIM_TYPE_ID));
    expect(claimTypeHref).not.toContain("Toll+claim");
    expect(parseRegister(claimTypeHref)).toEqual(
      expected({ claimTypeIds: [CLAIM_TYPE_ID] }),
    );
    expect(parseRegister(entityHref)).toEqual(
      expected({ entityIds: [ENTITY_ID] }),
    );
  });

  it("links open claims with the canonical openOnly flag", () => {
    const href = dashboardRegisterHref(activeFilters(), { openOnly: true });

    expect(query(href).get("openOnly")).toBe("1");
    expect(parseRegister(href)).toEqual(expected({ openOnly: true }));
  });

  it("keeps approved and closed project links separate and count-equivalent", () => {
    const links = projectDrilldownLinks(activeFilters(), { id: PROJECT_ID });

    expect(parseRegister(links.href)).toEqual(
      expected({ projectIds: [PROJECT_ID] }),
    );
    expect(parseRegister(links.approvedHref)).toEqual(
      expected({ projectIds: [PROJECT_ID], approvedOnly: true }),
    );
    expect(parseRegister(links.closedHref)).toEqual(
      expected({ projectIds: [PROJECT_ID], statusCategory: "CLOSED" }),
    );
    expect(query(links.approvedHref).get("statusCategory")).toBeNull();
    expect(query(links.closedHref).get("approvedOnly")).toBeNull();
  });

  it("builds the dashboard report export from the canonical adapter", () => {
    const href = dashboardExportHref(activeFilters(), {
      approvedOnly: true,
    });
    const params = query(href);

    expect(href.startsWith("/api/export?format=xlsx")).toBe(true);
    expect(href).not.toContain("df_");
    expect(params.get("format")).toBe("xlsx");
    expect(parseExportFilters(params)).toEqual(
      expected({ approvedOnly: true, columns: [] }),
    );
  });
});

describe("dashboard page wiring", () => {
  const dashboard = source("app/(workspace)/dashboard/page.tsx");

  it("wires every visible chart link through the canonical helpers", () => {
    expect(dashboard).toContain("dashboardRegisterHref(filters");
    expect(dashboard).toContain("projectDrilldownLinks(filters, item)");
    expect(dashboard).toContain("claimTypeIds: [item.id]");
    expect(dashboard).toContain("entityIds: [item.id]");
    expect(dashboard).toContain("openOnly: true");
  });

  it("uses the canonical adapter for the dashboard export action", () => {
    expect(dashboard).toContain("dashboardExportHref(filters)");
    expect(dashboard).not.toContain('href="/api/export?format=xlsx"');
  });
});
