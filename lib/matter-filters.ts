import type { Prisma } from "@/generated/prisma/client";
import type { DashboardFilters } from "@/lib/dashboard-filters";
import { financialYearDateRange } from "@/lib/financial-year";

/**
 * One canonical filter contract shared by the dashboard, the claims register
 * and the export route. The cardinally-typed fields are deliberately plural:
 * repeated URL values are normalised and deduped by the parsers, so a filter
 * never silently disappears when it moves between surfaces.
 */
export type MatterFilterState = {
  q: string;
  number: string;
  entityIds: string[];
  projectIds: string[];
  claimTypeIds: string[];
  statusIds: string[];
  raisedBy: string[];
  raisedAgainst: string[];
  letterFrom: string[];
  letterTo: string[];
  financialYear: string;
  statusCategory: "" | "OPEN" | "CLOSED";
  openOnly: boolean;
  approvedOnly: boolean;
  settledOnly: boolean;
  owner: string[];
  hoHandler: string[];
  dateFrom: string;
  dateTo: string;
  dateField: MatterDateField;
  sort: MatterSortKey;
  dir: MatterDirection;
  page: number;
  pageSize: number;
  columns: string[];
};

export type MatterDateField = "createdAt" | "letterDate";
export type MatterDirection = "asc" | "desc";

export type SearchParams = Record<string, string | string[] | undefined>;
type RawQuery = SearchParams | URLSearchParams;

export const REGISTER_COLUMNS = [
  { key: "number", label: "Number" },
  { key: "project", label: "Project" },
  { key: "subject", label: "Description" },
  { key: "type", label: "Type" },
  { key: "claimed", label: "Amount" },
  { key: "remarks", label: "Remarks" },
  { key: "statedAmount", label: "Amount from description" },
  { key: "upload", label: "Upload" },
  { key: "from", label: "From" },
  { key: "to", label: "To" },
  { key: "letter", label: "Document reference" },
  { key: "approved", label: "Approved Amount" },
  { key: "settled", label: "Received Amount" },
  { key: "balance", label: "Balance Claim" },
  { key: "status", label: "Status" },
] as const;

export type RegisterColumnKey = (typeof REGISTER_COLUMNS)[number]["key"];

export const DEFAULT_REGISTER_COLUMNS: readonly RegisterColumnKey[] = [
  "number",
  "project",
  "subject",
  "type",
  "claimed",
  "remarks",
];

export const REGISTER_SORT_KEYS = [
  "number",
  "project",
  "type",
  "subject",
  "letterDate",
  "claimed",
  "approved",
  "status",
] as const;

export type MatterSortKey = (typeof REGISTER_SORT_KEYS)[number];
export type RegisterSortKey = MatterSortKey;
export type RegisterDirection = MatterDirection;

export const REGISTER_PAGE_SIZES = [10, 25, 50, 100] as const;

/** Backwards-compatible name: the register now uses the canonical contract. */
export type RegisterFilters = MatterFilterState;

/** Export column names accepted by the export route. */
export const EXPORT_COLUMN_KEYS = [
  "number",
  "project",
  "type",
  "amountFromDescription",
  "remarks",
  "subject",
  "upload",
  "fromParty",
  "toParty",
  "letterReference",
  "claimedAmount",
  "approvedAmount",
  "status",
  "entityCode",
  "priority",
  "dueDate",
  "letterDate",
  "statusCategory",
  "rawCurrentClaimedAmount",
  "rawApprovedAmount",
  "rawRejectedAmount",
  "rawSettledAmount",
  "rawOutstandingAmount",
  "rejectedAmountCrore",
  "settledAmountCrore",
  "outstandingAmountCrore",
  "createdAt",
  "id",
] as const;

export type ExportColumnKey = (typeof EXPORT_COLUMN_KEYS)[number];

const MAX_TEXT_LENGTH = 200;
const MAX_VALUE_LENGTH = 200;
const MAX_VALUES_PER_FIELD = 20;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const FINANCIAL_YEAR = /^(?:FY)?(\d{4})-(\d{2})$/i;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

const REGISTER_COLUMN_SET = new Set<string>(
  REGISTER_COLUMNS.map((column) => column.key),
);
const EXPORT_COLUMN_SET = new Set<string>(EXPORT_COLUMN_KEYS);

export const EMPTY_MATTER_FILTERS: Readonly<MatterFilterState> = Object.freeze({
  q: "",
  number: "",
  entityIds: [],
  projectIds: [],
  claimTypeIds: [],
  statusIds: [],
  raisedBy: [],
  raisedAgainst: [],
  letterFrom: [],
  letterTo: [],
  financialYear: "",
  statusCategory: "",
  openOnly: false,
  approvedOnly: false,
  settledOnly: false,
  owner: [],
  hoHandler: [],
  dateFrom: "",
  dateTo: "",
  dateField: "createdAt",
  sort: "number",
  dir: "asc",
  page: 1,
  pageSize: 10,
  columns: [...DEFAULT_REGISTER_COLUMNS],
});

/** Fresh, mutable empty state; arrays are copied so callers cannot leak edits. */
export function emptyMatterFilters(): MatterFilterState {
  return {
    ...EMPTY_MATTER_FILTERS,
    entityIds: [],
    projectIds: [],
    claimTypeIds: [],
    statusIds: [],
    raisedBy: [],
    raisedAgainst: [],
    letterFrom: [],
    letterTo: [],
    owner: [],
    hoHandler: [],
    columns: [...DEFAULT_REGISTER_COLUMNS],
  };
}

export const resetMatterFilters = emptyMatterFilters;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/* -------------------------------------------------------------------------- */
/* Parsing helpers                                                            */
/* -------------------------------------------------------------------------- */

function valuesFor(query: RawQuery, key: string): string[] {
  if (
    typeof (query as URLSearchParams).getAll === "function" &&
    typeof (query as URLSearchParams).get === "function"
  ) {
    return (query as URLSearchParams).getAll(key);
  }
  const value = (query as SearchParams)[key];
  if (Array.isArray(value)) return value;
  return value === undefined ? [] : [value];
}

function collect(query: RawQuery, keys: readonly string[]): string[] {
  const values: string[] = [];
  for (const key of keys) values.push(...valuesFor(query, key));
  return values;
}

function firstValue(query: RawQuery, key: string): string {
  return valuesFor(query, key)[0] ?? "";
}

function textValue(value: string): string {
  return value.trim().slice(0, MAX_TEXT_LENGTH);
}

/** Splits comma-separated values, trims, caps and dedupes in input order. */
function tokens(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    for (const part of raw.split(",")) {
      const value = part.trim();
      if (
        !value ||
        value.length > MAX_VALUE_LENGTH ||
        CONTROL_CHARACTERS.test(value) ||
        seen.has(value)
      ) {
        continue;
      }
      seen.add(value);
      result.push(value);
      if (result.length >= MAX_VALUES_PER_FIELD) return result;
    }
  }
  return result;
}

/** Entity, owner and HO handler columns are UUID-only; malformed values are dropped. */
function uuidTokens(values: readonly string[]): string[] {
  return tokens(values).filter(isUuid);
}

function booleanValue(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    normalized === "1" ||
    normalized === "true" ||
    normalized === "yes" ||
    normalized === "on"
  );
}

function statusCategoryValue(value: string): "" | "OPEN" | "CLOSED" {
  const normalized = value.trim().toUpperCase();
  return normalized === "OPEN" || normalized === "CLOSED" ? normalized : "";
}

function dateFieldValue(
  value: string,
  fallback: MatterDateField,
): MatterDateField {
  const normalized = value.trim();
  return normalized === "createdAt" || normalized === "letterDate"
    ? normalized
    : fallback;
}

function isoDate(value: string): string {
  const trimmed = value.trim();
  if (!ISO_DATE.test(trimmed)) return "";
  const date = new Date(`${trimmed}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== trimmed
    ? ""
    : trimmed;
}

function financialYearValue(value: string): string {
  const match = FINANCIAL_YEAR.exec(value.trim());
  if (!match) return "";
  const startYear = Number(match[1]);
  const endSuffix = Number(match[2]);
  if ((startYear + 1) % 100 !== endSuffix) return "";
  return `FY${startYear}-${String(startYear + 1).slice(-2)}`;
}

function sortValue(value: string): MatterSortKey {
  switch (value.trim()) {
    case "currentClaimedAmount":
    case "claimed":
      return "claimed";
    case "approvedAmount":
    case "approved":
      return "approved";
    case "letterDate":
    case "referenceNo":
    case "statedAmount":
    case "latestFrom":
    case "latestTo":
    case "documentCount":
      return "letterDate";
    case "subject":
      return "subject";
    case "status":
      return "status";
    case "type":
      return "type";
    case "project":
      return "project";
    default:
      return "number";
  }
}

function positiveInteger(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function registerPageSize(value: string): number {
  const parsed = positiveInteger(value, 10);
  return (REGISTER_PAGE_SIZES as readonly number[]).includes(parsed)
    ? parsed
    : 10;
}

function normalizeColumns(
  values: readonly string[],
  allowed: ReadonlySet<string>,
  fallback: readonly string[],
): string[] {
  if (values.length === 0) return [...fallback];
  return tokens(values).filter((value) => allowed.has(value));
}

function normaliseDateRange(filters: MatterFilterState): MatterFilterState {
  if (filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) {
    const earlier = filters.dateFrom;
    filters.dateFrom = filters.dateTo;
    filters.dateTo = earlier;
  }
  return filters;
}

/* -------------------------------------------------------------------------- */
/* Parsers                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Register URL parser. Legacy singular keys (`project`, `type`, `status`,
 * `from`, `to`, `cols`) stay supported; every value is normalised into the
 * canonical plural state. `from`/`to` are party filters on this surface.
 */
export function parseRegisterFilters(query: RawQuery): MatterFilterState {
  const filters = emptyMatterFilters();

  filters.q = textValue(firstValue(query, "q"));
  filters.number = textValue(firstValue(query, "number"));
  filters.entityIds = uuidTokens(collect(query, ["entityIds", "entityId"]));
  filters.projectIds = tokens(collect(query, ["projectIds", "project"]));
  filters.claimTypeIds = tokens(
    collect(query, ["claimTypeIds", "claimTypeId", "type"]),
  );
  filters.statusIds = tokens(
    collect(query, ["statusIds", "statusId", "status"]),
  );
  filters.raisedBy = tokens(collect(query, ["raisedBy"]));
  filters.raisedAgainst = tokens(collect(query, ["raisedAgainst"]));
  filters.letterFrom = tokens(collect(query, ["letterFrom", "from"]));
  filters.letterTo = tokens(collect(query, ["letterTo", "to"]));
  filters.financialYear = financialYearValue(
    firstValue(query, "financialYear"),
  );
  filters.statusCategory = statusCategoryValue(
    firstValue(query, "statusCategory"),
  );
  filters.openOnly = filters.statusCategory
    ? false
    : booleanValue(firstValue(query, "openOnly"));
  filters.approvedOnly = booleanValue(firstValue(query, "approvedOnly"));
  filters.settledOnly = booleanValue(firstValue(query, "settledOnly"));
  filters.owner = uuidTokens(collect(query, ["owner", "ownerUserId"]));
  filters.hoHandler = uuidTokens(
    collect(query, ["hoHandler", "ho", "hoHandlerUserId"]),
  );
  filters.dateFrom = isoDate(firstValue(query, "dateFrom"));
  filters.dateTo = isoDate(firstValue(query, "dateTo"));
  filters.dateField = dateFieldValue(
    firstValue(query, "dateField"),
    "createdAt",
  );
  filters.sort = sortValue(firstValue(query, "sort"));
  filters.dir = firstValue(query, "dir") === "desc" ? "desc" : "asc";
  filters.page = positiveInteger(firstValue(query, "page"), 1);
  filters.pageSize = registerPageSize(firstValue(query, "pageSize"));
  filters.columns = normalizeColumns(
    collect(query, ["columns", "cols"]),
    REGISTER_COLUMN_SET,
    DEFAULT_REGISTER_COLUMNS,
  );

  return normaliseDateRange(filters);
}

/**
 * Export URL parser. The old export keys (`entityId`, `projectId`,
 * `claimTypeId`, `statusId`) are preserved, and `from`/`to` keep their old
 * letter-date meaning. New unambiguous keys use plural ids plus
 * `dateFrom`/`dateTo`/`dateField`.
 */
export function parseExportFilters(query: RawQuery): MatterFilterState {
  const filters = emptyMatterFilters();

  filters.q = textValue(firstValue(query, "q"));
  filters.number = textValue(firstValue(query, "number"));
  filters.entityIds = uuidTokens(collect(query, ["entityIds", "entityId"]));
  filters.projectIds = tokens(collect(query, ["projectIds", "projectId"]));
  filters.claimTypeIds = tokens(
    collect(query, ["claimTypeIds", "claimTypeId"]),
  );
  filters.statusIds = tokens(collect(query, ["statusIds", "statusId"]));
  filters.raisedBy = tokens(collect(query, ["raisedBy"]));
  filters.raisedAgainst = tokens(collect(query, ["raisedAgainst"]));
  filters.letterFrom = tokens(collect(query, ["letterFrom"]));
  filters.letterTo = tokens(collect(query, ["letterTo"]));
  filters.financialYear = financialYearValue(
    firstValue(query, "financialYear"),
  );
  filters.statusCategory = statusCategoryValue(
    firstValue(query, "statusCategory"),
  );
  filters.openOnly = filters.statusCategory
    ? false
    : booleanValue(firstValue(query, "openOnly"));
  filters.approvedOnly = booleanValue(firstValue(query, "approvedOnly"));
  filters.settledOnly = booleanValue(firstValue(query, "settledOnly"));
  filters.owner = uuidTokens(collect(query, ["owner", "ownerUserId"]));
  filters.hoHandler = uuidTokens(
    collect(query, ["hoHandler", "ho", "hoHandlerUserId"]),
  );

  const rawDateField = firstValue(query, "dateField").trim();
  const explicitDateField: MatterDateField | "" =
    rawDateField === "createdAt" || rawDateField === "letterDate"
      ? rawDateField
      : "";
  const canonicalFrom = isoDate(firstValue(query, "dateFrom"));
  const canonicalTo = isoDate(firstValue(query, "dateTo"));
  const legacyFrom = isoDate(firstValue(query, "from"));
  const legacyTo = isoDate(firstValue(query, "to"));
  filters.dateFrom = canonicalFrom || legacyFrom;
  filters.dateTo = canonicalTo || legacyTo;
  const usedLegacyDates =
    (!canonicalFrom && Boolean(legacyFrom)) ||
    (!canonicalTo && Boolean(legacyTo));
  filters.dateField =
    explicitDateField || (usedLegacyDates ? "letterDate" : "createdAt");

  filters.sort = sortValue(firstValue(query, "sort"));
  filters.dir = firstValue(query, "dir") === "desc" ? "desc" : "asc";
  filters.page = positiveInteger(firstValue(query, "page"), 1);
  filters.pageSize = positiveInteger(firstValue(query, "pageSize"), 10);
  filters.columns = normalizeColumns(
    collect(query, ["columns", "cols"]),
    EXPORT_COLUMN_SET,
    [],
  );

  return normaliseDateRange(filters);
}

/* -------------------------------------------------------------------------- */
/* Prisma predicate and ordering                                              */
/* -------------------------------------------------------------------------- */

function contains(value: string): { contains: string; mode: "insensitive" } {
  return { contains: value, mode: "insensitive" };
}

function projectCondition(value: string): Prisma.MatterWhereInput {
  return isUuid(value)
    ? { projectId: value }
    : {
        project: {
          OR: [{ code: contains(value) }, { name: contains(value) }],
        },
      };
}

function relationCondition(
  value: string,
  idField: "claimTypeId" | "statusId" | "raisedById" | "raisedAgainstId",
  relation: "claimType" | "status" | "raisedBy" | "raisedAgainst",
): Prisma.MatterWhereInput {
  return isUuid(value)
    ? ({ [idField]: value } as Prisma.MatterWhereInput)
    : ({ [relation]: { name: contains(value) } } as Prisma.MatterWhereInput);
}

function correspondenceCondition(
  value: string,
  idField: "fromPartyId" | "toPartyId",
  relation: "fromParty" | "toParty",
): Prisma.CorrespondenceWhereInput {
  return isUuid(value)
    ? ({ [idField]: value } as Prisma.CorrespondenceWhereInput)
    : ({
        [relation]: { name: contains(value) },
      } as Prisma.CorrespondenceWhereInput);
}

function dateRange(
  from: string,
  to: string,
): { gte?: Date; lte?: Date } | null {
  if (!from && !to) return null;
  return {
    ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
    ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
  };
}

function financialYearCondition(
  financialYear: string,
): Prisma.MatterWhereInput | null {
  if (!financialYear) return null;
  let range: { from: string; to: string };
  try {
    range = financialYearDateRange(financialYear);
  } catch {
    return null;
  }
  const bounds = dateRange(range.from, range.to);
  if (!bounds) return null;
  return {
    OR: [
      { latestCorrespondence: { letterDate: bounds } },
      // Test the scalar FK: Prisma 7's nullable to-one relation filter does not
      // match a null composite FK, so `latestCorrespondence: null` misses
      // matters without a letter.
      { latestCorrespondenceId: null, createdAt: bounds },
    ],
  };
}

export type MatterWhereOptions = {
  /** Dashboard and export surfaces always carry ids, never display names. */
  strictIds?: boolean;
};

/** Pure Prisma predicate: OR within a field, AND across fields. */
export function matterFilterWhere(
  filters: MatterFilterState,
  options: MatterWhereOptions = {},
): Prisma.MatterWhereInput {
  const conditions: Prisma.MatterWhereInput[] = [];

  if (filters.q) {
    const term = contains(filters.q);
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
    conditions.push({ number: contains(filters.number) });
  }
  if (filters.entityIds.length > 0) {
    conditions.push({
      OR: filters.entityIds.map((value) => ({ entityId: value })),
    });
  }
  if (filters.projectIds.length > 0) {
    conditions.push({
      OR: filters.projectIds.map((value) =>
        options.strictIds ? { projectId: value } : projectCondition(value),
      ),
    });
  }
  if (filters.claimTypeIds.length > 0) {
    conditions.push({
      OR: filters.claimTypeIds.map((value) =>
        options.strictIds
          ? { claimTypeId: value }
          : relationCondition(value, "claimTypeId", "claimType"),
      ),
    });
  }
  if (filters.statusIds.length > 0) {
    conditions.push({
      OR: filters.statusIds.map((value) =>
        options.strictIds
          ? { statusId: value }
          : relationCondition(value, "statusId", "status"),
      ),
    });
  }
  if (filters.raisedBy.length > 0) {
    conditions.push({
      OR: filters.raisedBy.map((value) =>
        options.strictIds
          ? { raisedById: value }
          : relationCondition(value, "raisedById", "raisedBy"),
      ),
    });
  }
  if (filters.raisedAgainst.length > 0) {
    conditions.push({
      OR: filters.raisedAgainst.map((value) =>
        options.strictIds
          ? { raisedAgainstId: value }
          : relationCondition(value, "raisedAgainstId", "raisedAgainst"),
      ),
    });
  }

  const letterConditions: Prisma.CorrespondenceWhereInput[] = [];
  if (filters.letterFrom.length > 0) {
    letterConditions.push({
      OR: filters.letterFrom.map((value) =>
        options.strictIds
          ? { fromPartyId: value }
          : correspondenceCondition(value, "fromPartyId", "fromParty"),
      ),
    });
  }
  if (filters.letterTo.length > 0) {
    letterConditions.push({
      OR: filters.letterTo.map((value) =>
        options.strictIds
          ? { toPartyId: value }
          : correspondenceCondition(value, "toPartyId", "toParty"),
      ),
    });
  }
  if (letterConditions.length > 0) {
    conditions.push({ latestCorrespondence: { AND: letterConditions } });
  }

  const category = filters.statusCategory || (filters.openOnly ? "OPEN" : "");
  if (category) {
    conditions.push({
      status: { category: category as "OPEN" | "CLOSED" },
    });
  }
  if (filters.approvedOnly) {
    conditions.push({ approvedAmount: { gt: 0n } });
  }
  if (filters.settledOnly) {
    conditions.push({ settledAmount: { gt: 0n } });
  }
  if (filters.owner.length > 0) {
    conditions.push({
      OR: filters.owner.map((value) => ({ ownerUserId: value })),
    });
  }
  if (filters.hoHandler.length > 0) {
    conditions.push({
      OR: filters.hoHandler.map((value) => ({ hoHandlerUserId: value })),
    });
  }

  const financialYear = financialYearCondition(filters.financialYear);
  if (financialYear) conditions.push(financialYear);

  const range = dateRange(filters.dateFrom, filters.dateTo);
  if (range) {
    if (filters.dateField === "letterDate") {
      conditions.push({
        OR: [
          { latestCorrespondence: { letterDate: range } },
          { latestCorrespondenceId: null, createdAt: range },
        ],
      });
    } else {
      conditions.push({ createdAt: range });
    }
  }

  return conditions.length === 0 ? {} : { AND: conditions };
}

export function matterFilterOrderBy(
  filters: Pick<MatterFilterState, "sort" | "dir">,
): Prisma.MatterOrderByWithRelationInput[] {
  const dir: Prisma.SortOrder = filters.dir === "desc" ? "desc" : "asc";

  switch (filters.sort) {
    case "project":
      return [{ project: { code: dir } }, { number: dir }];
    case "type":
      return [{ claimType: { name: dir } }, { number: dir }];
    case "subject":
      return [{ subject: dir }, { number: dir }];
    case "letterDate":
      return [{ latestCorrespondence: { letterDate: dir } }, { number: dir }];
    case "claimed":
      return [{ currentClaimedAmount: dir }, { number: dir }];
    case "approved":
      return [{ approvedAmount: dir }, { number: dir }];
    case "status":
      return [{ status: { name: dir } }, { number: dir }];
    default:
      return [{ number: dir }];
  }
}

/** Canonical composite predicate: authorization scope first, filters second. */
export function buildRegisterWhere(
  filters: MatterFilterState,
  scope: Prisma.MatterWhereInput,
): Prisma.MatterWhereInput {
  const where = matterFilterWhere(filters);
  const conditions = where.AND ? (where.AND as Prisma.MatterWhereInput[]) : [];
  return { AND: [scope, ...conditions] };
}

/** Backwards-compatible aliases used by the register server module. */
export const registerOrderBy = matterFilterOrderBy;
export const buildMatterWhere = matterFilterWhere;
export const buildMatterOrderBy = matterFilterOrderBy;
export const parseMatterFilters = parseRegisterFilters;

/* -------------------------------------------------------------------------- */
/* URL serializers                                                            */
/* -------------------------------------------------------------------------- */

function appendAll(
  params: URLSearchParams,
  key: string,
  values: readonly string[],
): void {
  for (const value of values) {
    if (value) params.append(key, value);
  }
}

function appendLegacyOrPlural(
  params: URLSearchParams,
  singular: string,
  plural: string,
  values: readonly string[],
): void {
  if (values.length === 0) return;
  if (values.length === 1) {
    params.set(singular, values[0]);
    return;
  }
  appendAll(params, plural, values);
}

/** Register URL: legacy singular keys stay in use for the visible controls. */
export function registerParams(filters: MatterFilterState): URLSearchParams {
  const params = new URLSearchParams();

  if (filters.q) params.set("q", filters.q);
  if (filters.number) params.set("number", filters.number);
  appendAll(params, "entityIds", filters.entityIds);
  appendAll(params, "project", filters.projectIds);
  appendAll(params, "type", filters.claimTypeIds);
  appendAll(params, "status", filters.statusIds);
  appendAll(params, "raisedBy", filters.raisedBy);
  appendAll(params, "raisedAgainst", filters.raisedAgainst);
  appendAll(params, "from", filters.letterFrom);
  appendAll(params, "to", filters.letterTo);
  if (filters.financialYear) params.set("financialYear", filters.financialYear);
  if (filters.statusCategory) {
    params.set("statusCategory", filters.statusCategory);
  } else if (filters.openOnly) {
    params.set("openOnly", "1");
  }
  if (filters.approvedOnly) params.set("approvedOnly", "1");
  if (filters.settledOnly) params.set("settledOnly", "1");
  appendAll(params, "owner", filters.owner);
  appendAll(params, "hoHandler", filters.hoHandler);
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (
    (filters.dateFrom || filters.dateTo) &&
    filters.dateField !== "createdAt"
  ) {
    params.set("dateField", filters.dateField);
  }
  if (filters.sort !== "number") params.set("sort", filters.sort);
  if (filters.dir !== "asc") params.set("dir", filters.dir);
  if (filters.page !== 1) params.set("page", String(filters.page));
  if (filters.pageSize !== 10) params.set("pageSize", String(filters.pageSize));
  if (filters.columns.length !== REGISTER_COLUMNS.length) {
    params.set("cols", filters.columns.join(","));
  }

  return params;
}

export function registerHref(
  basePath: string,
  filters: MatterFilterState,
  patch: Partial<MatterFilterState> = {},
): string {
  const query = registerParams({ ...filters, ...patch }).toString();
  return query ? `${basePath}?${query}` : basePath;
}

/**
 * Export URL. Legacy singular ids and date keys remain for existing callers;
 * canonical plural date keys are added so nothing is ambiguous on the way in.
 */
export function exportParams(filters: MatterFilterState): URLSearchParams {
  const params = new URLSearchParams();

  if (filters.q) params.set("q", filters.q);
  if (filters.number) params.set("number", filters.number);
  appendLegacyOrPlural(params, "entityId", "entityIds", filters.entityIds);
  appendLegacyOrPlural(params, "projectId", "projectIds", filters.projectIds);
  appendLegacyOrPlural(
    params,
    "claimTypeId",
    "claimTypeIds",
    filters.claimTypeIds,
  );
  appendLegacyOrPlural(params, "statusId", "statusIds", filters.statusIds);
  appendAll(params, "raisedBy", filters.raisedBy);
  appendAll(params, "raisedAgainst", filters.raisedAgainst);
  appendAll(params, "letterFrom", filters.letterFrom);
  appendAll(params, "letterTo", filters.letterTo);
  if (filters.financialYear) params.set("financialYear", filters.financialYear);
  if (filters.statusCategory) {
    params.set("statusCategory", filters.statusCategory);
  } else if (filters.openOnly) {
    params.set("openOnly", "1");
  }
  if (filters.approvedOnly) params.set("approvedOnly", "1");
  if (filters.settledOnly) params.set("settledOnly", "1");
  appendAll(params, "owner", filters.owner);
  appendAll(params, "hoHandler", filters.hoHandler);
  if (filters.dateFrom || filters.dateTo) {
    if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
    if (filters.dateTo) params.set("dateTo", filters.dateTo);
    params.set("dateField", filters.dateField);
    if (filters.dateField === "letterDate") {
      // Keep the old export pair working for existing bookmarks/clients.
      if (filters.dateFrom) params.set("from", filters.dateFrom);
      if (filters.dateTo) params.set("to", filters.dateTo);
    }
  }
  if (filters.sort !== "number") params.set("sort", filters.sort);
  if (filters.dir !== "asc") params.set("dir", filters.dir);
  if (filters.columns.length > 0) params.set("cols", filters.columns.join(","));

  return params;
}

export function exportHref(
  filtersOrPath: MatterFilterState | string,
  pathOrFilters: string | MatterFilterState = "/api/export",
  patch: Partial<MatterFilterState> = {},
): string {
  const path =
    typeof filtersOrPath === "string"
      ? filtersOrPath
      : (pathOrFilters as string);
  const filters =
    typeof filtersOrPath === "string"
      ? (pathOrFilters as MatterFilterState)
      : filtersOrPath;
  const query = exportParams({ ...filters, ...patch }).toString();
  return query ? `${path}?${query}` : path;
}

/**
 * The register's Export link must carry every active filter. It maps register
 * party keys to unambiguous export party keys, so `from`/`to` cannot be read
 * as dates by the export route.
 */
export function registerExportParams(
  filters: MatterFilterState,
): URLSearchParams {
  return exportParams(filters);
}

/* -------------------------------------------------------------------------- */
/* Dashboard adapters                                                         */
/* -------------------------------------------------------------------------- */

export function dashboardFiltersToMatterFilters(
  filters: DashboardFilters,
): MatterFilterState {
  return {
    ...emptyMatterFilters(),
    q: filters.q,
    number: filters.number,
    entityIds: [...filters.entity],
    projectIds: [...filters.project],
    claimTypeIds: [...filters.claimType],
    statusIds: [...filters.status],
    // The dashboard's historical "party" filter is the raised-by dimension.
    raisedBy: [...filters.party],
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    dateField: "createdAt",
  };
}

/** The dashboard only understands its own created-date and raised-by contract. */
export function matterFiltersToDashboardParams(
  filters: MatterFilterState,
): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set("df_q", filters.q);
  if (filters.number) params.set("df_number", filters.number);
  appendAll(params, "df_entity", filters.entityIds);
  appendAll(params, "df_project", filters.projectIds);
  appendAll(params, "df_claimType", filters.claimTypeIds);
  appendAll(params, "df_status", filters.statusIds);
  appendAll(params, "df_party", filters.raisedBy);
  if (filters.dateField === "createdAt") {
    if (filters.dateFrom) params.set("df_dateFrom", filters.dateFrom);
    if (filters.dateTo) params.set("df_dateTo", filters.dateTo);
  }
  return params;
}
