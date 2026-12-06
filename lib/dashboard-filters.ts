import type { Prisma } from "@/generated/prisma/client";

/**
 * Dashboard-only filter state. These keys deliberately do NOT match the
 * register's query shape: dashboard filters change analytics only and must
 * never be forwarded to /register.
 */
export type DashboardView = "analytics" | "summary";

export type DashboardFilters = {
  q: string;
  number: string;
  entity: string[];
  project: string[];
  claimType: string[];
  status: string[];
  party: string[];
  dateFrom: string;
  dateTo: string;
  /** Ageing threshold in days for the aged KPI and the ageing line chart. */
  ageDays: number;
  /** Lower analytical surface selected on the dashboard. */
  view: DashboardView;
};

export type DashboardMultiKey = Exclude<
  keyof DashboardFilters,
  "q" | "number" | "dateFrom" | "dateTo" | "ageDays" | "view"
>;

export type RawDashboardQuery = Record<string, string | string[] | undefined>;

/**
 * All dashboard URL keys are prefixed so they can never be mistaken for (or
 * silently forwarded to) register query parameters.
 */
export const DASHBOARD_QUERY_PREFIX = "df_";

export const DASHBOARD_QUERY_KEYS = {
  q: "df_q",
  number: "df_number",
  entity: "df_entity",
  project: "df_project",
  claimType: "df_claimType",
  status: "df_status",
  party: "df_party",
  dateFrom: "df_dateFrom",
  dateTo: "df_dateTo",
  ageDays: "df_ageDays",
  view: "df_view",
} as const satisfies Record<keyof DashboardFilters, string>;

const MAX_TEXT_LENGTH = 200;
const MAX_ID_LENGTH = 128;
export const MAX_VALUES_PER_FIELD = 20;

/**
 * Ageing threshold used by the aged KPI, the ageing bars and the dashboard scope
 * summary. 30 days means "claims aged 30 days or more", which with the seeded
 * buckets includes `31-60`, `61-90` and `over 90` and excludes `16-30`.
 */
export const DEFAULT_AGEING_THRESHOLD_DAYS = 30;
export const MIN_AGEING_THRESHOLD_DAYS = 1;
export const MAX_AGEING_THRESHOLD_DAYS = 3650;

/** Quick date-range presets for the "created between" filter. */
export const DEFAULT_RANGE_DAYS = 30;
export const RANGE_PRESET_DAYS = [7, 30, 90] as const;
export const MIN_RANGE_DAYS = 1;
export const MAX_RANGE_DAYS = 3650;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_ID = /^[A-Za-z0-9_.:-]+$/;

export const EMPTY_DASHBOARD_FILTERS: Readonly<DashboardFilters> =
  Object.freeze({
    q: "",
    number: "",
    entity: [],
    project: [],
    claimType: [],
    status: [],
    party: [],
    dateFrom: "",
    dateTo: "",
    ageDays: DEFAULT_AGEING_THRESHOLD_DAYS,
    view: "analytics",
  });

/** Multi-select URL keys, their visible labels and the matching Matter fields. */
export const DASHBOARD_MULTI_FIELDS: readonly {
  key: DashboardMultiKey;
  label: string;
  matterField: keyof Prisma.MatterWhereInput;
}[] = [
  { key: "entity", label: "Entity", matterField: "entityId" },
  { key: "project", label: "Project", matterField: "projectId" },
  { key: "claimType", label: "Claim type", matterField: "claimTypeId" },
  { key: "status", label: "Status", matterField: "statusId" },
  { key: "party", label: "Party", matterField: "raisedById" },
];

export function resetDashboardFilters(): DashboardFilters {
  return {
    q: "",
    number: "",
    entity: [],
    project: [],
    claimType: [],
    status: [],
    party: [],
    dateFrom: "",
    dateTo: "",
    ageDays: DEFAULT_AGEING_THRESHOLD_DAYS,
    view: "analytics",
  };
}

/** Inclusive UTC bounds for the "last N days" quick range preset. */
export function lastNDaysDateRange(
  days: number,
  now: Date = new Date(),
): { from: string; to: string } {
  const clamped = Math.min(
    MAX_RANGE_DAYS,
    Math.max(MIN_RANGE_DAYS, Math.trunc(days)),
  );
  const end = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const start = new Date(end.getTime() - (clamped - 1) * 86_400_000);
  return {
    from: start.toISOString().slice(0, 10),
    to: end.toISOString().slice(0, 10),
  };
}

/** Clamps an untrusted threshold to the supported day range. */
export function parseAgeingThresholdDays(
  values: readonly string[],
  fallback: number = DEFAULT_AGEING_THRESHOLD_DAYS,
): number {
  const raw = (values[0] ?? "").trim();
  if (!/^\d{1,5}$/.test(raw)) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(
    MAX_AGEING_THRESHOLD_DAYS,
    Math.max(MIN_AGEING_THRESHOLD_DAYS, parsed),
  );
}

/** Clamps an untrusted quick-range day count to the supported range. */
export function parseRangeDays(
  values: readonly string[],
  fallback: number = DEFAULT_RANGE_DAYS,
): number {
  const raw = (values[0] ?? "").trim();
  if (!/^\d{1,5}$/.test(raw)) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(MAX_RANGE_DAYS, Math.max(MIN_RANGE_DAYS, parsed));
}

function valuesFor(
  query: RawDashboardQuery | URLSearchParams,
  key: string,
): string[] {
  if (
    typeof (query as URLSearchParams).getAll === "function" &&
    typeof (query as URLSearchParams).get === "function"
  ) {
    return (query as URLSearchParams).getAll(key);
  }
  const value = (query as RawDashboardQuery)[key];
  if (Array.isArray(value)) return value;
  return value === undefined ? [] : [value];
}

function textValue(values: string[]): string {
  return (values[0] ?? "").trim().slice(0, MAX_TEXT_LENGTH);
}

/** Repeated keys are deduped, normalized and capped conservatively. */
function multiValue(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (
      value.length > MAX_ID_LENGTH ||
      !SAFE_ID.test(value) ||
      seen.has(value)
    ) {
      continue;
    }
    seen.add(value);
    result.push(value);
    if (result.length >= MAX_VALUES_PER_FIELD) break;
  }
  return result;
}

function isoDate(values: string[]): string {
  const value = (values[0] ?? "").trim();
  if (!ISO_DATE.test(value)) return "";
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
    ? ""
    : value;
}

/**
 * Parses untrusted URL data into dashboard-only state. Accepts both the plain
 * object handed to Server Components and the read-only URLSearchParams exposed
 * by `useSearchParams` in Client Components (whose repeated keys need getAll).
 */
export function parseDashboardFilters(
  query: RawDashboardQuery | URLSearchParams,
): DashboardFilters {
  const filters = resetDashboardFilters();
  filters.q = textValue(valuesFor(query, DASHBOARD_QUERY_KEYS.q));
  filters.number = textValue(valuesFor(query, DASHBOARD_QUERY_KEYS.number));
  for (const { key } of DASHBOARD_MULTI_FIELDS) {
    filters[key] = multiValue(valuesFor(query, DASHBOARD_QUERY_KEYS[key]));
  }
  filters.dateFrom = isoDate(valuesFor(query, DASHBOARD_QUERY_KEYS.dateFrom));
  filters.dateTo = isoDate(valuesFor(query, DASHBOARD_QUERY_KEYS.dateTo));
  filters.ageDays = parseAgeingThresholdDays(
    valuesFor(query, DASHBOARD_QUERY_KEYS.ageDays),
  );
  filters.view =
    valuesFor(query, DASHBOARD_QUERY_KEYS.view)[0] === "summary"
      ? "summary"
      : "analytics";
  if (filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) {
    const earlier = filters.dateFrom;
    filters.dateFrom = filters.dateTo;
    filters.dateTo = earlier;
  }
  return filters;
}

export function hasActiveDashboardFilters(filters: DashboardFilters): boolean {
  return countActiveDashboardFilters(filters) > 0;
}

/**
 * Number of active filter values, used for the compact trigger badge. A
 * multi-select contributes one per selected id so "Clear all" and the badge
 * always describe the same state.
 */
export function countActiveDashboardFilters(filters: DashboardFilters): number {
  let count = 0;
  if (filters.q) count += 1;
  if (filters.number) count += 1;
  for (const { key } of DASHBOARD_MULTI_FIELDS) {
    count += filters[key].length;
  }
  if (filters.dateFrom) count += 1;
  if (filters.dateTo) count += 1;
  if (filters.ageDays !== DEFAULT_AGEING_THRESHOLD_DAYS) count += 1;
  return count;
}

/** Deterministic serializer: no unknown keys, no empty values. */
export function dashboardFilterParams(
  filters: DashboardFilters,
): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set(DASHBOARD_QUERY_KEYS.q, filters.q);
  if (filters.number) params.set(DASHBOARD_QUERY_KEYS.number, filters.number);
  for (const { key } of DASHBOARD_MULTI_FIELDS) {
    for (const value of filters[key])
      params.append(DASHBOARD_QUERY_KEYS[key], value);
  }
  if (filters.dateFrom)
    params.set(DASHBOARD_QUERY_KEYS.dateFrom, filters.dateFrom);
  if (filters.dateTo) params.set(DASHBOARD_QUERY_KEYS.dateTo, filters.dateTo);
  if (filters.ageDays !== DEFAULT_AGEING_THRESHOLD_DAYS) {
    params.set(DASHBOARD_QUERY_KEYS.ageDays, String(filters.ageDays));
  }
  if (filters.view === "summary") {
    params.set(DASHBOARD_QUERY_KEYS.view, "summary");
  }
  return params;
}

export function dashboardFiltersHref(
  filters: DashboardFilters,
  pathname = "/dashboard",
): string {
  const query = dashboardFilterParams(filters).toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** Clears one value (or a whole field) without mutating the input. */
export function clearDashboardFilter(
  filters: DashboardFilters,
  key: keyof DashboardFilters,
  value?: string,
): DashboardFilters {
  const next = resetDashboardFilters();
  Object.assign(next, filters);
  if (value === undefined) {
    // The ageing threshold is numeric, so it restores its default rather than
    // an empty string; every other scalar resets to "" and multi-selects to [].
    if (key === "ageDays") {
      next.ageDays = DEFAULT_AGEING_THRESHOLD_DAYS;
      return next;
    }
    if (Array.isArray(filters[key])) {
      next[key] = [] as never;
      return next;
    }
    next[key] = "" as never;
    return next;
  }
  if (Array.isArray(next[key])) {
    next[key] = (filters[key] as string[]).filter(
      (item) => item !== value,
    ) as never;
  }
  return next;
}

/** Checkbox helper: toggles one value within a multi-select field only. */
export function toggleDashboardFilter(
  filters: DashboardFilters,
  key: DashboardMultiKey,
  value: string,
  checked: boolean,
): DashboardFilters {
  const next = resetDashboardFilters();
  Object.assign(next, filters);
  const values = filters[key].filter((item) => item !== value);
  if (!checked) {
    next[key] = values;
    return next;
  }
  if (values.length >= MAX_VALUES_PER_FIELD) values.shift();
  values.push(value);
  next[key] = values;
  return next;
}

function insensitive(value: string): { contains: string; mode: "insensitive" } {
  return { contains: value, mode: "insensitive" };
}

/**
 * Pure Prisma predicate: OR within each field, AND across fields. Text search
 * uses an internal OR; dates bound Matter.createdAt (inclusive, end of day for
 * the upper bound). The ageing threshold is presentational — it never narrows
 * the data set — so it deliberately contributes no predicate. No authorization
 * predicate is created here — callers must AND the result with their scope
 * predicate.
 */
export function dashboardFilterWhere(
  filters: DashboardFilters,
): Prisma.MatterWhereInput {
  const conditions: Prisma.MatterWhereInput[] = [];

  if (filters.q) {
    const term = insensitive(filters.q);
    conditions.push({
      OR: [
        { number: term },
        { subject: term },
        { remarks: term },
        {
          latestCorrespondence: {
            OR: [{ referenceNo: term }, { subject: term }],
          },
        },
      ],
    });
  }
  if (filters.number) {
    conditions.push({ number: insensitive(filters.number) });
  }
  for (const { key, matterField } of DASHBOARD_MULTI_FIELDS) {
    const values = filters[key];
    if (values.length === 0) continue;
    conditions.push({
      OR: values.map((value) => ({ [matterField]: value })),
    } as Prisma.MatterWhereInput);
  }
  if (filters.dateFrom || filters.dateTo) {
    const createdAt: { gte?: Date; lte?: Date } = {};
    if (filters.dateFrom) {
      createdAt.gte = new Date(`${filters.dateFrom}T00:00:00.000Z`);
    }
    if (filters.dateTo) {
      createdAt.lte = new Date(`${filters.dateTo}T23:59:59.999Z`);
    }
    conditions.push({ createdAt });
  }

  return conditions.length === 0 ? {} : { AND: conditions };
}

/**
 * Canonical adapters live with the shared contract; re-exported here so
 * dashboard callers have one obvious import surface.
 */
export {
  dashboardFiltersToMatterFilters,
  matterFiltersToDashboardParams,
} from "@/lib/matter-filters";
