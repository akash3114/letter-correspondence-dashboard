import { balanceClaimed } from "@/lib/financials";
import type { MatterFilterState } from "@/lib/matter-filters";
import { formatRupeesAsCrore } from "@/lib/money";

export type DashboardKpiKey =
  "totalClaimed" | "approvedClaim" | "receivedAmount" | "balanceClaim";

export type DashboardKpi = {
  key: DashboardKpiKey;
  label: string;
  value: string;
  note: string;
  href: string;
};

export type DashboardFinancials = {
  claimed: string;
  approved: string;
  settled: string;
};

export type DashboardKpiHref = (patch?: Partial<MatterFilterState>) => string;

// Each KPI link must expose the measure it summarises; export then carries the
// same canonical columns so the clicked-through rows can be reconciled.
const AMOUNT_COLUMNS = ["number", "claimed", "approved", "settled", "balance"];

const amount = (value: string): bigint => BigInt(value || "0");

/**
 * The dashboard's four confirmed financial measures. Balance claim is the
 * current claimed amount less received/settled (not the approved-based
 * outstanding amount) and stays exact even when negative.
 */
export function buildDashboardKpis(
  financials: DashboardFinancials,
  registerHref: DashboardKpiHref,
): DashboardKpi[] {
  const claimed = amount(financials.claimed);
  const approved = amount(financials.approved);
  const settled = amount(financials.settled);

  return [
    {
      key: "totalClaimed",
      label: "Total claimed",
      value: formatRupeesAsCrore(claimed),
      note: "Claimed in your scope",
      href: registerHref(),
    },
    {
      key: "approvedClaim",
      label: "Approved claim",
      value: formatRupeesAsCrore(approved),
      note: "Approved in your scope",
      href: registerHref({
        approvedOnly: true,
        columns: AMOUNT_COLUMNS,
      }),
    },
    {
      key: "receivedAmount",
      label: "Received amount",
      value: formatRupeesAsCrore(settled),
      note: "Settled in your scope",
      href: registerHref({
        settledOnly: true,
        columns: AMOUNT_COLUMNS,
      }),
    },
    {
      key: "balanceClaim",
      label: "Balance claim",
      value: formatRupeesAsCrore(balanceClaimed(claimed, settled)),
      note: "Claimed less received",
      href: registerHref({ columns: AMOUNT_COLUMNS }),
    },
  ];
}
