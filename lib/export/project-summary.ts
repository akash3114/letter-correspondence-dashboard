import type { ProjectSummaryClaim, ProjectSummaryItem } from "@/lib/analytics";
import { buildXlsxWorkbook, type XlsxColumn } from "@/lib/export/xlsx";

/**
 * Exact financial columns for the project-summary workbook. Amount cells keep
 * the raw rupee decimal string so the spreadsheet remains exact for any
 * downstream calculation; the dashboard table is the crore-formatted view.
 */
export const PROJECT_SUMMARY_COLUMNS: XlsxColumn[] = [
  { header: "Project", key: "project" },
  { header: "Claims", key: "claims" },
  { header: "Claimed", key: "claimed" },
  { header: "Approved", key: "approved" },
  { header: "Rejected", key: "rejected" },
  { header: "Received", key: "received" },
  { header: "Balance", key: "balance" },
];

/** Columns for sheet 2: one row per filtered claim. */
export const PROJECT_CLAIM_COLUMNS: XlsxColumn[] = [
  { header: "Project", key: "project" },
  { header: "Claim number", key: "number" },
  { header: "Description", key: "description" },
  { header: "Claimed", key: "claimed" },
  { header: "Approved", key: "approved" },
  { header: "Rejected", key: "rejected" },
  { header: "Received", key: "received" },
  { header: "Balance", key: "balance" },
];

export function projectSummaryRows(
  items: readonly ProjectSummaryItem[],
): Array<Record<string, string>> {
  return items.map((item) => ({
    project: item.label,
    claims: String(item.claims),
    claimed: item.claimed,
    approved: item.approved,
    rejected: item.rejected,
    received: item.received,
    balance: item.balance,
  }));
}

export function projectClaimRows(
  claims: readonly ProjectSummaryClaim[],
): Array<Record<string, string>> {
  return claims.map((claim) => ({
    project: claim.project,
    number: claim.number,
    description: claim.description,
    claimed: claim.claimed,
    approved: claim.approved,
    rejected: claim.rejected,
    received: claim.received,
    balance: claim.balance,
  }));
}

/**
 * Project aggregates stay on sheet 1 exactly as before; individual claims are
 * appended as sheet 2 so the aggregate workbook remains familiar.
 */
export function buildProjectSummaryXlsx(
  items: readonly ProjectSummaryItem[],
  claims: readonly ProjectSummaryClaim[] = [],
): Uint8Array {
  return buildXlsxWorkbook([
    {
      name: "Project summary",
      rows: projectSummaryRows(items),
      columns: PROJECT_SUMMARY_COLUMNS,
    },
    {
      name: "Claim detail",
      rows: projectClaimRows(claims),
      columns: PROJECT_CLAIM_COLUMNS,
    },
  ]);
}
