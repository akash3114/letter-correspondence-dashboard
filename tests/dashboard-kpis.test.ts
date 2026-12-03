import { describe, expect, it } from "vitest";
import {
  buildDashboardKpis,
  type DashboardKpiHref,
} from "@/lib/dashboard-kpis";
import { formatRupeesAsCrore, nonNegativeBalance } from "@/lib/money";

const registerHref: DashboardKpiHref = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return query ? `/register?${query}` : "/register";
};

const financials = {
  claimed: "123456789",
  approved: "98765432",
  settled: "12345678",
};

describe("dashboard KPIs", () => {
  it("maps the four exact financial measures from the dashboard payload", () => {
    const kpis = buildDashboardKpis(financials, registerHref);

    expect(kpis).toHaveLength(4);
    expect(kpis.map(({ label }) => label)).toEqual([
      "Total claimed",
      "Approved claim",
      "Received amount",
      "Balance claim",
    ]);
    expect(kpis.map(({ key }) => key)).toEqual([
      "totalClaimed",
      "approvedClaim",
      "receivedAmount",
      "balanceClaim",
    ]);
    expect(kpis.map(({ value }) => value)).toEqual([
      "₹12.35 crore",
      "₹9.88 crore",
      "₹1.23 crore",
      "₹8.64 crore",
    ]);
    expect(kpis.map(({ href }) => href)).toEqual([
      "/register",
      "/register?cols=number%2Cclaimed%2Capproved",
      "/register?cols=number%2Cclaimed%2Capproved",
      "/register?cols=number%2Cclaimed%2Capproved",
    ]);
  });

  it("derives Balance claim as approved minus Received amount", () => {
    const kpis = buildDashboardKpis(
      {
        claimed: "60000000",
        approved: "50000000",
        settled: "30000000",
      },
      registerHref,
    );

    expect(kpis.at(-1)).toMatchObject({
      label: "Balance claim",
      value: "₹2.00 crore",
    });
    expect(nonNegativeBalance(50000000n, 30000000n)).toBe(20000000n);
  });

  it("never lets a displayed balance become negative", () => {
    const approved = "10000000";
    const settled = "30000000";
    const kpis = buildDashboardKpis(
      { claimed: "40000000", approved, settled },
      registerHref,
    );

    // An unclamped builder would display -₹2.00 crore here.
    expect(formatRupeesAsCrore(BigInt(approved) - BigInt(settled))).toBe(
      "-₹2.00 crore",
    );
    expect(nonNegativeBalance(approved, settled)).toBe(0n);
    expect(nonNegativeBalance("0", "0")).toBe(0n);
    expect(kpis.at(-1)?.value).toBe("₹0.00 crore");
  });

  it("keeps BigInt precision through the KPI builder", () => {
    const approved = "9007199254740993000000000";
    const settled = "1";
    const kpis = buildDashboardKpis(
      { claimed: approved, approved, settled },
      registerHref,
    );

    expect(nonNegativeBalance(approved, settled)).toBe(
      BigInt(approved) - BigInt(settled),
    );
    // A Number-based builder would lose precision before formatting.
    expect(kpis.at(-1)?.value).toBe(
      formatRupeesAsCrore(BigInt(approved) - BigInt(settled)),
    );
  });
});
