import { describe, expect, it } from "vitest";
import {
  DASHBOARD_MULTI_FIELDS,
  DASHBOARD_QUERY_PREFIX,
  DASHBOARD_QUERY_KEYS,
  EMPTY_DASHBOARD_FILTERS,
  MAX_VALUES_PER_FIELD,
  clearDashboardFilter,
  countActiveDashboardFilters,
  dashboardFilterParams,
  dashboardFilterWhere,
  dashboardFiltersHref,
  hasActiveDashboardFilters,
  lastNDaysDateRange,
  parseAgeingThresholdDays,
  parseDashboardFilters,
  parseRangeDays,
  resetDashboardFilters,
  toggleDashboardFilter,
  DEFAULT_AGEING_THRESHOLD_DAYS,
  DEFAULT_RANGE_DAYS,
  MAX_AGEING_THRESHOLD_DAYS,
  MAX_RANGE_DAYS,
  RANGE_PRESET_DAYS,
} from "@/lib/dashboard-filters";

const filter = (overrides: Partial<typeof EMPTY_DASHBOARD_FILTERS> = {}) => ({
  ...resetDashboardFilters(),
  ...overrides,
});

describe("dashboard URL filter parsing", () => {
  it("reads repeated keys from URLSearchParams and plain search-param objects", () => {
    const params = new URLSearchParams();
    params.append(DASHBOARD_QUERY_KEYS.status, "s1");
    params.append(DASHBOARD_QUERY_KEYS.status, "s2");
    params.append(DASHBOARD_QUERY_KEYS.status, "s1");
    params.append(DASHBOARD_QUERY_KEYS.entity, "e1");
    params.set(DASHBOARD_QUERY_KEYS.q, "  Toll notice  ");

    const fromParams = parseDashboardFilters(params);
    const fromObject = parseDashboardFilters({
      [DASHBOARD_QUERY_KEYS.status]: ["s1", "s2", "s1"],
      [DASHBOARD_QUERY_KEYS.entity]: "e1",
      [DASHBOARD_QUERY_KEYS.q]: ["  Toll notice  ", "ignored"],
    });

    expect(fromParams.status).toEqual(["s1", "s2"]);
    expect(fromObject.status).toEqual(["s1", "s2"]);
    expect(fromParams.entity).toEqual(["e1"]);
    expect(fromObject.entity).toEqual(["e1"]);
    expect(fromParams.q).toBe("Toll notice");
    expect(fromObject.q).toBe("Toll notice");
  });

  it("drops unknown ids, enforces the id and text caps, and never mutates input", () => {
    const values = Array.from(
      { length: MAX_VALUES_PER_FIELD + 8 },
      (_, index) => `id-${index}`,
    );
    const query = {
      [DASHBOARD_QUERY_KEYS.status]: [
        ...values,
        "has space",
        "../../admin",
        "x".repeat(129),
        "valid:1.2-3_4",
      ],
      [DASHBOARD_QUERY_KEYS.q]: "a".repeat(260),
    };
    const original = query[DASHBOARD_QUERY_KEYS.status].slice();
    const filters = parseDashboardFilters(query);

    expect(filters.status).toEqual(values.slice(0, MAX_VALUES_PER_FIELD));
    expect(filters.q).toHaveLength(200);
    expect(query[DASHBOARD_QUERY_KEYS.status]).toEqual(original);
  });

  it("reads the claim-number and ageing-threshold URL keys", () => {
    const filters = parseDashboardFilters({
      df_number: "NH48/2026",
      df_ageDays: "90",
    });
    expect(filters.number).toBe("NH48/2026");
    expect(filters.ageDays).toBe(90);
    // The threshold adds no data predicate, and the default is never emitted.
    expect(dashboardFilterWhere(filters)).toEqual({
      AND: [{ number: { contains: "NH48/2026", mode: "insensitive" } }],
    });
    expect(
      dashboardFilterParams(resetDashboardFilters()).has("df_ageDays"),
    ).toBe(false);
    expect(
      dashboardFilterParams(resetDashboardFilters()).has("df_number"),
    ).toBe(false);
  });

  it("ignores the removed Owner and HO handler dashboard keys", () => {
    const filters = parseDashboardFilters({
      df_owner: "u1",
      df_handler: "u2",
      df_status: "s1",
    });

    expect(filters).not.toHaveProperty("owner");
    expect(filters).not.toHaveProperty("handler");
    expect("df_owner" in DASHBOARD_QUERY_KEYS).toBe(false);
    expect("df_handler" in DASHBOARD_QUERY_KEYS).toBe(false);
    expect(filters.status).toEqual(["s1"]);
  });

  it("validates ISO createdAt bounds and swaps reversed dates", () => {
    const invalid = parseDashboardFilters({
      [DASHBOARD_QUERY_KEYS.dateFrom]: "2026-02-30",
      [DASHBOARD_QUERY_KEYS.dateTo]: "not-a-date",
    });
    expect(invalid.dateFrom).toBe("");
    expect(invalid.dateTo).toBe("");

    const swapped = parseDashboardFilters({
      [DASHBOARD_QUERY_KEYS.dateFrom]: "2026-03-31",
      [DASHBOARD_QUERY_KEYS.dateTo]: "2026-01-01",
    });
    expect(swapped.dateFrom).toBe("2026-01-01");
    expect(swapped.dateTo).toBe("2026-03-31");
  });
});

describe("dashboard filter URL state", () => {
  it("serializes only dashboard-prefixed keys with repeated multi-select values", () => {
    const filters = filter({
      q: "notice",
      status: ["s1", "s2"],
      entity: ["e1", "e2"],
      claimType: ["c1", "c2", "c3"],
      dateFrom: "2026-01-01",
    });

    const params = dashboardFilterParams(filters);
    expect(params.getAll(DASHBOARD_QUERY_KEYS.status)).toEqual(["s1", "s2"]);
    expect(params.getAll(DASHBOARD_QUERY_KEYS.entity)).toEqual(["e1", "e2"]);
    expect(params.getAll(DASHBOARD_QUERY_KEYS.claimType)).toEqual([
      "c1",
      "c2",
      "c3",
    ]);
    expect(params.get(DASHBOARD_QUERY_KEYS.q)).toBe("notice");
    expect(params.has("df_number")).toBe(false);
    expect(params.has("df_ageDays")).toBe(false);
    expect(
      [...params.keys()].every((key) => key.startsWith(DASHBOARD_QUERY_PREFIX)),
    ).toBe(true);
    expect(
      Object.values(DASHBOARD_QUERY_KEYS).every((key) =>
        key.startsWith(DASHBOARD_QUERY_PREFIX),
      ),
    ).toBe(true);
    expect(params.has("status")).toBe(false);
    expect(params.has("unexpected")).toBe(false);

    expect(dashboardFiltersHref(filters)).toBe(
      `/dashboard?${params.toString()}`,
    );
    expect(dashboardFiltersHref(resetDashboardFilters())).toBe("/dashboard");
    expect(parseDashboardFilters(params)).toEqual(filters);
    const withUnknown = new URLSearchParams(params);
    withUnknown.set("unexpected", "ignored");
    expect(parseDashboardFilters(withUnknown)).toEqual(filters);
  });

  it("persists the analytics/project-summary view in the same URL state", () => {
    const summary = filter({ view: "summary", status: ["s1"] });
    const params = dashboardFilterParams(summary);

    expect(params.get(DASHBOARD_QUERY_KEYS.view)).toBe("summary");
    expect(parseDashboardFilters(params).view).toBe("summary");
    expect(dashboardFiltersHref(summary)).toBe(
      `/dashboard?${params.toString()}`,
    );
    expect(dashboardFiltersHref(resetDashboardFilters())).toBe("/dashboard");
    // View is navigation state, not a data filter: it neither narrows the query
    // nor inflates the active-filter badge.
    expect(parseDashboardFilters({ df_view: "nonsense" }).view).toBe(
      "analytics",
    );
    expect(dashboardFilterWhere(summary)).toEqual({
      AND: [{ OR: [{ statusId: "s1" }] }],
    });
    expect(countActiveDashboardFilters(summary)).toBe(1);
  });

  it("keeps the quick range presets, custom days and the ageing threshold", () => {
    expect(RANGE_PRESET_DAYS).toEqual([7, 30, 90]);
    expect(DEFAULT_RANGE_DAYS).toBe(30);
    expect(DEFAULT_AGEING_THRESHOLD_DAYS).toBe(30);
    expect(lastNDaysDateRange(30, new Date("2026-11-27T18:45:00Z"))).toEqual({
      from: "2026-10-29",
      to: "2026-11-27",
    });
    expect(lastNDaysDateRange(7, new Date("2026-11-27T00:00:10Z"))).toEqual({
      from: "2026-11-21",
      to: "2026-11-27",
    });
    expect(parseRangeDays(["0"])).toBe(1);
    expect(parseRangeDays(["99999"])).toBe(MAX_RANGE_DAYS);
    expect(parseRangeDays(["abc"], 30)).toBe(30);
    expect(parseAgeingThresholdDays([])).toBe(DEFAULT_AGEING_THRESHOLD_DAYS);
    expect(parseAgeingThresholdDays(["0"])).toBe(1);
    expect(parseAgeingThresholdDays(["3651"])).toBe(MAX_AGEING_THRESHOLD_DAYS);
    expect(parseAgeingThresholdDays(["abc"])).toBe(30);
    expect(parseAgeingThresholdDays(["9999999999"])).toBe(30);
  });

  it("clears one value, a whole field, and scalars without mutating state", () => {
    const original = filter({
      q: "notice",
      status: ["s1", "s2"],
      dateFrom: "2026-01-01",
    });
    const snapshot = structuredClone(original);

    expect(clearDashboardFilter(original, "status", "s1").status).toEqual([
      "s2",
    ]);
    expect(clearDashboardFilter(original, "status").status).toEqual([]);
    expect(clearDashboardFilter(original, "q").q).toBe("");
    expect(clearDashboardFilter(original, "dateFrom").dateFrom).toBe("");
    expect(original).toEqual(snapshot);
  });

  it("toggles one checkbox value, caps selections and preserves other fields", () => {
    const original = filter({ q: "notice", status: ["s1"], project: ["p1"] });
    const snapshot = structuredClone(original);

    const added = toggleDashboardFilter(original, "status", "s2", true);
    expect(added.status).toEqual(["s1", "s2"]);
    expect(added.q).toBe("notice");
    expect(added.project).toEqual(["p1"]);
    expect(toggleDashboardFilter(added, "status", "s2", false).status).toEqual([
      "s1",
    ]);

    const full = filter({
      status: Array.from({ length: MAX_VALUES_PER_FIELD }, (_, i) => `s${i}`),
    });
    const capped = toggleDashboardFilter(full, "status", "new", true);
    expect(capped.status).toHaveLength(MAX_VALUES_PER_FIELD);
    expect(capped.status[0]).toBe("s1");
    expect(capped.status.at(-1)).toBe("new");
    expect(original).toEqual(snapshot);

    expect(hasActiveDashboardFilters(resetDashboardFilters())).toBe(false);
    expect(hasActiveDashboardFilters(added)).toBe(true);
  });

  it("counts every active filter value for the trigger badge", () => {
    expect(countActiveDashboardFilters(resetDashboardFilters())).toBe(0);
    expect(
      countActiveDashboardFilters(
        filter({
          q: "notice",
          status: ["s1", "s2"],
          dateFrom: "2026-01-01",
        }),
      ),
    ).toBe(4);
    expect(countActiveDashboardFilters(filter({ ageDays: 45 }))).toBe(1);
  });
});

describe("dashboard Prisma predicate", () => {
  it("ORs values within a field and ANDs across fields with createdAt bounds", () => {
    const where = dashboardFilterWhere(
      filter({
        q: "NH48",
        status: ["s1", "s2"],
        project: ["p1"],
        dateFrom: "2026-01-01",
        dateTo: "2026-01-31",
      }),
    );

    expect(where).toEqual({
      AND: [
        {
          OR: [
            { number: { contains: "NH48", mode: "insensitive" } },
            { subject: { contains: "NH48", mode: "insensitive" } },
            { remarks: { contains: "NH48", mode: "insensitive" } },
            {
              latestCorrespondence: {
                OR: [
                  { referenceNo: { contains: "NH48", mode: "insensitive" } },
                  { subject: { contains: "NH48", mode: "insensitive" } },
                ],
              },
            },
          ],
        },
        { OR: [{ projectId: "p1" }] },
        { OR: [{ statusId: "s1" }, { statusId: "s2" }] },
        {
          createdAt: {
            gte: new Date("2026-01-01T00:00:00.000Z"),
            lte: new Date("2026-01-31T23:59:59.999Z"),
          },
        },
      ],
    });
  });

  it("keeps free-text search internal and adds no authorization predicate", () => {
    const where = dashboardFilterWhere(filter({ q: "notice" }));
    expect(where).toEqual({
      AND: [
        {
          OR: [
            { number: { contains: "notice", mode: "insensitive" } },
            { subject: { contains: "notice", mode: "insensitive" } },
            { remarks: { contains: "notice", mode: "insensitive" } },
            {
              latestCorrespondence: {
                OR: [
                  { referenceNo: { contains: "notice", mode: "insensitive" } },
                  { subject: { contains: "notice", mode: "insensitive" } },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(dashboardFilterWhere(resetDashboardFilters())).toEqual({});
    expect(
      DASHBOARD_MULTI_FIELDS.map(({ matterField }) => matterField),
    ).toEqual([
      "entityId",
      "projectId",
      "claimTypeId",
      "statusId",
      "raisedById",
    ]);
  });
});
