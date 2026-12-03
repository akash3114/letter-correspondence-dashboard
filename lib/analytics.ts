import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import { canViewDashboard, scopeWhere } from "@/lib/authz";
import {
  dashboardFilterWhere,
  EMPTY_DASHBOARD_FILTERS,
  hasActiveDashboardFilters,
  type DashboardFilters,
} from "@/lib/dashboard-filters";
import { nonNegativeBalance } from "@/lib/money";

async function getDb() {
  const { db } = await import("@/lib/db");
  return db;
}

const DAY_MS = 86_400_000;

export type StatusCategoryFilter = "OPEN" | "CLOSED";

export type AgeingBucketInput = {
  minDays: number;
  maxDays: number | null;
};

export type GroupDimension =
  | "entity"
  | "project"
  | "claimType"
  | "status"
  | "party"
  | "owner"
  | "hoHandler";

export type GroupedCount = {
  id: string | null;
  label: string;
  count: number;
  amount: string;
  role?: "raisedBy" | "raisedAgainst";
};

export type AgeingDistributionRow = AgeingBucketInput & {
  id: string;
  label: string;
  count: number;
  amount: string;
};

export type MonthlyTrendRow = {
  month: string;
  label: string;
  created: number;
  closed: number;
};

export type FinancialYearRow = {
  label: string;
  count: number;
  amount: string;
  outstanding: string;
};

export type DashboardSummary = {
  total: number;
  open: number;
  closed: number;
  statuses: {
    id: string;
    name: string;
    category: StatusCategoryFilter;
    count: number;
    amount: string;
  }[];
  financial: {
    initialClaimedAmount: string;
    currentClaimedAmount: string;
    approvedAmount: string;
    rejectedAmount: string;
    settledAmount: string;
    outstandingAmount: string;
  };
};

/**
 * Always starts from the authorization scope. Dashboard filters are ANDed with
 * it (never substituted for it); with no active filters the original scope
 * object is returned so unfiltered behaviour is byte-for-byte unchanged.
 */
function matterWhere(
  user: CurrentUser,
  filters: DashboardFilters,
): Prisma.MatterWhereInput {
  const scope = scopeWhere(user, "view");
  if (!hasActiveDashboardFilters(filters)) return scope;
  return { AND: [scope, dashboardFilterWhere(filters)] };
}

/** First bucket whose inclusive [minDays, maxDays] range contains `days`. */
export function ageingBucketForDays<T extends AgeingBucketInput>(
  days: number,
  buckets: readonly T[],
): T | null {
  if (!Number.isFinite(days)) return null;
  return (
    [...buckets]
      .sort((a, b) => a.minDays - b.minDays)
      .find(
        (bucket) =>
          days >= bucket.minDays &&
          (bucket.maxDays === null || days <= bucket.maxDays),
      ) ?? null
  );
}

/**
 * Shared ageing-threshold rule used by the aged KPI and the ageing bars.
 *
 * A configured bucket counts as "aged" when every claim it can hold is at least
 * `thresholdDays` old. The register derives a claim's age from the bucket
 * minimum (the dashboard never re-reads `ageingStartDate` for a single claim),
 * so the bucket whose range straddles the threshold — `16-30` at the default
 * threshold of 30 — is deliberately excluded: those claims may be anywhere from
 * 16 to 30 days old. `31-60` and older buckets use their minimum, which is
 * always >= the threshold.
 */
export function isAgedAgeingBucket(
  bucket: { minDays: number | null },
  thresholdDays: number,
): boolean {
  if (bucket.minDays === null) return false;
  return bucket.minDays >= thresholdDays;
}

/** Totals for the open claims that fall in buckets at/after the threshold. */
export function agedOpenMatters(
  buckets: readonly AgeingBucketCount[],
  thresholdDays: number,
): { count: number; amount: bigint } {
  let count = 0;
  let amount = 0n;
  for (const bucket of buckets) {
    if (!isAgedAgeingBucket(bucket, thresholdDays)) continue;
    count += bucket.count;
    amount += BigInt(bucket.amount);
  }
  return { count, amount };
}

/** Indian financial year (April–March), e.g. 2027-01-31 -> "FY2026-27". */
export function financialYearForDate(date: Date | string | number): string {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) {
    throw new RangeError(
      "A valid date is required for financial year bucketing.",
    );
  }
  const startYear =
    value.getUTCMonth() >= 3
      ? value.getUTCFullYear()
      : value.getUTCFullYear() - 1;
  return `FY${startYear}-${String(startYear + 1).slice(-2)}`;
}

/** Inclusive UTC date bounds for an "FY2026-27" style label. */
export function financialYearDateRange(label: string): {
  from: string;
  to: string;
} {
  const match = /^FY(\d{4})-(\d{2})$/.exec(label);
  if (!match) throw new RangeError("Invalid financial year label.");
  const startYear = Number(match[1]);
  const endYear = 2000 + Number(match[2]);
  if (endYear !== startYear + 1) {
    throw new RangeError("Invalid financial year label.");
  }
  return {
    from: new Date(Date.UTC(startYear, 3, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(endYear, 2, 31)).toISOString().slice(0, 10),
  };
}

function decimal(value: bigint | null | undefined): string {
  return (value ?? 0n).toString();
}

function utcMidnight(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function utcDaysAgo(days: number, now: Date): Date {
  return new Date(utcMidnight(now).getTime() - days * DAY_MS);
}

function sortGrouped(rows: GroupedCount[]): GroupedCount[] {
  return rows.sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label),
  );
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function lastTwelveMonths(now: Date): { key: string; label: string }[] {
  const formatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (11 - index), 1),
    );
    return { key: monthKey(date), label: formatter.format(date) };
  });
}

export async function getDashboardSummary(
  user: CurrentUser,
  filters: DashboardFilters = EMPTY_DASHBOARD_FILTERS,
): Promise<DashboardSummary> {
  const db = await getDb();
  const where = matterWhere(user, filters);
  const [totals, statuses, byStatus] = await Promise.all([
    db.matter.aggregate({
      where,
      _count: { _all: true },
      _sum: {
        initialClaimedAmount: true,
        currentClaimedAmount: true,
        approvedAmount: true,
        rejectedAmount: true,
        settledAmount: true,
      },
    }),
    db.status.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, category: true },
    }),
    db.matter.groupBy({
      by: ["statusId"],
      where,
      _count: { _all: true },
      _sum: { currentClaimedAmount: true },
    }),
  ]);

  const counts = new Map(
    byStatus.map((row) => [
      row.statusId,
      { count: row._count._all, amount: row._sum.currentClaimedAmount },
    ]),
  );
  const summaryStatuses = statuses.map((status) => {
    const entry = counts.get(status.id);
    return {
      id: status.id,
      name: status.name,
      category:
        status.category === "OPEN" ? ("OPEN" as const) : ("CLOSED" as const),
      count: entry?.count ?? 0,
      amount: decimal(entry?.amount),
    };
  });

  const sums = totals._sum;
  const approved = sums.approvedAmount ?? 0n;
  const settled = sums.settledAmount ?? 0n;

  return {
    total: totals._count._all,
    open: summaryStatuses
      .filter((status) => status.category === "OPEN")
      .reduce((sum, status) => sum + status.count, 0),
    closed: summaryStatuses
      .filter((status) => status.category === "CLOSED")
      .reduce((sum, status) => sum + status.count, 0),
    statuses: summaryStatuses,
    financial: {
      initialClaimedAmount: decimal(sums.initialClaimedAmount),
      currentClaimedAmount: decimal(sums.currentClaimedAmount),
      approvedAmount: decimal(sums.approvedAmount),
      rejectedAmount: decimal(sums.rejectedAmount),
      settledAmount: decimal(sums.settledAmount),
      outstandingAmount: (approved - settled).toString(),
    },
  };
}

export async function getAgeingDistribution(
  user: CurrentUser,
  now: Date = new Date(),
  filters: DashboardFilters = EMPTY_DASHBOARD_FILTERS,
): Promise<AgeingDistributionRow[]> {
  const db = await getDb();
  const where = matterWhere(user, filters);
  const [buckets, statuses] = await Promise.all([
    db.ageingBucket.findMany({
      orderBy: [{ sortOrder: "asc" }, { minDays: "asc" }],
      select: { id: true, label: true, minDays: true, maxDays: true },
    }),
    db.status.findMany({
      where: { category: "OPEN" },
      select: { id: true },
    }),
  ]);

  const openStatusIds = statuses.map((status) => status.id);
  const rows = await Promise.all(
    buckets.map(async (bucket) => {
      if (openStatusIds.length === 0) {
        return { ...bucket, count: 0, amount: "0" };
      }
      const totals = await db.matter.aggregate({
        where: {
          AND: [
            where,
            { statusId: { in: openStatusIds } },
            {
              ageingStartDate: {
                ...(bucket.maxDays === null
                  ? {}
                  : { gte: utcDaysAgo(bucket.maxDays, now) }),
                lte: utcDaysAgo(bucket.minDays, now),
              },
            },
          ],
        },
        _count: { _all: true },
        _sum: { currentClaimedAmount: true },
      });
      return {
        ...bucket,
        count: totals._count._all,
        amount: decimal(totals._sum.currentClaimedAmount),
      };
    }),
  );

  return rows;
}

async function groupScalar(
  user: CurrentUser,
  filters: DashboardFilters,
  field:
    | "entityId"
    | "projectId"
    | "claimTypeId"
    | "statusId"
    | "ownerUserId"
    | "hoHandlerUserId",
): Promise<{ id: string | null; count: number; amount: string }[]> {
  const db = await getDb();
  const where = matterWhere(user, filters);
  const grouped = await db.matter.groupBy({
    by: [field],
    where,
    _count: { _all: true },
    _sum: { currentClaimedAmount: true },
  });
  return grouped.map((row) => ({
    id: row[field],
    count: row._count._all,
    amount: decimal(row._sum.currentClaimedAmount),
  }));
}

async function groupLabels(
  dimension: Exclude<GroupDimension, "party">,
  ids: string[],
): Promise<Map<string, string>> {
  const db = await getDb();
  if (ids.length === 0) return new Map();
  if (dimension === "owner" || dimension === "hoHandler") {
    const users = await db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((item) => [item.id, item.displayName]));
  }
  if (dimension === "status") {
    const statuses = await db.status.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(statuses.map((item) => [item.id, item.name]));
  }
  if (dimension === "entity") {
    const entities = await db.entity.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(entities.map((item) => [item.id, item.name]));
  }
  if (dimension === "project") {
    const projects = await db.project.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(projects.map((item) => [item.id, item.name]));
  }
  const claimTypes = await db.claimType.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return new Map(claimTypes.map((item) => [item.id, item.name]));
}

export async function getGroupedCounts(
  user: CurrentUser,
  dimension: GroupDimension,
  filters: DashboardFilters = EMPTY_DASHBOARD_FILTERS,
): Promise<GroupedCount[]> {
  const db = await getDb();
  const where = matterWhere(user, filters);

  if (dimension === "party") {
    const rows = await db.matter.findMany({
      where,
      select: {
        raisedBy: { select: { id: true, name: true } },
        raisedAgainst: { select: { id: true, name: true } },
        currentClaimedAmount: true,
      },
    });
    const grouped = new Map<string, GroupedCount & { amountBigInt: bigint }>();
    for (const row of rows) {
      for (const role of ["raisedBy", "raisedAgainst"] as const) {
        const party = row[role];
        const key = `${role}:${party.id}`;
        const existing = grouped.get(key);
        if (existing) {
          existing.count += 1;
          existing.amountBigInt += row.currentClaimedAmount ?? 0n;
        } else {
          grouped.set(key, {
            id: party.id,
            label: `${role === "raisedBy" ? "Raised by" : "Raised against"}: ${party.name}`,
            count: 1,
            amount: "0",
            amountBigInt: row.currentClaimedAmount ?? 0n,
            role,
          });
        }
      }
    }
    return sortGrouped(
      [...grouped.values()].map(({ amountBigInt, ...row }) => ({
        ...row,
        amount: amountBigInt.toString(),
      })),
    );
  }

  const field = {
    entity: "entityId",
    project: "projectId",
    claimType: "claimTypeId",
    status: "statusId",
    owner: "ownerUserId",
    hoHandler: "hoHandlerUserId",
  }[dimension] as
    | "entityId"
    | "projectId"
    | "claimTypeId"
    | "statusId"
    | "ownerUserId"
    | "hoHandlerUserId";

  const grouped = await groupScalar(user, filters, field);
  const labels = await groupLabels(
    dimension,
    grouped.flatMap((row) => (row.id ? [row.id] : [])),
  );
  return sortGrouped(
    grouped.map((row) => ({
      ...row,
      label: row.id ? (labels.get(row.id) ?? "Unknown") : "Unassigned",
    })),
  );
}

export async function getMonthlyTrends(
  user: CurrentUser,
  now: Date = new Date(),
  filters: DashboardFilters = EMPTY_DASHBOARD_FILTERS,
): Promise<MonthlyTrendRow[]> {
  const db = await getDb();
  const where = matterWhere(user, filters);
  const months = lastTwelveMonths(now);
  const rows = await db.matter.findMany({
    where,
    select: { createdAt: true, closedAt: true },
  });

  const totals = new Map(
    months.map((month) => [month.key, { created: 0, closed: 0 }]),
  );
  for (const row of rows) {
    const created = totals.get(monthKey(row.createdAt));
    if (created) created.created += 1;
    if (row.closedAt) {
      const closed = totals.get(monthKey(row.closedAt));
      if (closed) closed.closed += 1;
    }
  }

  return months.map((month) => ({
    month: month.key,
    label: month.label,
    ...(totals.get(month.key) ?? { created: 0, closed: 0 }),
  }));
}

export async function getFinancialYearBuckets(
  user: CurrentUser,
  filters: DashboardFilters = EMPTY_DASHBOARD_FILTERS,
): Promise<FinancialYearRow[]> {
  const db = await getDb();
  const where = matterWhere(user, filters);
  const rows = await db.matter.findMany({
    where,
    select: {
      ageingStartDate: true,
      createdAt: true,
      currentClaimedAmount: true,
      approvedAmount: true,
      settledAmount: true,
    },
  });

  const grouped = new Map<
    string,
    { count: number; amount: bigint; outstanding: bigint }
  >();
  for (const row of rows) {
    const label = financialYearForDate(row.ageingStartDate ?? row.createdAt);
    const entry = grouped.get(label) ?? {
      count: 0,
      amount: 0n,
      outstanding: 0n,
    };
    entry.count += 1;
    entry.amount += row.currentClaimedAmount ?? 0n;
    entry.outstanding += (row.approvedAmount ?? 0n) - (row.settledAmount ?? 0n);
    grouped.set(label, entry);
  }

  return [...grouped.entries()]
    .map(([label, entry]) => ({
      label,
      count: entry.count,
      amount: entry.amount.toString(),
      outstanding: entry.outstanding.toString(),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/* Compatibility aliases for callers that used the earlier analytics API. */
export const getAgeingBucket = ageingBucketForDays;
export const financialYearLabel = (date: Date): string =>
  financialYearForDate(date);

type StatusCount = {
  id: string;
  name: string;
  category: "OPEN" | "CLOSED";
  count: number;
};
type Financials = {
  claimed: string;
  approved: string;
  rejected: string;
  settled: string;
  outstanding: string;
};
export type AgeingBucketCount = {
  label: string;
  /** Configured bucket bounds; null for rows outside every configured bucket. */
  minDays: number | null;
  maxDays: number | null;
  count: number;
  amount: string;
};

export type DistributionItem = {
  id: string;
  label: string;
  count: number;
  /** Claimed amount, serialized as a decimal string to keep bigint precision. */
  amount: string;
};
export type OptionItem = { id: string; label: string; count: number };
/**
 * One project's approved-vs-closed claim counts for the project chart.
 *
 * The register has no `APPROVED` status: closure is the configured status
 * taxonomy's `CLOSED` category, while approval is the real `approvedAmount`
 * recorded on the matter. The two sets can overlap (a closed claim may also
 * carry an approved amount), so the UI groups the bars instead of stacking
 * them.
 */
export type ProjectStatusItem = {
  id: string;
  code: string;
  label: string;
  /** Claims with a positive `approvedAmount`, i.e. an approval was recorded. */
  approved: number;
  /** Claims whose configured status category is `CLOSED`. */
  closed: number;
};
/**
 * Filtered financial roll-up for one project. `received` is the settled amount;
 * `balance` is approved less received and is clamped at zero so the summary
 * never presents a negative receivable.
 */
export type ProjectSummaryItem = {
  id: string;
  code: string;
  label: string;
  claims: number;
  claimed: string;
  approved: string;
  rejected: string;
  received: string;
  balance: string;
};

export type ProjectSummaryMatter = {
  projectId: string;
  currentClaimedAmount?: bigint | null;
  approvedAmount?: bigint | null;
  rejectedAmount?: bigint | null;
  settledAmount?: bigint | null;
};

export type ProjectSummaryLabel = {
  id: string;
  code: string;
  name: string;
};

/**
 * One filtered claim in the project-summary detail sheet. Amounts stay as
 * decimal strings so BigInt precision survives serialization; `description`
 * uses the subject → remarks → claim-number fallback.
 */
export type ProjectSummaryClaim = {
  id: string;
  projectId: string;
  projectCode: string;
  project: string;
  number: string;
  description: string;
  claimed: string;
  approved: string;
  rejected: string;
  received: string;
  balance: string;
};

export type ProjectSummaryClaimMatter = {
  id: string;
  number: string;
  subject?: string | null;
  remarks?: string | null;
  projectId: string;
  currentClaimedAmount?: bigint | null;
  approvedAmount?: bigint | null;
  rejectedAmount?: bigint | null;
  settledAmount?: bigint | null;
};

export type WorkloadItem = {
  userId: string | null;
  label: string;
  count: number;
};
type MonthlyTrend = { month: string; created: number; closed: number };
export type DashboardData = {
  total: number;
  openCount: number;
  closedCount: number;
  countsByStatus: StatusCount[];
  financials: Financials;
  projectSummary: ProjectSummaryItem[];
  projectClaims: ProjectSummaryClaim[];
  ageingBuckets: AgeingBucketCount[];
  distributions: {
    entity: DistributionItem[];
    project: DistributionItem[];
    projectStatus: ProjectStatusItem[];
    claimType: DistributionItem[];
    status: DistributionItem[];
    party: DistributionItem[];
    financialYear: DistributionItem[];
  };
  workload: { owner: WorkloadItem[]; hoHandler: WorkloadItem[] };
  monthlyTrends: MonthlyTrend[];
  /**
   * Scope-aware but dashboard-filter-free option lists. Active selections must
   * never collapse the choices available to a user.
   */
  options: {
    entity: OptionItem[];
    project: OptionItem[];
    claimType: OptionItem[];
    status: OptionItem[];
    party: OptionItem[];
  };
};

/** Empty, leak-free dashboard payload for roles without dashboard access. */
export function emptyDashboardData(): DashboardData {
  return {
    total: 0,
    openCount: 0,
    closedCount: 0,
    countsByStatus: [],
    financials: {
      claimed: "0",
      approved: "0",
      rejected: "0",
      settled: "0",
      outstanding: "0",
    },
    projectSummary: [],
    projectClaims: [],
    ageingBuckets: [],
    distributions: {
      entity: [],
      project: [],
      projectStatus: [],
      claimType: [],
      status: [],
      party: [],
      financialYear: [],
    },
    workload: { owner: [], hoHandler: [] },
    monthlyTrends: [],
    options: {
      entity: [],
      project: [],
      claimType: [],
      status: [],
      party: [],
    },
  };
}

function byCountDesc(
  a: { count: number; label: string },
  b: { count: number; label: string },
) {
  return b.count - a.count || a.label.localeCompare(b.label);
}

function projectSummaryLabel(
  project: ProjectSummaryLabel | undefined,
  id: string,
): { code: string; label: string } {
  return {
    code: project?.code ?? id,
    label: project ? `${project.code} — ${project.name}` : id,
  };
}

/**
 * Pure project financial roll-up shared by the dashboard payload and the XLSX
 * export. Rows arrive already filtered and scoped, so this only sums by project.
 */
export function buildProjectSummary(
  matters: readonly ProjectSummaryMatter[],
  projects: readonly ProjectSummaryLabel[],
): ProjectSummaryItem[] {
  const projectInfo = new Map(projects.map((project) => [project.id, project]));
  const totals = new Map<
    string,
    {
      claims: number;
      claimed: bigint;
      approved: bigint;
      rejected: bigint;
      received: bigint;
    }
  >();

  for (const matter of matters) {
    const entry = totals.get(matter.projectId) ?? {
      claims: 0,
      claimed: 0n,
      approved: 0n,
      rejected: 0n,
      received: 0n,
    };
    entry.claims += 1;
    entry.claimed += matter.currentClaimedAmount ?? 0n;
    entry.approved += matter.approvedAmount ?? 0n;
    entry.rejected += matter.rejectedAmount ?? 0n;
    entry.received += matter.settledAmount ?? 0n;
    totals.set(matter.projectId, entry);
  }

  return [...totals.entries()]
    .map(([id, total]) => {
      const { code, label } = projectSummaryLabel(projectInfo.get(id), id);
      return {
        id,
        code,
        label,
        claims: total.claims,
        claimed: total.claimed.toString(),
        approved: total.approved.toString(),
        rejected: total.rejected.toString(),
        received: total.received.toString(),
        balance: nonNegativeBalance(total.approved, total.received).toString(),
      };
    })
    .sort((a, b) => b.claims - a.claims || a.label.localeCompare(b.label));
}

/** Filtered project summary for the focused XLSX export route. */
export async function getProjectSummary(
  user: CurrentUser,
  filters: DashboardFilters = EMPTY_DASHBOARD_FILTERS,
): Promise<ProjectSummaryItem[]> {
  // Defense in depth: callers still gate on `canViewDashboard`, but a future
  // caller that forgets must not receive any scoped aggregate.
  if (!canViewDashboard(user)) return [];

  const db = await getDb();
  const matters = await db.matter.findMany({
    where: matterWhere(user, filters),
    select: {
      projectId: true,
      currentClaimedAmount: true,
      approvedAmount: true,
      rejectedAmount: true,
      settledAmount: true,
    },
  });
  const projectIds = [...new Set(matters.map((matter) => matter.projectId))];
  const projects =
    projectIds.length === 0
      ? []
      : await db.project.findMany({
          where: { id: { in: projectIds } },
          select: { id: true, code: true, name: true },
        });
  return buildProjectSummary(matters, projects);
}

/** Subject → remarks → "Claim {number}" fallback for an individual claim. */
export function claimDescription(
  subject: string | null | undefined,
  remarks: string | null | undefined,
  number: string,
): string {
  const subjectText = subject?.trim();
  if (subjectText) return subjectText;
  const remarksText = remarks?.trim();
  if (remarksText) return remarksText;
  return `Claim ${number}`;
}

/**
 * Pure individual-claim mapping shared by the dashboard payload and the XLSX
 * detail sheet. Matters arrive already filtered and scoped. Rows are grouped by
 * project label, then claim number, so the detail section reads predictably.
 */
export function buildProjectClaims(
  matters: readonly ProjectSummaryClaimMatter[],
  projects: readonly ProjectSummaryLabel[],
): ProjectSummaryClaim[] {
  const projectInfo = new Map(projects.map((project) => [project.id, project]));

  return matters
    .map((matter) => {
      const { code, label } = projectSummaryLabel(
        projectInfo.get(matter.projectId),
        matter.projectId,
      );
      const approved = matter.approvedAmount ?? 0n;
      const received = matter.settledAmount ?? 0n;
      return {
        id: matter.id,
        projectId: matter.projectId,
        projectCode: code,
        project: label,
        number: matter.number,
        description: claimDescription(
          matter.subject,
          matter.remarks,
          matter.number,
        ),
        claimed: (matter.currentClaimedAmount ?? 0n).toString(),
        approved: approved.toString(),
        rejected: (matter.rejectedAmount ?? 0n).toString(),
        received: received.toString(),
        balance: nonNegativeBalance(approved, received).toString(),
      };
    })
    .sort(
      (a, b) =>
        a.project.localeCompare(b.project) ||
        a.number.localeCompare(b.number, undefined, { numeric: true }),
    );
}

/** Filtered individual claim detail for the focused XLSX export route. */
export async function getProjectSummaryClaims(
  user: CurrentUser,
  filters: DashboardFilters = EMPTY_DASHBOARD_FILTERS,
): Promise<ProjectSummaryClaim[]> {
  // Defense in depth: callers still gate on `canViewDashboard`, but a future
  // caller that forgets must not receive any scoped claim rows.
  if (!canViewDashboard(user)) return [];

  const db = await getDb();
  const matters = await db.matter.findMany({
    where: matterWhere(user, filters),
    select: {
      id: true,
      number: true,
      subject: true,
      remarks: true,
      projectId: true,
      currentClaimedAmount: true,
      approvedAmount: true,
      rejectedAmount: true,
      settledAmount: true,
    },
  });
  const projectIds = [...new Set(matters.map((matter) => matter.projectId))];
  const projects =
    projectIds.length === 0
      ? []
      : await db.project.findMany({
          where: { id: { in: projectIds } },
          select: { id: true, code: true, name: true },
        });
  return buildProjectClaims(matters, projects);
}

/** Single-query dashboard aggregation; every matter query carries scopeWhere. */
export async function getDashboardData(
  user: CurrentUser,
  filters: DashboardFilters = EMPTY_DASHBOARD_FILTERS,
): Promise<DashboardData> {
  // Defense in depth: the route gates on `canViewDashboard` before it ever calls
  // this function. A role that cannot view the dashboard receives an empty
  // payload instead of any scoped aggregate, so no analytics can leak through a
  // future caller that forgets the route-level check.
  if (!canViewDashboard(user)) return emptyDashboardData();

  const db = await getDb();
  const where = matterWhere(user, filters);
  // Reference/option queries stay scope-aware but never carry active filters.
  const scope = scopeWhere(user, "view");
  const now = new Date();

  const [
    totals,
    statusGroups,
    openMatters,
    datedMatters,
    entityGroups,
    projectGroups,
    claimTypeGroups,
    partyGroups,
    ownerGroups,
    hoHandlerGroups,
    buckets,
    statusOptions,
    entityOptions,
    projectOptions,
    claimTypeOptions,
    partyOptions,
  ] = await Promise.all([
    db.matter.aggregate({
      where,
      _count: { _all: true },
      _sum: {
        currentClaimedAmount: true,
        approvedAmount: true,
        rejectedAmount: true,
        settledAmount: true,
      },
    }),
    db.matter.groupBy({
      by: ["statusId"],
      where,
      _count: { _all: true },
      _sum: { currentClaimedAmount: true },
    }),
    db.matter.findMany({
      where: { AND: [where, { status: { category: "OPEN" } }] },
      select: { ageingStartDate: true, currentClaimedAmount: true },
    }),
    db.matter.findMany({
      where,
      select: {
        id: true,
        number: true,
        subject: true,
        remarks: true,
        createdAt: true,
        closedAt: true,
        currentClaimedAmount: true,
        projectId: true,
        statusId: true,
        approvedAmount: true,
        rejectedAmount: true,
        settledAmount: true,
      },
    }),
    db.matter.groupBy({
      by: ["entityId"],
      where,
      _count: { _all: true },
      _sum: { currentClaimedAmount: true },
    }),
    db.matter.groupBy({
      by: ["projectId"],
      where,
      _count: { _all: true },
      _sum: { currentClaimedAmount: true },
    }),
    db.matter.groupBy({
      by: ["claimTypeId"],
      where,
      _count: { _all: true },
      _sum: { currentClaimedAmount: true },
    }),
    db.matter.groupBy({
      by: ["raisedById"],
      where,
      _count: { _all: true },
      _sum: { currentClaimedAmount: true },
    }),
    db.matter.groupBy({
      by: ["ownerUserId"],
      where,
      _count: { _all: true },
    }),
    db.matter.groupBy({
      by: ["hoHandlerUserId"],
      where,
      _count: { _all: true },
    }),
    db.ageingBucket.findMany({
      orderBy: [{ sortOrder: "asc" }, { minDays: "asc" }],
      select: { label: true, minDays: true, maxDays: true },
    }),
    // Option lists: scoped, unfiltered, independent of the active selections.
    db.matter.groupBy({
      by: ["statusId"],
      where: scope,
      _count: { _all: true },
    }),
    db.matter.groupBy({
      by: ["entityId"],
      where: scope,
      _count: { _all: true },
    }),
    db.matter.groupBy({
      by: ["projectId"],
      where: scope,
      _count: { _all: true },
    }),
    db.matter.groupBy({
      by: ["claimTypeId"],
      where: scope,
      _count: { _all: true },
    }),
    db.matter.groupBy({
      by: ["raisedById"],
      where: scope,
      _count: { _all: true },
    }),
  ]);

  const uniqueIds = (ids: (string | null)[]): string[] => [
    ...new Set(ids.filter((id): id is string => id !== null)),
  ];
  const statusIds = uniqueIds([
    ...statusGroups.map((group) => group.statusId),
    ...statusOptions.map((group) => group.statusId),
  ]);
  const entityIds = uniqueIds([
    ...entityGroups.map((group) => group.entityId),
    ...entityOptions.map((group) => group.entityId),
  ]);
  const projectIds = uniqueIds([
    ...projectGroups.map((group) => group.projectId),
    ...projectOptions.map((group) => group.projectId),
  ]);
  const claimTypeIds = uniqueIds([
    ...claimTypeGroups.map((group) => group.claimTypeId),
    ...claimTypeOptions.map((group) => group.claimTypeId),
  ]);
  const partyIds = uniqueIds([
    ...partyGroups.map((group) => group.raisedById),
    ...partyOptions.map((group) => group.raisedById),
  ]);
  const userIds = uniqueIds([
    ...ownerGroups.map((group) => group.ownerUserId),
    ...hoHandlerGroups.map((group) => group.hoHandlerUserId),
  ]);

  const [statuses, entities, projects, claimTypes, parties, users] =
    await Promise.all([
      db.status.findMany({
        where: { id: { in: statusIds } },
        select: { id: true, name: true, category: true, sortOrder: true },
      }),
      db.entity.findMany({
        where: { id: { in: entityIds } },
        select: { id: true, name: true },
      }),
      db.project.findMany({
        where: { id: { in: projectIds } },
        select: { id: true, code: true, name: true },
      }),
      db.claimType.findMany({
        where: { id: { in: claimTypeIds } },
        select: { id: true, name: true },
      }),
      db.party.findMany({
        where: { id: { in: partyIds } },
        select: { id: true, name: true },
      }),
      db.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, displayName: true, username: true },
      }),
    ]);

  const statusById = new Map(statuses.map((status) => [status.id, status]));
  const countsByStatus: StatusCount[] = statusGroups
    .map((group) => {
      const status = statusById.get(group.statusId);
      return {
        id: group.statusId,
        name: status?.name ?? group.statusId,
        category:
          status?.category === "CLOSED"
            ? ("CLOSED" as const)
            : ("OPEN" as const),
        count: group._count._all,
      };
    })
    .sort(
      (a, b) =>
        (statusById.get(a.id)?.sortOrder ?? 0) -
          (statusById.get(b.id)?.sortOrder ?? 0) ||
        a.name.localeCompare(b.name),
    );

  const claimed = totals._sum?.currentClaimedAmount ?? 0n;
  const approved = totals._sum?.approvedAmount ?? 0n;
  const rejected = totals._sum?.rejectedAmount ?? 0n;
  const settled = totals._sum?.settledAmount ?? 0n;
  const outstanding = approved - settled;

  const bucketTotals = new Map<string, { count: number; amount: bigint }>();
  for (const bucket of buckets) {
    bucketTotals.set(bucket.label, { count: 0, amount: 0n });
  }
  const unbucketed = { count: 0, amount: 0n };
  for (const matter of openMatters) {
    const days = Math.floor(
      (now.getTime() - matter.ageingStartDate.getTime()) / DAY_MS,
    );
    const bucket = ageingBucketForDays(days, buckets);
    const target = bucket
      ? (bucketTotals.get(bucket.label) ?? unbucketed)
      : unbucketed;
    target.count += 1;
    target.amount += matter.currentClaimedAmount;
  }
  const ageingBuckets: AgeingBucketCount[] = buckets.map((bucket) => {
    const total = bucketTotals.get(bucket.label) ?? { count: 0, amount: 0n };
    return {
      label: bucket.label,
      minDays: bucket.minDays,
      maxDays: bucket.maxDays,
      count: total.count,
      amount: total.amount.toString(),
    };
  });
  if (unbucketed.count > 0) {
    ageingBuckets.push({
      label: "Unbucketed",
      // Outside every configured bucket, so it is never an "aged" bucket.
      minDays: null,
      maxDays: null,
      count: unbucketed.count,
      amount: unbucketed.amount.toString(),
    });
  }

  const entityName = new Map(
    entities.map((entity) => [entity.id, entity.name]),
  );
  const projectInfo = new Map(projects.map((project) => [project.id, project]));
  const projectSummary = buildProjectSummary(datedMatters, projects);
  const projectClaims = buildProjectClaims(datedMatters, projects);
  const claimTypeName = new Map(
    claimTypes.map((claimType) => [claimType.id, claimType.name]),
  );
  const partyName = new Map(parties.map((party) => [party.id, party.name]));
  const userName = new Map(
    users.map((item) => [item.id, item.displayName || item.username]),
  );

  const statusAmounts = new Map(
    statusGroups.map((group) => [
      group.statusId,
      decimal(group._sum?.currentClaimedAmount),
    ]),
  );

  // Project-wise approved/closed split for the project chart. Approval is the
  // real `approvedAmount` field (the register has no APPROVED status); closure
  // is the configured status category `CLOSED`. Both can be true for one claim.
  const approvedByProject = new Map<string, number>();
  const closedByProject = new Map<string, number>();
  for (const matter of datedMatters) {
    if (matter.approvedAmount > 0n) {
      approvedByProject.set(
        matter.projectId,
        (approvedByProject.get(matter.projectId) ?? 0) + 1,
      );
    }
    if (statusById.get(matter.statusId)?.category === "CLOSED") {
      closedByProject.set(
        matter.projectId,
        (closedByProject.get(matter.projectId) ?? 0) + 1,
      );
    }
  }

  const distributions: DashboardData["distributions"] = {
    entity: entityGroups
      .map((group) => ({
        id: group.entityId,
        label: entityName.get(group.entityId) ?? group.entityId,
        count: group._count._all,
        amount: decimal(group._sum?.currentClaimedAmount),
      }))
      .sort(byCountDesc),
    project: projectGroups
      .map((group) => {
        const project = projectInfo.get(group.projectId);
        return {
          id: group.projectId,
          label: project
            ? `${project.code} — ${project.name}`
            : group.projectId,
          count: group._count._all,
          amount: decimal(group._sum?.currentClaimedAmount),
        };
      })
      .sort(byCountDesc),
    projectStatus: projectGroups
      .map((group) => {
        const project = projectInfo.get(group.projectId);
        return {
          id: group.projectId,
          code: project?.code ?? group.projectId,
          label: project
            ? `${project.code} — ${project.name}`
            : group.projectId,
          approved: approvedByProject.get(group.projectId) ?? 0,
          closed: closedByProject.get(group.projectId) ?? 0,
        };
      })
      // A project with neither an approval nor a closure has nothing to draw.
      .filter((item) => item.approved > 0 || item.closed > 0)
      .sort(
        (a, b) =>
          b.approved + b.closed - (a.approved + a.closed) ||
          a.label.localeCompare(b.label),
      ),
    claimType: claimTypeGroups
      .map((group) => ({
        id: group.claimTypeId,
        label: claimTypeName.get(group.claimTypeId) ?? group.claimTypeId,
        count: group._count._all,
        amount: decimal(group._sum?.currentClaimedAmount),
      }))
      .sort(byCountDesc),
    status: countsByStatus.map((status) => ({
      id: status.id,
      label: status.name,
      count: status.count,
      amount: statusAmounts.get(status.id) ?? "0",
    })),
    party: partyGroups
      .map((group) => ({
        id: group.raisedById,
        label: partyName.get(group.raisedById) ?? group.raisedById,
        count: group._count._all,
        amount: decimal(group._sum?.currentClaimedAmount),
      }))
      .sort(byCountDesc),
    financialYear: [],
  };

  const fyCounts = new Map<string, { count: number; amount: bigint }>();
  const createdByMonth = new Map<string, number>();
  const closedByMonth = new Map<string, number>();
  for (const matter of datedMatters) {
    const fy = financialYearForDate(matter.createdAt);
    const fyTotal = fyCounts.get(fy) ?? { count: 0, amount: 0n };
    fyTotal.count += 1;
    fyTotal.amount += matter.currentClaimedAmount ?? 0n;
    fyCounts.set(fy, fyTotal);
    const created = monthKey(matter.createdAt);
    createdByMonth.set(created, (createdByMonth.get(created) ?? 0) + 1);
    if (matter.closedAt) {
      const closed = monthKey(matter.closedAt);
      closedByMonth.set(closed, (closedByMonth.get(closed) ?? 0) + 1);
    }
  }
  distributions.financialYear = [...fyCounts]
    .map(([label, total]) => ({
      id: label,
      label,
      count: total.count,
      amount: total.amount.toString(),
    }))
    .sort((a, b) => b.label.localeCompare(a.label));

  const monthlyTrends: MonthlyTrend[] = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const month = monthKey(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1)),
    );
    monthlyTrends.push({
      month,
      created: createdByMonth.get(month) ?? 0,
      closed: closedByMonth.get(month) ?? 0,
    });
  }

  const workloadItem = (
    userId: string | null,
    count: number,
  ): WorkloadItem => ({
    userId,
    label: userId ? (userName.get(userId) ?? userId) : "Unassigned",
    count,
  });
  const workload: DashboardData["workload"] = {
    owner: ownerGroups
      .map((group) => workloadItem(group.ownerUserId, group._count._all))
      .sort(byCountDesc),
    hoHandler: hoHandlerGroups
      .map((group) => workloadItem(group.hoHandlerUserId, group._count._all))
      .sort(byCountDesc),
  };

  const options: DashboardData["options"] = {
    entity: entityOptions
      .filter((group) => group.entityId !== null)
      .map((group) => ({
        id: group.entityId as string,
        label: entityName.get(group.entityId as string) ?? group.entityId,
        count: group._count._all,
      }))
      .sort(byCountDesc),
    project: projectOptions
      .filter((group) => group.projectId !== null)
      .map((group) => {
        const project = projectInfo.get(group.projectId as string);
        return {
          id: group.projectId as string,
          label: project
            ? `${project.code} — ${project.name}`
            : (group.projectId as string),
          count: group._count._all,
        };
      })
      .sort(byCountDesc),
    claimType: claimTypeOptions
      .filter((group) => group.claimTypeId !== null)
      .map((group) => ({
        id: group.claimTypeId as string,
        label:
          claimTypeName.get(group.claimTypeId as string) ?? group.claimTypeId,
        count: group._count._all,
      }))
      .sort(byCountDesc),
    status: statusOptions
      .filter((group) => group.statusId !== null)
      .map((group) => ({
        id: group.statusId as string,
        label: statusById.get(group.statusId as string)?.name ?? group.statusId,
        count: group._count._all,
      }))
      .sort(byCountDesc),
    party: partyOptions
      .filter((group) => group.raisedById !== null)
      .map((group) => ({
        id: group.raisedById as string,
        label: partyName.get(group.raisedById as string) ?? group.raisedById,
        count: group._count._all,
      }))
      .sort(byCountDesc),
  };

  return {
    total: totals._count._all,
    openCount: countsByStatus
      .filter((status) => status.category === "OPEN")
      .reduce((sum, status) => sum + status.count, 0),
    closedCount: countsByStatus
      .filter((status) => status.category === "CLOSED")
      .reduce((sum, status) => sum + status.count, 0),
    countsByStatus,
    financials: {
      claimed: claimed.toString(),
      approved: approved.toString(),
      rejected: rejected.toString(),
      settled: settled.toString(),
      outstanding: outstanding.toString(),
    },
    projectSummary,
    projectClaims,
    ageingBuckets,
    distributions,
    workload,
    monthlyTrends,
    options,
  };
}
