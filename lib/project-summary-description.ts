import type { ProjectSummaryItem } from "@/lib/analytics";
import { formatRupeesAsCrore, nonNegativeBalance } from "@/lib/money";

export type ProjectSummaryTotals = {
  projects: number;
  claims: number;
  claimed: bigint;
  approved: bigint;
  rejected: bigint;
  received: bigint;
  balance: bigint;
};

/**
 * Aggregate the already-filtered project rows with BigInt arithmetic.
 *
 * `balance` sums each project's clamped balance, so it agrees with the table
 * and can never present a negative receivable. Every rupee value stays exact
 * even when it exceeds Number.MAX_SAFE_INTEGER.
 */
export function buildProjectSummaryTotals(
  items: readonly ProjectSummaryItem[],
): ProjectSummaryTotals {
  return items.reduce<ProjectSummaryTotals>(
    (totals, item) => ({
      projects: totals.projects + 1,
      claims: totals.claims + item.claims,
      claimed: totals.claimed + BigInt(item.claimed),
      approved: totals.approved + BigInt(item.approved),
      rejected: totals.rejected + BigInt(item.rejected),
      received: totals.received + BigInt(item.received),
      balance: totals.balance + nonNegativeBalance(item.balance, 0n),
    }),
    {
      projects: 0,
      claims: 0,
      claimed: 0n,
      approved: 0n,
      rejected: 0n,
      received: 0n,
      balance: 0n,
    },
  );
}

function countWithNoun(count: number, singular: string, plural: string) {
  return `${count.toLocaleString("en-IN")} ${count === 1 ? singular : plural}`;
}

/** Two compact sentences describing the filtered project-summary totals. */
export function formatProjectSummaryDescription(
  items: readonly ProjectSummaryItem[],
): string {
  const totals = buildProjectSummaryTotals(items);

  return (
    `Across ${countWithNoun(totals.projects, "project", "projects")} and ` +
    `${countWithNoun(totals.claims, "claim", "claims")}, ` +
    `${formatRupeesAsCrore(totals.claimed)} is claimed, ` +
    `${formatRupeesAsCrore(totals.approved)} is approved, and ` +
    `${formatRupeesAsCrore(totals.rejected)} is rejected. ` +
    `Received amounts total ${formatRupeesAsCrore(totals.received)}; ` +
    `the outstanding balance is ${formatRupeesAsCrore(totals.balance)}, ` +
    `calculated per project as approved less received and never below zero.`
  );
}
