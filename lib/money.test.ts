import { describe, expect, it } from "vitest";
import {
  convertCroreToRupees,
  formatRupeesAsCrore,
  formatRupeesAsCroreInput,
} from "./money";

describe("rupee and crore conversion", () => {
  it("formats rupees as Indian-grouped crore values", () => {
    expect(formatRupeesAsCrore(BigInt(123_456_789))).toBe("₹12.35 crore");
    expect(formatRupeesAsCrore(BigInt("1234000000000"))).toBe(
      "₹1,23,400.00 crore",
    );
  });

  it("rounds using integer arithmetic, including negative values", () => {
    expect(formatRupeesAsCrore(BigInt(1_234_567))).toBe("₹0.12 crore");
    expect(formatRupeesAsCrore(BigInt(-1_500_000))).toBe("-₹0.15 crore");
    expect(formatRupeesAsCrore(BigInt(10_000_000), 0)).toBe("₹1 crore");
  });

  it("uses an em dash for missing amounts", () => {
    expect(formatRupeesAsCrore(null)).toBe("—");
    expect(formatRupeesAsCrore(undefined)).toBe("—");
  });

  it("rejects unsupported display precision", () => {
    expect(() => formatRupeesAsCrore(BigInt(100), 8)).toThrow(RangeError);
  });

  it("converts crore input to exact whole rupees", () => {
    expect(convertCroreToRupees("1.2345678")).toBe(BigInt(12_345_678));
    expect(convertCroreToRupees("-0.0000001")).toBe(BigInt(-1));
    expect(convertCroreToRupees("2")).toBe(BigInt(20_000_000));
  });

  it("rejects values that cannot be represented as whole rupees", () => {
    expect(() => convertCroreToRupees("1.00000001")).toThrow(RangeError);
    expect(() => convertCroreToRupees("1,000")).toThrow(RangeError);
  });

  it("formats whole-rupee balances as short crore input values", () => {
    expect(formatRupeesAsCroreInput(BigInt(12_500_000))).toBe("1.25");
    expect(formatRupeesAsCroreInput(BigInt(20_000_000))).toBe("2");
    expect(formatRupeesAsCroreInput(BigInt(1))).toBe("0.0000001");
    expect(formatRupeesAsCroreInput(BigInt(-5_000_000))).toBe("-0.5");
  });
});
