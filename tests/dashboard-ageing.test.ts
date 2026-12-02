import { describe, expect, it } from "vitest";
import {
  agedOpenMatters,
  isAgedAgeingBucket,
  type AgeingBucketCount,
} from "@/lib/analytics";
import {
  clearDashboardFilter,
  DASHBOARD_QUERY_KEYS,
  dashboardFilterParams,
  DEFAULT_AGEING_THRESHOLD_DAYS,
  parseDashboardFilters,
  resetDashboardFilters,
} from "@/lib/dashboard-filters";

/** The seeded bucket catalogue (prisma/seed/masters.ts). */
const seededBuckets: AgeingBucketCount[] = [
  { label: "0-7", minDays: 0, maxDays: 7, count: 3, amount: "30" },
  { label: "8-15", minDays: 8, maxDays: 15, count: 2, amount: "20" },
  { label: "16-30", minDays: 16, maxDays: 30, count: 5, amount: "50" },
  { label: "31-60", minDays: 31, maxDays: 60, count: 4, amount: "40" },
  { label: "61-90", minDays: 61, maxDays: 90, count: 1, amount: "10" },
  { label: "over 90", minDays: 91, maxDays: null, count: 6, amount: "60" },
];

describe("ageing threshold", () => {
  it("defaults to 30 days and keeps the threshold in the URL", () => {
    expect(DEFAULT_AGEING_THRESHOLD_DAYS).toBe(30);
    expect(DASHBOARD_QUERY_KEYS.ageDays).toBe("df_ageDays");
    // A non-default threshold is round-tripped through the URL; the default is
    // never emitted, so an unfiltered URL stays short and shareable.
    expect(parseDashboardFilters({ df_ageDays: "90" }).ageDays).toBe(90);
    expect(
      dashboardFilterParams(resetDashboardFilters()).has("df_ageDays"),
    ).toBe(false);
    expect(
      dashboardFilterParams({ ...resetDashboardFilters(), ageDays: 60 }).get(
        "df_ageDays",
      ),
    ).toBe("60");
  });

  it("excludes 16-30 but includes 31-60 and older at the 30-day threshold", () => {
    const bucket = (label: string) =>
      seededBuckets.find((item) => item.label === label)!;

    // The register derives age from the bucket minimum, so a bucket that
    // straddles the threshold is never counted as aged.
    expect(isAgedAgeingBucket(bucket("16-30"), 30)).toBe(false);
    expect(isAgedAgeingBucket(bucket("8-15"), 30)).toBe(false);
    expect(isAgedAgeingBucket(bucket("31-60"), 30)).toBe(true);
    expect(isAgedAgeingBucket(bucket("61-90"), 30)).toBe(true);
    expect(isAgedAgeingBucket(bucket("over 90"), 30)).toBe(true);

    const aged = agedOpenMatters(seededBuckets, 30);
    expect(aged.count).toBe(11); // 4 + 1 + 6
    expect(aged.amount).toBe(110n); // 40 + 10 + 60
  });

  it("includes 16-30 once the threshold is at or below its minimum", () => {
    expect(isAgedAgeingBucket(seededBuckets[2]!, 16)).toBe(true);
    expect(isAgedAgeingBucket(seededBuckets[2]!, 15)).toBe(true);

    const aged = agedOpenMatters(seededBuckets, 16);
    expect(aged.count).toBe(16); // 5 + 4 + 1 + 6
    expect(aged.amount).toBe(160n);
  });

  it("moves the boundary up for a stricter threshold", () => {
    const aged = agedOpenMatters(seededBuckets, 61);
    expect(aged.count).toBe(7); // 1 + 6
    expect(aged.amount).toBe(70n);

    const aged90 = agedOpenMatters(seededBuckets, 91);
    expect(aged90.count).toBe(6);
    expect(aged90.amount).toBe(60n);
  });

  it("never counts rows outside the configured buckets", () => {
    const rows: AgeingBucketCount[] = [
      ...seededBuckets,
      {
        label: "Unbucketed",
        minDays: null,
        maxDays: null,
        count: 9,
        amount: "900",
      },
    ];
    expect(isAgedAgeingBucket(rows[6]!, 1)).toBe(false);
    expect(agedOpenMatters(rows, 30)).toEqual({
      count: 11,
      amount: 110n,
    });
  });

  it("returns zeroes for an empty bucket list", () => {
    expect(agedOpenMatters([], 30)).toEqual({ count: 0, amount: 0n });
  });
});

describe("dashboard date bounds", () => {
  it("keeps explicit dates authoritative and still validates them", () => {
    const filters = parseDashboardFilters({
      [DASHBOARD_QUERY_KEYS.dateFrom]: "2026-13-40",
      [DASHBOARD_QUERY_KEYS.dateTo]: "2026-02-30",
    });
    expect(filters.dateFrom).toBe("");
    expect(filters.dateTo).toBe("");

    const swapped = parseDashboardFilters({
      [DASHBOARD_QUERY_KEYS.dateFrom]: "2026-03-31",
      [DASHBOARD_QUERY_KEYS.dateTo]: "2026-01-01",
    });
    expect(swapped.dateFrom).toBe("2026-01-01");
    expect(swapped.dateTo).toBe("2026-03-31");
  });

  it("clears dates without touching other filter state", () => {
    const filters = {
      ...resetDashboardFilters(),
      dateFrom: "2026-01-01",
      q: "notice",
    };
    const cleared = clearDashboardFilter(filters, "dateFrom");
    expect(cleared.dateFrom).toBe("");
    expect(cleared.q).toBe("notice");
    expect(filters.dateFrom).toBe("2026-01-01");
  });
});
