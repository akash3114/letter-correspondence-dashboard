import { describe, expect, it } from "vitest";
import {
  financialYearDateRange,
  financialYearForDate,
  financialYearForMatter,
} from "@/lib/financial-year";

describe("financialYearForDate", () => {
  it("starts the financial year in April", () => {
    expect(financialYearForDate(new Date("2026-04-01T00:00:00Z"))).toBe(
      "FY2026-27",
    );
    expect(financialYearForDate(new Date("2026-08-15T00:00:00Z"))).toBe(
      "FY2026-27",
    );
  });

  it("ends the financial year on 31 March", () => {
    expect(financialYearForDate(new Date("2027-03-31T00:00:00Z"))).toBe(
      "FY2026-27",
    );
    expect(financialYearForDate(new Date("2027-04-01T00:00:00Z"))).toBe(
      "FY2027-28",
    );
  });

  it("rolls over the calendar year", () => {
    expect(financialYearForDate(new Date("2025-12-15T00:00:00Z"))).toBe(
      "FY2025-26",
    );
    expect(financialYearForDate(new Date("2026-01-01T00:00:00Z"))).toBe(
      "FY2025-26",
    );
  });

  it("accepts ISO strings and rejects invalid dates", () => {
    expect(financialYearForDate("2025-12-15T00:00:00Z")).toBe("FY2025-26");
    expect(() => financialYearForDate("not-a-date")).toThrow(RangeError);
  });

  it("uses the UTC instant rather than the local calendar date", () => {
    // In IST this instant is 1 April 2026, but the financial year is still
    // determined by its UTC date (31 March 2026).
    expect(financialYearForDate(new Date("2026-04-01T00:30:00+05:30"))).toBe(
      "FY2025-26",
    );
  });
});

describe("financialYearDateRange", () => {
  it("returns inclusive UTC bounds for the label", () => {
    expect(financialYearDateRange("FY2025-26")).toEqual({
      from: "2025-04-01",
      to: "2026-03-31",
    });
  });

  it("rejects malformed or inconsistent labels", () => {
    expect(() => financialYearDateRange("2025-26")).toThrow(RangeError);
    expect(() => financialYearDateRange("FY2025-27")).toThrow(RangeError);
  });
});

describe("financialYearForMatter", () => {
  it("uses the latest correspondence letter date ahead of creation date", () => {
    expect(
      financialYearForMatter({
        latestLetterDate: new Date("2025-12-15T00:00:00Z"),
        createdAt: new Date("2026-05-10T00:00:00Z"),
      }),
    ).toBe("FY2025-26");
  });

  it("falls back to the creation date when no letter date exists", () => {
    const createdAt = new Date("2026-05-10T00:00:00Z");

    expect(financialYearForMatter({ latestLetterDate: null, createdAt })).toBe(
      "FY2026-27",
    );
    expect(financialYearForMatter({ createdAt })).toBe("FY2026-27");
  });
});
