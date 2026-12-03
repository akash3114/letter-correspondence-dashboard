import { beforeEach, describe, expect, it, vi } from "vitest";

const SCOPE = { id: { in: ["scope-sentinel"] } };
const FILTER_VALUE = "filtered-status";

const mocks = vi.hoisted(() => ({
  scopeWhere: vi.fn(),
  aggregate: vi.fn(),
  groupBy: vi.fn(),
  matterFindMany: vi.fn(),
  ageingBucketFindMany: vi.fn(),
  statusFindMany: vi.fn(),
  entityFindMany: vi.fn(),
  projectFindMany: vi.fn(),
  claimTypeFindMany: vi.fn(),
  partyFindMany: vi.fn(),
  userFindMany: vi.fn(),
}));

vi.mock("@/lib/authz", () => ({
  scopeWhere: mocks.scopeWhere,
  canViewDashboard: (user: { role: { key: string } }) =>
    user.role.key === "SUPER_ADMIN" || user.role.key === "HO_USER",
}));
vi.mock("@/lib/db", () => ({
  db: {
    matter: {
      aggregate: mocks.aggregate,
      groupBy: mocks.groupBy,
      findMany: mocks.matterFindMany,
    },
    ageingBucket: { findMany: mocks.ageingBucketFindMany },
    status: { findMany: mocks.statusFindMany },
    entity: { findMany: mocks.entityFindMany },
    project: { findMany: mocks.projectFindMany },
    claimType: { findMany: mocks.claimTypeFindMany },
    party: { findMany: mocks.partyFindMany },
    user: { findMany: mocks.userFindMany },
  },
}));

import {
  getAgeingDistribution,
  getDashboardData,
  getDashboardSummary,
  getFinancialYearBuckets,
  getGroupedCounts,
  getMonthlyTrends,
} from "@/lib/analytics";
import {
  dashboardFilterWhere,
  resetDashboardFilters,
  type DashboardFilters,
} from "@/lib/dashboard-filters";

const user = {
  id: "user-1",
  role: { id: "role-1", key: "SUPER_ADMIN", name: "Admin", permissions: [] },
  scopeGrants: [],
} as never;
const filters: DashboardFilters = {
  ...resetDashboardFilters(),
  status: [FILTER_VALUE],
  dateFrom: "2026-01-01",
  dateTo: "2026-01-31",
};
const filterClause = dashboardFilterWhere(filters);

const whereOf = (call: unknown[]) => (call[0] as { where?: unknown }).where;

function scopeAndFilter(where: unknown): boolean {
  const text = JSON.stringify(where);
  return (
    text.includes("scope-sentinel") &&
    text.includes(FILTER_VALUE) &&
    text.includes("2026-01-01") &&
    text.includes("2026-01-31")
  );
}

describe("dashboard analytics with active filters", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scopeWhere.mockReturnValue(SCOPE);
    mocks.aggregate.mockResolvedValue({
      _count: { _all: 0 },
      _sum: {
        currentClaimedAmount: 0n,
        approvedAmount: 0n,
        rejectedAmount: 0n,
        settledAmount: 0n,
      },
    });
    mocks.groupBy.mockImplementation(
      async ({ by, where }: { by: string[]; where: unknown }) => [
        {
          [by[0] as string]: where === SCOPE ? "scope-id" : FILTER_VALUE,
          _count: { _all: 1 },
          _sum: { currentClaimedAmount: 0n },
        },
      ],
    );
    mocks.matterFindMany.mockResolvedValue([]);
    mocks.ageingBucketFindMany.mockResolvedValue([
      { label: "0-7", minDays: 0, maxDays: 7 },
    ]);
    mocks.statusFindMany.mockResolvedValue([
      { id: "s1", name: "Open", category: "OPEN", sortOrder: 1 },
    ]);
    mocks.entityFindMany.mockResolvedValue([]);
    mocks.projectFindMany.mockResolvedValue([]);
    mocks.claimTypeFindMany.mockResolvedValue([]);
    mocks.partyFindMany.mockResolvedValue([]);
    mocks.userFindMany.mockResolvedValue([]);
  });

  it("ANDs scope with filters on every KPI, chart, workload and trend query", async () => {
    await getDashboardData(user, filters);

    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view");
    const matterCalls = [
      ...mocks.aggregate.mock.calls,
      ...mocks.groupBy.mock.calls.filter((call) => whereOf(call) !== SCOPE),
      ...mocks.matterFindMany.mock.calls,
    ];
    expect(matterCalls.length).toBeGreaterThanOrEqual(10);
    for (const call of matterCalls) {
      expect(scopeAndFilter(whereOf(call))).toBe(true);
    }
    expect(whereOf(mocks.aggregate.mock.calls[0] as unknown[])).toEqual({
      AND: [SCOPE, filterClause],
    });
    expect(whereOf(mocks.matterFindMany.mock.calls[0] as unknown[])).toEqual({
      AND: [{ AND: [SCOPE, filterClause] }, { status: { category: "OPEN" } }],
    });
  });

  it("keeps the remaining option lists scope-aware and independent of active filters", async () => {
    await getDashboardData(user, filters);

    const byField = new Map<string, unknown[][]>();
    for (const call of mocks.groupBy.mock.calls) {
      const { by } = call[0] as { by: string[] };
      const key = by[0] as string;
      byField.set(key, [...(byField.get(key) ?? []), call as unknown[]]);
    }
    for (const field of [
      "statusId",
      "entityId",
      "projectId",
      "claimTypeId",
      "raisedById",
    ]) {
      const calls = byField.get(field) ?? [];
      expect(calls).toHaveLength(2);
      expect(calls.some((call) => whereOf(call) === SCOPE)).toBe(true);
      expect(calls.some((call) => scopeAndFilter(whereOf(call)))).toBe(true);
    }
    // Workload groups remain; they are analytics data, not filter options.
    for (const field of ["ownerUserId", "hoHandlerUserId"]) {
      const calls = byField.get(field) ?? [];
      expect(calls).toHaveLength(1);
      expect(scopeAndFilter(whereOf(calls[0] as unknown[]))).toBe(true);
    }
    // Reference-data lookups only resolve labels; they never re-apply filters.
    for (const lookup of [
      mocks.statusFindMany,
      mocks.entityFindMany,
      mocks.projectFindMany,
      mocks.claimTypeFindMany,
      mocks.partyFindMany,
      mocks.userFindMany,
    ]) {
      for (const call of lookup.mock.calls) {
        expect(Object.keys((call[0] as { where: object }).where)).toEqual([
          "id",
        ]);
      }
    }
  });

  it("drops removed filter options while retaining workload analytics", async () => {
    const data = await getDashboardData(user, filters);

    expect(data.options).not.toHaveProperty("owner");
    expect(data.options).not.toHaveProperty("hoHandler");
    expect(Object.keys(data.options).sort()).toEqual([
      "claimType",
      "entity",
      "party",
      "project",
      "status",
    ]);
    expect(data.workload).toHaveProperty("owner");
    expect(data.workload).toHaveProperty("hoHandler");
  });

  it("applies scope plus filters in each standalone analytics query", async () => {
    await getDashboardSummary(user, filters);
    await getAgeingDistribution(
      user,
      new Date("2026-11-27T00:00:00Z"),
      filters,
    );
    await getMonthlyTrends(user, new Date("2026-11-27T00:00:00Z"), filters);
    await getFinancialYearBuckets(user, filters);
    await getGroupedCounts(user, "party", filters);
    await getGroupedCounts(user, "owner", filters);

    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view");
    for (const call of [
      ...mocks.aggregate.mock.calls,
      ...mocks.groupBy.mock.calls,
      ...mocks.matterFindMany.mock.calls,
    ]) {
      expect(scopeAndFilter(whereOf(call))).toBe(true);
    }
  });

  it("leaves unfiltered analytics byte-for-byte scoped", async () => {
    await getDashboardData(user);

    for (const call of mocks.groupBy.mock.calls) {
      expect(whereOf(call as unknown[])).toEqual(SCOPE);
    }
    expect(whereOf(mocks.aggregate.mock.calls[0] as unknown[])).toEqual(SCOPE);
  });
});
