/**
 * Retained export ceiling. The register route reads at most 1,000 rows per page
 * and at most 500 pages, so a single export can never contain more than
 * 500,000 rows. Any larger result set must be visibly marked as truncated.
 */
export const EXPORT_PAGE_SIZE = 1_000;
export const EXPORT_MAX_PAGES = 500;
export const EXPORT_ROW_CAP = EXPORT_PAGE_SIZE * EXPORT_MAX_PAGES;

export type ExportPlanInput = {
  totalRows: number;
  pageSize?: number;
  maxPages?: number;
};

export type ExportPlan = {
  /** Pages the route should read, starting at page 1. */
  pages: number;
  /** True when the matched row set is larger than the retained row cap. */
  truncated: boolean;
  /** Maximum rows this plan can read: pageSize × maxPages. */
  rowCap: number;
};

function positiveInteger(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : fallback;
}

/**
 * Pure export plan used by the route and by the truncation tests. It keeps the
 * page count inside the supplied maximum and derives the exact retained row
 * cap, so a caller can never claim an unmarked partial export.
 */
export function buildExportPlan({
  totalRows,
  pageSize = EXPORT_PAGE_SIZE,
  maxPages = EXPORT_MAX_PAGES,
}: ExportPlanInput): ExportPlan {
  const pageSizeValue = Math.min(
    EXPORT_PAGE_SIZE,
    positiveInteger(pageSize, EXPORT_PAGE_SIZE),
  );
  const maxPagesValue = Math.min(
    EXPORT_MAX_PAGES,
    positiveInteger(maxPages, EXPORT_MAX_PAGES),
  );
  const total =
    typeof totalRows === "number" && Number.isFinite(totalRows) && totalRows > 0
      ? Math.trunc(totalRows)
      : 0;
  const pages =
    total === 0 ? 0 : Math.min(Math.ceil(total / pageSizeValue), maxPagesValue);
  const rowCap = pageSizeValue * maxPagesValue;

  return {
    pages,
    truncated: total > pages * pageSizeValue,
    rowCap,
  };
}

/** Notice payload shared by the XLSX, CSV and route layers. */
export type ExportNotice = {
  truncated: boolean;
  exportedRows: number;
  totalRows: number;
  rowCap: number;
  filters: string;
};

/**
 * Visible register warning text. Returns null at or below the cap so the page
 * cannot render a scary warning for a complete export.
 */
export function exportTruncationWarning(
  totalRows: number,
  rowCap: number = EXPORT_ROW_CAP,
): string | null {
  if (!(totalRows > rowCap)) return null;
  const cap = rowCap.toLocaleString("en-IN");
  const total = totalRows.toLocaleString("en-IN");
  return `Exports include at most ${cap} rows. ${total} claims match the current filters.`;
}
