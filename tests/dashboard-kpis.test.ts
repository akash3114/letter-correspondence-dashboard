import { describe, expect, it } from "vitest";
import {
  buildDashboardKpis,
  type DashboardKpiHref,
} from "@/lib/dashboard-kpis";
import { balanceClaimed } from "@/lib/financials";
import {
  emptyMatterFilters,
  REGISTER_COLUMNS,
  registerHref as canonicalRegisterHref,
} from "@/lib/matter-filters";
import { formatRupeesAsCrore } from "@/lib/money";

const ALL_COLUMNS = REGISTER_COLUMNS.map((column) => column.key);

const registerHref: DashboardKpiHref = (patch = {}) =>
  canonicalRegisterHref("/register", {
    ...emptyMatterFilters(),
    ...patch,
    columns: patch.columns ?? ALL_COLUMNS,
  });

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
      "₹11.11 crore",
    ]);
    expect(kpis.map(({ href }) => href)).toEqual([
      "/register",
      "/register?approvedOnly=1&cols=number%2Cclaimed%2Capproved%2Csettled%2Cbalance",
      "/register?settledOnly=1&cols=number%2Cclaimed%2Capproved%2Csettled%2Cbalance",
      "/register?cols=number%2Cclaimed%2Capproved%2Csettled%2Cbalance",
    ]);
    expect(REGISTER_COLUMNS.map((column) => column.key)).toEqual(
      expect.arrayContaining(["settled", "balance"]),
    );
  });

  it("derives Balance claim as current claimed minus Received amount", () => {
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
      value: "₹3.00 crore",
    });
    expect(balanceClaimed(60000000n, 30000000n)).toBe(30000000n);
  });

  it("uses the claimed amount, not the approved amount, for Balance claim", () => {
    const kpis = buildDashboardKpis(
      {
        claimed: "40000000",
        approved: "10000000",
        settled: "30000000",
      },
      registerHref,
    );

    // An outstanding-style calculation from approved would display -₹2.00 crore.
    expect(balanceClaimed(40000000n, 30000000n)).toBe(10000000n);
    expect(kpis.at(-1)?.value).toBe("₹1.00 crore");
  });

  it("never clamps a negative balance claim", () => {
    const claimed = "20000000";
    const settled = "30000000";
    const kpis = buildDashboardKpis(
      { claimed, approved: "10000000", settled },
      registerHref,
    );

    expect(
      formatRupeesAsCrore(balanceClaimed(BigInt(claimed), BigInt(settled))),
    ).toBe("-₹1.00 crore");
    expect(kpis.at(-1)?.value).toBe("-₹1.00 crore");
  });

  it("keeps BigInt precision through the KPI builder", () => {
    const claimed = "9007199254740993000000000";
    const settled = "1";
    const kpis = buildDashboardKpis(
      { claimed, approved: "1", settled },
      registerHref,
    );

    expect(balanceClaimed(BigInt(claimed), BigInt(settled))).toBe(
      BigInt(claimed) - BigInt(settled),
    );
    // A Number-based builder would lose precision before formatting.
    expect(kpis.at(-1)?.value).toBe(
      formatRupeesAsCrore(BigInt(claimed) - BigInt(settled)),
    );
  });
});
