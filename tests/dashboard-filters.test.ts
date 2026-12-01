import { describe, expect, it } from "vitest";
import {
  DASHBOARD_MULTI_FIELDS,
  DASHBOARD_QUERY_PREFIX,
  DASHBOARD_QUERY_KEYS,
  EMPTY_DASHBOARD_FILTERS,
  MAX_VALUES_PER_FIELD,
  clearDashboardFilter,
  dashboardFilterParams,
  dashboardFilterWhere,
  dashboardFiltersHref,
  hasActiveDashboardFilters,
  parseDashboardFilters,
  resetDashboardFilters,
  toggleDashboardFilter,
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
      number: "NH48/2026",
      status: ["s1", "s2"],
      dateFrom: "2026-01-01",
    });

    const params = dashboardFilterParams(filters);
    expect(params.getAll(DASHBOARD_QUERY_KEYS.status)).toEqual(["s1", "s2"]);
    expect(params.get(DASHBOARD_QUERY_KEYS.q)).toBe("notice");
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
    const original = filter({ q: "notice", status: ["s1"], owner: ["u1"] });
    const snapshot = structuredClone(original);

    const added = toggleDashboardFilter(original, "status", "s2", true);
    expect(added.status).toEqual(["s1", "s2"]);
    expect(added.q).toBe("notice");
    expect(added.owner).toEqual(["u1"]);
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
});

describe("dashboard Prisma predicate", () => {
  it("ORs values within a field and ANDs across fields with createdAt bounds", () => {
    const where = dashboardFilterWhere(
      filter({
        number: "NH48/2026",
        status: ["s1", "s2"],
        owner: ["u1"],
        dateFrom: "2026-01-01",
        dateTo: "2026-01-31",
      }),
    );

    expect(where).toEqual({
      AND: [
        { number: { contains: "NH48/2026", mode: "insensitive" } },
        { OR: [{ statusId: "s1" }, { statusId: "s2" }] },
        { OR: [{ ownerUserId: "u1" }] },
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
      "ownerUserId",
      "hoHandlerUserId",
    ]);
  });
});
