import { formatRupeesAsCrore, nonNegativeBalance } from "@/lib/money";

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

export type DashboardKpiHref = (params?: Record<string, string>) => string;

const amount = (value: string): bigint => BigInt(value || "0");

/**
 * The dashboard's four confirmed financial measures. Balance claim is derived
 * from approved minus received/settled (not read from `financials.outstanding`)
 * and is clamped at zero so the UI never shows a negative balance.
 */
export function buildDashboardKpis(
  financials: DashboardFinancials,
  registerHref: DashboardKpiHref,
): DashboardKpi[] {
  const claimed = amount(financials.claimed);
  const approved = amount(financials.approved);
  const received = amount(financials.settled);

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
      href: registerHref({ cols: "number,claimed,approved" }),
    },
    {
      key: "receivedAmount",
      label: "Received amount",
      value: formatRupeesAsCrore(received),
      note: "Settled in your scope",
      href: registerHref({ cols: "number,claimed,approved" }),
    },
    {
      key: "balanceClaim",
      label: "Balance claim",
      value: formatRupeesAsCrore(nonNegativeBalance(approved, received)),
      note: "Approved less received",
      href: registerHref({ cols: "number,claimed,approved" }),
    },
  ];
}
