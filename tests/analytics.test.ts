import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SENTINEL = { id: { in: ["scope-sentinel"] } };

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
  getAgeingBucket,
  getDashboardData,
  getDashboardSummary,
  getFinancialYearBuckets,
} from "@/lib/analytics";

type TestBucket = { label: string; minDays: number; maxDays: number | null };

const buckets: TestBucket[] = [
  { label: "0-7", minDays: 0, maxDays: 7 },
  { label: "8-30", minDays: 8, maxDays: 30 },
  { label: "31-90", minDays: 31, maxDays: 90 },
  { label: "91+", minDays: 91, maxDays: null },
];

describe("getAgeingBucket", () => {
  it("uses inclusive lower and upper bounds", () => {
    expect(getAgeingBucket(0, buckets)?.label).toBe("0-7");
    expect(getAgeingBucket(7, buckets)?.label).toBe("0-7");
    expect(getAgeingBucket(8, buckets)?.label).toBe("8-30");
    expect(getAgeingBucket(30, buckets)?.label).toBe("8-30");
    expect(getAgeingBucket(31, buckets)?.label).toBe("31-90");
    expect(getAgeingBucket(90, buckets)?.label).toBe("31-90");
  });

  it("treats maxDays: null as unbounded", () => {
    expect(getAgeingBucket(91, buckets)?.label).toBe("91+");
    expect(getAgeingBucket(10_000, buckets)?.label).toBe("91+");
  });

  it("returns null before the first bucket and for invalid ages", () => {
    expect(getAgeingBucket(-1, buckets)).toBeNull();
    expect(getAgeingBucket(Number.NaN, buckets)).toBeNull();
    expect(
      getAgeingBucket(5, [{ label: "91+", minDays: 91, maxDays: null }]),
    ).toBeNull();
  });
});

describe("getDashboardData", () => {
  const user = {
    id: "user-1",
    role: { key: "SUPER_ADMIN", permissions: [], name: "Admin", id: "role-1" },
    scopeGrants: [],
  } as never;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));

    mocks.scopeWhere.mockReturnValue(SENTINEL);
    mocks.aggregate.mockResolvedValue({
      _count: { _all: 3 },
      _sum: {
        // 2^53 + 1: loses precision if converted through Number.
        currentClaimedAmount: 9_007_199_254_740_993n,
        approvedAmount: 60n,
        rejectedAmount: 10n,
        settledAmount: 20n,
      },
    });
    mocks.groupBy.mockImplementation(async ({ by }: { by: string[] }) => {
      const key = by[0] as string;
      const grouped: Record<string, unknown[]> = {
        statusId: [
          {
            statusId: "s1",
            _count: { _all: 2 },
            _sum: { currentClaimedAmount: 125n },
          },
          {
            statusId: "s2",
            _count: { _all: 1 },
            _sum: { currentClaimedAmount: 25n },
          },
        ],
        entityId: [
          {
            entityId: "e1",
            _count: { _all: 3 },
            _sum: { currentClaimedAmount: 150n },
          },
        ],
        projectId: [
          {
            projectId: "p1",
            _count: { _all: 3 },
            _sum: { currentClaimedAmount: 150n },
          },
        ],
        claimTypeId: [
          {
            claimTypeId: "c1",
            _count: { _all: 3 },
            _sum: { currentClaimedAmount: 150n },
          },
        ],
        raisedById: [
          {
            raisedById: "party1",
            _count: { _all: 3 },
            _sum: { currentClaimedAmount: 150n },
          },
        ],
        ownerUserId: [
          { ownerUserId: null, _count: { _all: 2 } },
          { ownerUserId: "u1", _count: { _all: 1 } },
        ],
        hoHandlerUserId: [{ hoHandlerUserId: "u2", _count: { _all: 3 } }],
      };
      return grouped[key] ?? [];
    });
    mocks.matterFindMany.mockImplementation(
      async ({ select }: { select: Record<string, boolean> }) => {
        if ("ageingStartDate" in select) {
          return [
            {
              ageingStartDate: new Date("2026-11-20T00:00:00Z"),
              currentClaimedAmount: 100n,
            },
            {
              ageingStartDate: new Date("2026-09-01T00:00:00Z"),
              currentClaimedAmount: 50n,
            },
          ];
        }
        return [
          {
            id: "m1",
            number: "NH48/001",
            subject: "Bridge repair",
            remarks: null,
            createdAt: new Date("2026-11-10T10:00:00Z"),
            closedAt: new Date("2026-11-20T10:00:00Z"),
            currentClaimedAmount: 100n,
            projectId: "p1",
            statusId: "s2",
            approvedAmount: 100n,
            settledAmount: 0n,
            latestCorrespondence: {
              letterDate: new Date("2025-12-20T00:00:00Z"),
            },
          },
          {
            id: "m2",
            number: "NH48/002",
            subject: "",
            remarks: "Drainage clearing",
            createdAt: new Date("2026-04-05T10:00:00Z"),
            closedAt: null,
            currentClaimedAmount: 50n,
            projectId: "p1",
            statusId: "s1",
            approvedAmount: 0n,
            settledAmount: 0n,
            latestCorrespondence: null,
          },
          {
            id: "m3",
            number: "NH48/003",
            subject: "   ",
            remarks: "",
            createdAt: new Date("2025-12-01T10:00:00Z"),
            closedAt: new Date("2025-12-15T10:00:00Z"),
            currentClaimedAmount: 10n,
            projectId: "p1",
            statusId: "s2",
            approvedAmount: 10n,
            settledAmount: 0n,
            latestCorrespondence: null,
          },
        ];
      },
    );
    mocks.ageingBucketFindMany.mockResolvedValue(buckets);
    mocks.statusFindMany.mockResolvedValue([
      { id: "s1", name: "Under review", category: "OPEN", sortOrder: 1 },
      { id: "s2", name: "Settled & closed", category: "CLOSED", sortOrder: 2 },
    ]);
    mocks.entityFindMany.mockResolvedValue([{ id: "e1", name: "NHAI" }]);
    mocks.projectFindMany.mockResolvedValue([
      { id: "p1", code: "NH48", name: "Delhi – Mumbai" },
    ]);
    mocks.claimTypeFindMany.mockResolvedValue([
      { id: "c1", name: "Toll claim" },
    ]);
    mocks.partyFindMany.mockResolvedValue([
      { id: "party1", name: "Contractor A" },
    ]);
    mocks.userFindMany.mockResolvedValue([
      { id: "u1", displayName: "Owner One", username: "owner1" },
      { id: "u2", displayName: "Handler Two", username: "handler2" },
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("routes every matter query through scopeWhere(user, view)", async () => {
    await getDashboardData(user);

    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view");
    const calls = [
      ...mocks.aggregate.mock.calls,
      ...mocks.groupBy.mock.calls,
      ...mocks.matterFindMany.mock.calls,
    ];
    expect(calls.length).toBeGreaterThanOrEqual(10);
    for (const [args] of calls) {
      // Both the plain where clauses and the open-only AND clause carry it.
      expect(JSON.stringify(args.where)).toContain("scope-sentinel");
    }
    expect(mocks.matterFindMany.mock.calls[0][0].where).toEqual({
      AND: [SENTINEL, { status: { category: "OPEN" } }],
    });
  });

  it("keeps money as bigint until serialization", async () => {
    const data = await getDashboardData(user);

    expect(data.financials).toEqual({
      claimed: "9007199254740993",
      approved: "60",
      rejected: "10",
      settled: "20",
      outstanding: "40",
    });
    expect(typeof data.financials.claimed).toBe("string");
    expect(typeof data.ageingBuckets[0]?.amount).toBe("string");
  });

  it("returns a negative outstanding without clamping it", async () => {
    mocks.aggregate.mockResolvedValue({
      _count: { _all: 1 },
      _sum: {
        currentClaimedAmount: 40n,
        approvedAmount: 10n,
        rejectedAmount: 0n,
        settledAmount: 30n,
      },
    });
    mocks.matterFindMany.mockImplementation(
      async ({ select }: { select: Record<string, boolean> }) => {
        if ("ageingStartDate" in select) return [];
        return [
          {
            id: "m4",
            number: "NH48/004",
            subject: "Negative outstanding",
            remarks: null,
            createdAt: new Date("2026-05-10T10:00:00Z"),
            closedAt: null,
            currentClaimedAmount: 40n,
            projectId: "p1",
            statusId: "s1",
            approvedAmount: 10n,
            rejectedAmount: 0n,
            settledAmount: 30n,
            latestCorrespondence: {
              letterDate: new Date("2025-12-15T00:00:00Z"),
            },
          },
        ];
      },
    );

    const data = await getDashboardData(user);

    expect(data.financials.outstanding).toBe("-20");
    expect(data.projectSummary[0]?.balance).toBe("-20");
    expect(data.projectClaims[0]?.balance).toBe("-20");
  });

  it("reports a negative outstanding in the standalone summary", async () => {
    mocks.aggregate.mockResolvedValue({
      _count: { _all: 1 },
      _sum: {
        initialClaimedAmount: 40n,
        currentClaimedAmount: 40n,
        approvedAmount: 10n,
        rejectedAmount: 0n,
        settledAmount: 30n,
      },
    });

    const summary = await getDashboardSummary(user);

    expect(summary.financial.outstandingAmount).toBe("-20");
  });

  it("buckets financial years by the latest letter date with created-date fallback", async () => {
    const buckets = await getFinancialYearBuckets(user);

    expect(buckets).toEqual([
      {
        label: "FY2025-26",
        count: 2,
        amount: "110",
        outstanding: "110",
      },
      {
        label: "FY2026-27",
        count: 1,
        amount: "50",
        outstanding: "0",
      },
    ]);
  });

  it("reconciles status counts, ageing, distributions, workload and trends", async () => {
    const data = await getDashboardData(user);

    expect(data.total).toBe(3);
    expect(data.openCount).toBe(2);
    expect(data.closedCount).toBe(1);
    expect(data.countsByStatus.map((status) => status.name)).toEqual([
      "Under review",
      "Settled & closed",
    ]);
    expect(
      data.ageingBuckets.map(({ label, count }) => ({ label, count })),
    ).toEqual([
      { label: "0-7", count: 1 },
      { label: "8-30", count: 0 },
      { label: "31-90", count: 1 },
      { label: "91+", count: 0 },
    ]);
    expect(data.ageingBuckets[0]?.amount).toBe("100");
    expect(data.distributions.financialYear).toEqual([
      {
        id: "FY2026-27",
        label: "FY2026-27",
        count: 1,
        amount: "50",
      },
      {
        id: "FY2025-26",
        label: "FY2025-26",
        count: 2,
        amount: "110",
      },
    ]);
    expect(data.distributions.entity[0]?.amount).toBe("150");
    expect(data.distributions.claimType[0]?.amount).toBe("150");
    expect(data.distributions.status[0]?.amount).toBe("125");
    expect(data.distributions.project[0]?.label).toBe("NH48 — Delhi – Mumbai");
    expect(data.distributions.project[0]?.amount).toBe("150");
    expect(data.distributions.projectStatus).toEqual([
      {
        id: "p1",
        code: "NH48",
        label: "NH48 — Delhi – Mumbai",
        approved: 2,
        closed: 2,
      },
    ]);
    expect(data.projectSummary).toEqual([
      {
        id: "p1",
        code: "NH48",
        label: "NH48 — Delhi – Mumbai",
        claims: 3,
        claimed: "160",
        approved: "110",
        rejected: "0",
        received: "0",
        balance: "110",
      },
    ]);
    expect(data.projectClaims.map((claim) => claim.description)).toEqual([
      "Bridge repair",
      "Drainage clearing",
      "Claim NH48/003",
    ]);
    expect(data.projectClaims[0]?.project).toBe("NH48 — Delhi – Mumbai");
    expect(data.distributions.party[0]?.label).toBe("Contractor A");
    expect(data.distributions.party[0]?.amount).toBe("150");
    expect(data.workload.owner.map((item) => item.label)).toEqual([
      "Unassigned",
      "Owner One",
    ]);
    expect(data.workload.hoHandler[0]?.label).toBe("Handler Two");
    expect(data.monthlyTrends).toHaveLength(12);
    expect(data.monthlyTrends[0]).toEqual({
      month: "2025-12",
      created: 1,
      closed: 1,
    });
    expect(data.monthlyTrends.at(-1)).toEqual({
      month: "2026-11",
      created: 1,
      closed: 1,
    });
  });

  it("keeps single-series projects and drops projects with neither series", async () => {
    mocks.aggregate.mockResolvedValue({
      _count: { _all: 4 },
      _sum: {
        currentClaimedAmount: 40n,
        approvedAmount: 20n,
        rejectedAmount: 0n,
        settledAmount: 0n,
      },
    });
    mocks.groupBy.mockImplementation(async ({ by }: { by: string[] }) => {
      const key = by[0] as string;
      const grouped: Record<string, unknown[]> = {
        statusId: [
          {
            statusId: "s1",
            _count: { _all: 3 },
            _sum: { currentClaimedAmount: 30n },
          },
          {
            statusId: "s2",
            _count: { _all: 1 },
            _sum: { currentClaimedAmount: 10n },
          },
        ],
        entityId: [
          {
            entityId: "e1",
            _count: { _all: 4 },
            _sum: { currentClaimedAmount: 40n },
          },
        ],
        projectId: ["p1", "p2", "p3", "p4"].map((projectId) => ({
          projectId,
          _count: { _all: 1 },
          _sum: { currentClaimedAmount: 10n },
        })),
        claimTypeId: [
          {
            claimTypeId: "c1",
            _count: { _all: 4 },
            _sum: { currentClaimedAmount: 40n },
          },
        ],
        raisedById: [
          {
            raisedById: "party1",
            _count: { _all: 4 },
            _sum: { currentClaimedAmount: 40n },
          },
        ],
        ownerUserId: [],
        hoHandlerUserId: [],
      };
      return grouped[key] ?? [];
    });
    mocks.matterFindMany.mockImplementation(
      async ({ select }: { select: Record<string, boolean> }) => {
        if ("ageingStartDate" in select) return [];
        return [
          {
            id: "m1",
            number: "P1/001",
            subject: "Claim one",
            remarks: null,
            createdAt: new Date("2026-11-01T10:00:00Z"),
            closedAt: new Date("2026-11-10T10:00:00Z"),
            currentClaimedAmount: 10n,
            projectId: "p1",
            statusId: "s2",
            approvedAmount: 10n,
          },
          {
            id: "m2",
            number: "P2/001",
            subject: "Claim two",
            remarks: null,
            createdAt: new Date("2026-11-02T10:00:00Z"),
            closedAt: null,
            currentClaimedAmount: 10n,
            projectId: "p2",
            statusId: "s1",
            approvedAmount: 10n,
          },
          {
            id: "m3",
            number: "P3/001",
            subject: "Claim three",
            remarks: null,
            createdAt: new Date("2026-11-03T10:00:00Z"),
            closedAt: new Date("2026-11-11T10:00:00Z"),
            currentClaimedAmount: 10n,
            projectId: "p3",
            statusId: "s2",
            approvedAmount: 0n,
          },
          {
            id: "m4",
            number: "P4/001",
            subject: "Claim four",
            remarks: null,
            createdAt: new Date("2026-11-04T10:00:00Z"),
            closedAt: null,
            currentClaimedAmount: 10n,
            projectId: "p4",
            statusId: "s1",
            approvedAmount: 0n,
          },
        ];
      },
    );
    mocks.projectFindMany.mockResolvedValue([
      { id: "p1", code: "P1", name: "One" },
      { id: "p2", code: "P2", name: "Two" },
      { id: "p3", code: "P3", name: "Three" },
      { id: "p4", code: "P4", name: "Four" },
    ]);
    mocks.statusFindMany.mockResolvedValue([
      { id: "s1", name: "Open", category: "OPEN", sortOrder: 1 },
      { id: "s2", name: "Closed", category: "CLOSED", sortOrder: 2 },
    ]);

    const data = await getDashboardData(user);

    expect(data.distributions.projectStatus).toEqual([
      {
        id: "p1",
        code: "P1",
        label: "P1 — One",
        approved: 1,
        closed: 1,
      },
      {
        id: "p2",
        code: "P2",
        label: "P2 — Two",
        approved: 1,
        closed: 0,
      },
      {
        id: "p3",
        code: "P3",
        label: "P3 — Three",
        approved: 0,
        closed: 1,
      },
    ]);
    // P4 has neither an approved amount nor a closed status.
    expect(
      data.distributions.projectStatus.some((item) => item.id === "p4"),
    ).toBe(false);
    // The project summary is financial, so it keeps every project with claims,
    // including the one that has no approved/closed activity to chart.
    expect(
      data.projectSummary.map((item) => ({
        code: item.code,
        claims: item.claims,
        approved: item.approved,
        balance: item.balance,
      })),
    ).toEqual([
      { code: "P1", claims: 1, approved: "10", balance: "10" },
      { code: "P2", claims: 1, approved: "10", balance: "10" },
      { code: "P3", claims: 1, approved: "0", balance: "0" },
      { code: "P4", claims: 1, approved: "0", balance: "0" },
    ]);
  });
});
