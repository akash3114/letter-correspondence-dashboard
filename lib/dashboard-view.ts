import {
  dashboardFilterParams,
  type DashboardFilters,
} from "@/lib/dashboard-filters";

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
