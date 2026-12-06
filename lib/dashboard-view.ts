import {
  dashboardFilterParams,
  type DashboardFilters,
} from "@/lib/dashboard-filters";
import {
  dashboardFiltersToMatterFilters,
  exportParams,
  registerHref,
  REGISTER_COLUMNS,
  type MatterFilterState,
} from "@/lib/matter-filters";

const ALL_REGISTER_COLUMNS = REGISTER_COLUMNS.map((column) => column.key);

/**
 * The project-summary workbook consumes the dashboard `df_*` filter contract.
 * `view` is navigation state, not a filter, so it is deliberately omitted.
 */
export function projectSummaryExportHref(filters: DashboardFilters): string {
  const params = dashboardFilterParams({ ...filters, view: "analytics" });
  const query = params.toString();
  return query
    ? `/api/export/project-summary?${query}`
    : "/api/export/project-summary";
}

/**
 * One canonical drill-down path for every dashboard link. Active dashboard
 * filters are translated by the shared adapter first, then the clicked
 * dimension is applied as canonical filter state and serialized by the register
 * serializer. Parsing the result therefore reproduces the same query.
 */
export function dashboardRegisterHref(
  filters: DashboardFilters,
  patch: Partial<MatterFilterState> = {},
): string {
  return registerHref("/register", {
    ...dashboardFiltersToMatterFilters(filters),
    ...patch,
    // The serializer reserves `cols` for an explicit selection, so omit it and
    // let the register fall back to its visible default columns. A drill-down
    // that deliberately narrows the columns still sets its own list.
    columns: patch.columns ?? ALL_REGISTER_COLUMNS,
  });
}

/** Dashboard report export: canonical filters, never the unfiltered route. */
export function dashboardExportHref(
  filters: DashboardFilters,
  patch: Partial<MatterFilterState> = {},
): string {
  const params = exportParams({
    ...dashboardFiltersToMatterFilters(filters),
    ...patch,
    // Register column names are not export column names, so let the export
    // route keep its standard column set.
    columns: [],
  });
  const query = params.toString();
  return query ? `/api/export?format=xlsx&${query}` : "/api/export?format=xlsx";
}

export type ProjectDrilldownLinks = {
  href: string;
  approvedHref: string;
  closedHref: string;
};

/**
 * The project chart exposes three equivalent queries: all claims for the
 * project, claims with a recorded approval, and claims in a closed-status
 * category. Approval is the real amount flag, not a status.
 */
export function projectDrilldownLinks(
  filters: DashboardFilters,
  project: { id: string },
): ProjectDrilldownLinks {
  const projectIds = [project.id];
  return {
    href: dashboardRegisterHref(filters, { projectIds }),
    approvedHref: dashboardRegisterHref(filters, {
      projectIds,
      approvedOnly: true,
    }),
    closedHref: dashboardRegisterHref(filters, {
      projectIds,
      statusCategory: "CLOSED",
    }),
  };
}
