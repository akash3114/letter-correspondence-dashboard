import type { Prisma } from "@/generated/prisma/client";

export const CORRESPONDENCE_DIRECTIONS = ["INCOMING", "OUTGOING"] as const;

export type CorrespondenceDirection =
  (typeof CORRESPONDENCE_DIRECTIONS)[number];

export const CORRESPONDENCE_SORT_KEYS = [
  "letterDate",
  "referenceNo",
  "statedAmount",
] as const;

export type CorrespondenceSortKey = (typeof CORRESPONDENCE_SORT_KEYS)[number];

export type CorrespondenceSortDirection = "asc" | "desc";

/** URL keys are namespaced so filters cannot collide with the page tab state. */
export const CORRESPONDENCE_QUERY_KEYS = {
  q: "cf_q",
  direction: "cf_direction",
  fromPartyId: "cf_fromPartyId",
  toPartyId: "cf_toPartyId",
  dateFrom: "cf_dateFrom",
  dateTo: "cf_dateTo",
  sort: "cf_sort",
  dir: "cf_dir",
} as const;

export type CorrespondenceFilters = {
  q: string;
  direction: CorrespondenceDirection | "";
  fromPartyId: string;
  toPartyId: string;
  dateFrom: string;
  dateTo: string;
  sort: CorrespondenceSortKey;
  dir: CorrespondenceSortDirection;
};

export const DEFAULT_CORRESPONDENCE_FILTERS: CorrespondenceFilters = {
  q: "",
  direction: "",
  fromPartyId: "",
  toPartyId: "",
  dateFrom: "",
  dateTo: "",
  sort: "letterDate",
  dir: "asc",
};

export type CorrespondenceOption = { value: string; label: string };

export type CorrespondencePartyOptions = {
  fromParties: CorrespondenceOption[];
  toParties: CorrespondenceOption[];
};

export type CorrespondenceSearchParams = Record<
  string,
  string | string[] | undefined
>;

const TEXT_LIMIT = 200;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Repeated query keys are deduped before use. The first non-empty value wins so
 * a duplicated parameter cannot silently change what the server filters on.
 */
function firstUnique(value: string | string[] | undefined): string {
  const values = Array.isArray(value) ? value : [value];

  for (const item of values) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed) return trimmed;
  }

  return "";
}

function isDirection(value: string): value is CorrespondenceDirection {
  return (CORRESPONDENCE_DIRECTIONS as readonly string[]).includes(value);
}

function isSortKey(value: string): value is CorrespondenceSortKey {
  return (CORRESPONDENCE_SORT_KEYS as readonly string[]).includes(value);
}

/** Accepts only a real calendar date, so values such as 2026-02-30 are dropped. */
function normaliseDate(value: string): string {
  const dateText = value.trim();
  if (!DATE_PATTERN.test(dateText)) return "";

  const date = new Date(`${dateText}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10) === dateText ? dateText : "";
}

function dateBoundary(value: string, endOfDay: boolean): Date | undefined {
  if (!DATE_PATTERN.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return undefined;
  if (date.toISOString().slice(0, 10) !== value) return undefined;
  return endOfDay ? new Date(date.getTime() + 86_400_000 - 1) : date;
}

/** Converts untrusted URL search params into a safe, normalised filter set. */
export function parseCorrespondenceFilters(
  query: CorrespondenceSearchParams,
): CorrespondenceFilters {
  const direction = firstUnique(
    query[CORRESPONDENCE_QUERY_KEYS.direction],
  ).toUpperCase();
  const sort = firstUnique(query[CORRESPONDENCE_QUERY_KEYS.sort]);
  const dir = firstUnique(query[CORRESPONDENCE_QUERY_KEYS.dir]).toLowerCase();

  return {
    q: firstUnique(query[CORRESPONDENCE_QUERY_KEYS.q]).slice(0, TEXT_LIMIT),
    direction: isDirection(direction) ? direction : "",
    fromPartyId: firstUnique(
      query[CORRESPONDENCE_QUERY_KEYS.fromPartyId],
    ).slice(0, TEXT_LIMIT),
    toPartyId: firstUnique(query[CORRESPONDENCE_QUERY_KEYS.toPartyId]).slice(
      0,
      TEXT_LIMIT,
    ),
    dateFrom: normaliseDate(
      firstUnique(query[CORRESPONDENCE_QUERY_KEYS.dateFrom]),
    ),
    dateTo: normaliseDate(firstUnique(query[CORRESPONDENCE_QUERY_KEYS.dateTo])),
    sort: isSortKey(sort) ? sort : "letterDate",
    dir: dir === "desc" ? "desc" : "asc",
  };
}

/** Serializes the applied filters back into the namespaced URL keys. */
export function correspondenceFilterParams(
  filters: CorrespondenceFilters,
): URLSearchParams {
  const params = new URLSearchParams();
  const values: [keyof typeof CORRESPONDENCE_QUERY_KEYS, string][] = [
    ["q", filters.q],
    ["direction", filters.direction],
    ["fromPartyId", filters.fromPartyId],
    ["toPartyId", filters.toPartyId],
    ["dateFrom", filters.dateFrom],
    ["dateTo", filters.dateTo],
  ];

  for (const [key, value] of values) {
    if (value) params.set(CORRESPONDENCE_QUERY_KEYS[key], value);
  }
  if (filters.sort !== "letterDate") {
    params.set(CORRESPONDENCE_QUERY_KEYS.sort, filters.sort);
  }
  if (filters.dir !== "asc") {
    params.set(CORRESPONDENCE_QUERY_KEYS.dir, filters.dir);
  }

  return params;
}

/** Link/redirect target for the Documents tab with the current filter state. */
export function correspondenceHref(
  basePath: string,
  filters: CorrespondenceFilters,
): string {
  const params = correspondenceFilterParams(filters);
  params.set("tab", "correspondence");
  return `${basePath}?${params.toString()}`;
}

/**
 * Prisma filter over one matter's letters. The caller must still constrain the
 * query to the matter and re-apply the user's view scope; this helper performs
 * only the user-supplied filtering.
 */
export function correspondenceWhere(
  filters: CorrespondenceFilters,
): Prisma.CorrespondenceWhereInput {
  const conditions: Prisma.CorrespondenceWhereInput[] = [];
  const q = filters.q.trim();

  if (q) {
    conditions.push({
      OR: [
        { referenceNo: { contains: q, mode: "insensitive" } },
        { subject: { contains: q, mode: "insensitive" } },
        { summary: { contains: q, mode: "insensitive" } },
        { remarks: { contains: q, mode: "insensitive" } },
      ],
    });
  }

  if (filters.direction) {
    conditions.push({ direction: filters.direction });
  }
  if (filters.fromPartyId) {
    conditions.push({ fromPartyId: filters.fromPartyId.trim() });
  }
  if (filters.toPartyId) {
    conditions.push({ toPartyId: filters.toPartyId.trim() });
  }

  const dateFrom = dateBoundary(filters.dateFrom, false);
  const dateTo = dateBoundary(filters.dateTo, true);
  if (dateFrom || dateTo) {
    conditions.push({
      letterDate: {
        ...(dateFrom ? { gte: dateFrom } : {}),
        ...(dateTo ? { lte: dateTo } : {}),
      },
    });
  }

  return { AND: conditions };
}

/** Deterministic order for the correspondence table. */
export function correspondenceOrderBy(
  filters: Pick<CorrespondenceFilters, "sort" | "dir">,
): Prisma.CorrespondenceOrderByWithRelationInput[] {
  const dir: Prisma.SortOrder = filters.dir === "desc" ? "desc" : "asc";

  switch (filters.sort) {
    case "referenceNo":
      return [{ referenceNo: dir }, { letterDate: "desc" }, { id: "asc" }];
    case "statedAmount":
      return [{ statedAmount: dir }, { letterDate: "desc" }, { id: "asc" }];
    default:
      return [{ letterDate: dir }, { id: "asc" }];
  }
}
