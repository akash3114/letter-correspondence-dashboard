import { describe, expect, it } from "vitest";
import { balanceClaimed, outstandingAmount } from "@/lib/financials";

describe("outstandingAmount", () => {
  it("returns approved minus settled exactly", () => {
    expect(outstandingAmount(100n, 40n)).toBe(60n);
  });

  it("keeps a negative outstanding instead of clamping it", () => {
    expect(outstandingAmount(10n, 30n)).toBe(-20n);
  });

  it("keeps bigint precision above Number.MAX_SAFE_INTEGER", () => {
    const approved = 9_007_199_254_740_993n;

    expect(outstandingAmount(approved, 1n)).toBe(9_007_199_254_740_992n);
  });
});

describe("balanceClaimed", () => {
  it("returns current claimed minus settled exactly", () => {
    expect(balanceClaimed(100n, 40n)).toBe(60n);
  });

  it("keeps a negative balance instead of clamping it", () => {
    expect(balanceClaimed(10n, 30n)).toBe(-20n);
  });

  it("keeps bigint precision above Number.MAX_SAFE_INTEGER", () => {
    const claimed = 9_007_199_254_740_993n;

    expect(balanceClaimed(claimed, 1n)).toBe(9_007_199_254_740_992n);
  });
});
