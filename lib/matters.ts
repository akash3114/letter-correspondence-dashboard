import "server-only";

import type { Action, Prisma } from "@/generated/prisma/client";
import {
  canAny,
  claimTypeScopeWhere,
  projectScopeWhere,
  scopeWhere,
} from "@/lib/authz";
import type { CurrentUser } from "@/lib/auth";
import { DASHBOARD_QUERY_PREFIX } from "@/lib/dashboard-filters";

export type Option = { value: string; label: string };

export type MatterFormOptions = {
  projects: Option[];
  claimTypes: Option[];
  parties: Option[];
  letterTypes: Option[];
};

/** Access-scoped choices for the register filter form; values match server filters. */
export type RegisterFilterOptions = {
  projects: Option[];
  claimTypes: Option[];
  statuses: Option[];
  fromParties: Option[];
  toParties: Option[];
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/* -------------------------------------------------------------------------- */
/* Register filters — pure helpers shared by the register pages and tests.    */
/* -------------------------------------------------------------------------- */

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

export type RegisterSortKey = (typeof REGISTER_SORT_KEYS)[number];

export const REGISTER_PAGE_SIZES = [10, 25, 50, 100] as const;

export type RegisterDirection = "asc" | "desc";

export type RegisterFilters = {
  number: string;
  project: string;
  type: string;
  status: string;
  from: string;
  to: string;
  q: string;
  sort: RegisterSortKey;
  dir: RegisterDirection;
  page: number;
  pageSize: number;
  columns: RegisterColumnKey[];
};

export type SearchParams = Record<string, string | string[] | undefined>;

/**
 * Legacy /claims and /correspondence -> /register: preserve the incoming query
 * (including repeated keys) but strip dashboard-only `df_*` state so filters
 * never leak from the dashboard into the canonical register.
 */
export function registerRedirectHref(query: SearchParams): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key.startsWith(DASHBOARD_QUERY_PREFIX)) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item) params.append(key, item);
    }
  }
  const search = params.toString();
  return search ? `/register?${search}` : "/register";
}

function firstValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function textValue(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

function positiveInt(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Converts untrusted URL search params into a safe, normalised filter object. */
export function parseRegisterFilters(query: SearchParams): RegisterFilters {
  const sort = firstValue(query.sort);
  const dir = firstValue(query.dir);
  const pageSize = positiveInt(firstValue(query.pageSize), 10);
  const columnParam = query.columns !== undefined ? query.columns : query.cols;
  const rawColumns =
    columnParam === undefined ? undefined : firstValue(columnParam);

  return {
    number: textValue(firstValue(query.number), 200),
    project: textValue(firstValue(query.project), 200),
    type: textValue(firstValue(query.type), 200),
    status: textValue(firstValue(query.status), 200),
    from: textValue(firstValue(query.from), 200),
    to: textValue(firstValue(query.to), 200),
    q: textValue(firstValue(query.q), 200),
    sort: (REGISTER_SORT_KEYS as readonly string[]).includes(sort)
      ? (sort as RegisterSortKey)
      : "number",
    dir: dir === "desc" ? "desc" : "asc",
    page: positiveInt(firstValue(query.page), 1),
    pageSize: (REGISTER_PAGE_SIZES as readonly number[]).includes(pageSize)
      ? pageSize
      : 10,
    columns:
      rawColumns === undefined
        ? [...DEFAULT_REGISTER_COLUMNS]
        : rawColumns
            .split(",")
            .filter((key): key is RegisterColumnKey =>
              (REGISTER_COLUMNS as readonly { key: string }[]).some(
                (column) => column.key === key,
              ),
            ),
  };
}

export function registerPagination(
  filters: Pick<RegisterFilters, "page" | "pageSize">,
): { page: number; pageSize: number; skip: number; take: number } {
  const pageSize = (REGISTER_PAGE_SIZES as readonly number[]).includes(
    filters.pageSize,
  )
    ? filters.pageSize
    : 10;
  const page =
    Number.isInteger(filters.page) && filters.page > 0 ? filters.page : 1;

  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

export function registerTotalPages(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)));
}

function insensitive(value: string): { contains: string; mode: "insensitive" } {
  return { contains: value, mode: "insensitive" };
}

/** Combines the caller's scope with the register filters. No query bypasses `scope`. */
export function buildRegisterWhere(
  filters: RegisterFilters,
  scope: Prisma.MatterWhereInput,
): Prisma.MatterWhereInput {
  const conditions: Prisma.MatterWhereInput[] = [scope];

  if (filters.number) {
    conditions.push({ number: insensitive(filters.number) });
  }
  if (filters.project) {
    conditions.push(
      isUuid(filters.project)
        ? { projectId: filters.project }
        : {
            OR: [
              { project: { code: insensitive(filters.project) } },
              { project: { name: insensitive(filters.project) } },
            ],
          },
    );
  }
  if (filters.type) {
    conditions.push(
      isUuid(filters.type)
        ? { claimTypeId: filters.type }
        : { claimType: { name: insensitive(filters.type) } },
    );
  }
  if (filters.status) {
    conditions.push(
      isUuid(filters.status)
        ? { statusId: filters.status }
        : { status: { name: insensitive(filters.status) } },
    );
  }

  // Dropdown filters submit ids; legacy links and bookmarks may still submit
  // names/codes, so both forms remain supported without weakening the scope.
  const letterFilters: Prisma.CorrespondenceWhereInput[] = [];
  if (filters.from) {
    letterFilters.push(
      isUuid(filters.from)
        ? { fromPartyId: filters.from }
        : { fromParty: { name: insensitive(filters.from) } },
    );
  }
  if (filters.to) {
    letterFilters.push(
      isUuid(filters.to)
        ? { toPartyId: filters.to }
        : { toParty: { name: insensitive(filters.to) } },
    );
  }
  if (letterFilters.length > 0) {
    conditions.push({ latestCorrespondence: { AND: letterFilters } });
  }

  if (filters.q) {
    conditions.push({
      OR: [
        { number: insensitive(filters.q) },
        { subject: insensitive(filters.q) },
        { remarks: insensitive(filters.q) },
        {
          latestCorrespondence: {
            OR: [
              { referenceNo: insensitive(filters.q) },
              { subject: insensitive(filters.q) },
            ],
          },
        },
      ],
    });
  }

  return { AND: conditions };
}

export function registerOrderBy(
  filters: Pick<RegisterFilters, "sort" | "dir">,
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

/** URL query for the current view; used by links, the export link and the filter form. */
export function registerParams(filters: RegisterFilters): URLSearchParams {
  const params = new URLSearchParams();
  const textKeys = [
    "number",
    "project",
    "type",
    "status",
    "from",
    "to",
    "q",
  ] as const;

  for (const key of textKeys) {
    if (filters[key]) params.set(key, filters[key]);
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
  filters: RegisterFilters,
  patch: Partial<RegisterFilters> = {},
): string {
  const query = registerParams({ ...filters, ...patch }).toString();
  return query ? `${basePath}?${query}` : basePath;
}

/** URL query shared with the export route; the register no longer exposes a date range. */
export function registerExportParams(
  filters: RegisterFilters,
): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.sort !== "number") params.set("sort", filters.sort);
  if (filters.dir !== "asc") params.set("dir", filters.dir);
  if (filters.columns.length !== REGISTER_COLUMNS.length) {
    params.set("cols", filters.columns.join(","));
  }
  return params;
}

/** Query shape shared by the register page and the export route. */
export type RegisterQuery = {
  q?: string;
  entityId?: string;
  projectId?: string;
  claimTypeId?: string;
  statusId?: string;
  from?: string;
  to?: string;
  sort?: string;
  dir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
  columns?: string[];
};

/**
 * Flat, serializable register row. Money stays a decimal rupee string — never a
 * number. Both the canonical and export-route aliases are exposed.
 */
export type RegisterRow = {
  id: string;
  number: string;
  project: string;
  type: string;
  statedAmount: string | null;
  remarks: string | null;
  subject: string;
  documentCount: number;
  latestFrom: string | null;
  latestTo: string | null;
  referenceNo: string | null;
  letterDate: string | null;
  currentClaimedAmount: string;
  approvedAmount: string;
  rejectedAmount: string;
  settledAmount: string;
  status: string;
  statusCategory: string;
  entityCode: string;
  priority: string | null;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  // Export aliases.
  from: string | null;
  to: string | null;
  letterReference: string | null;
  claimedAmount: string;
};

export type RegisterResult = {
  rows: RegisterRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  filters: RegisterFilters;
};

function clampQueryInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function queryDate(
  value: string | undefined,
  endOfDay = false,
): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return undefined;
  return endOfDay ? new Date(date.getTime() + 86_400_000 - 1) : date;
}

/**
 * Scoped, paginated, filterable register query shared by the canonical
 * `/register` route and `/api/export`. Every query includes
 * `scopeWhere(user, action)`, which defaults to `"view"` for the register and
 * is `"export"` for the export route.
 */
function isLegacyRegisterFilters(
  value: RegisterQuery | RegisterFilters,
): value is RegisterFilters {
  const candidate = value as RegisterFilters;
  return (
    typeof candidate.number === "string" ||
    typeof candidate.status === "string" ||
    typeof candidate.project === "string"
  );
}

function querySortKey(sort: string | undefined): RegisterSortKey {
  switch (sort) {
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

export async function listRegisterMatters(
  user: CurrentUser,
  query: RegisterQuery | RegisterFilters,
  action: Action = "view",
): Promise<RegisterResult> {
  const { db } = await import("@/lib/db");
  const legacy = isLegacyRegisterFilters(query);
  const filters: RegisterFilters = legacy
    ? query
    : {
        number: "",
        project: "",
        type: "",
        status: "",
        from: "",
        to: "",
        q: query.q ?? "",
        sort: querySortKey(query.sort),
        dir: query.dir === "desc" ? "desc" : "asc",
        page: query.page ?? 1,
        pageSize: query.pageSize ?? 10,
        columns: (query.columns ?? [...DEFAULT_REGISTER_COLUMNS]).filter(
          (key): key is RegisterColumnKey =>
            (REGISTER_COLUMNS as readonly { key: string }[]).some(
              (column) => column.key === key,
            ),
        ),
      };

  const pagination = legacy
    ? registerPagination(filters)
    : {
        page: clampQueryInt(filters.page, 1, 1, 1_000_000),
        pageSize: clampQueryInt(filters.pageSize, 25, 1, 1000),
        skip:
          (clampQueryInt(filters.page, 1, 1, 1_000_000) - 1) *
          clampQueryInt(filters.pageSize, 25, 1, 1000),
        take: clampQueryInt(filters.pageSize, 25, 1, 1000),
      };
  const { page, pageSize } = pagination;
  const conditions: Prisma.MatterWhereInput[] = [scopeWhere(user, action)];

  if (legacy) {
    // Text filters (number/project/type/status/parties/dates) keep their
    // existing contains semantics for the register UI.
    conditions.push(buildRegisterWhere(filters, {}));
  } else {
    const source = query as RegisterQuery;
    const search = source.q?.trim();
    if (search) {
      conditions.push({
        OR: [
          { number: { contains: search, mode: "insensitive" } },
          { subject: { contains: search, mode: "insensitive" } },
          {
            latestCorrespondence: {
              referenceNo: { contains: search, mode: "insensitive" },
            },
          },
        ],
      });
    }
    if (source.entityId) conditions.push({ entityId: source.entityId });
    if (source.projectId) conditions.push({ projectId: source.projectId });
    if (source.claimTypeId)
      conditions.push({ claimTypeId: source.claimTypeId });
    if (source.statusId) conditions.push({ statusId: source.statusId });

    const from = queryDate(source.from);
    const to = queryDate(source.to, true);
    if (from || to) {
      const range = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
      // A matter without a letter is dated by creation; otherwise by letter date.
      conditions.push({
        OR: [
          { latestCorrespondence: { letterDate: range } },
          { latestCorrespondence: null, createdAt: range },
        ],
      });
    }
  }

  const where: Prisma.MatterWhereInput = { AND: conditions };
  const [matters, total] = await Promise.all([
    db.matter.findMany({
      where,
      orderBy: registerOrderBy(filters),
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        number: true,
        subject: true,
        description: true,
        remarks: true,
        priority: true,
        dueDate: true,
        initialClaimedAmount: true,
        currentClaimedAmount: true,
        approvedAmount: true,
        rejectedAmount: true,
        settledAmount: true,
        version: true,
        createdAt: true,
        updatedAt: true,
        entity: { select: { id: true, code: true, name: true } },
        project: { select: { id: true, code: true, name: true } },
        claimType: { select: { id: true, name: true } },
        status: { select: { name: true, category: true } },
        latestCorrespondence: {
          select: {
            referenceNo: true,
            subject: true,
            letterDate: true,
            statedAmount: true,
            fromParty: { select: { name: true } },
            toParty: { select: { name: true } },
            _count: { select: { documents: true } },
          },
        },
      },
    }),
    db.matter.count({ where }),
  ]);

  const rows = matters.map<RegisterRow>((matter) => ({
    id: matter.id,
    number: matter.number,
    project: matter.project.code,
    type: matter.claimType.name,
    statedAmount: matter.latestCorrespondence?.statedAmount?.toString() ?? null,
    remarks: matter.remarks,
    subject: matter.subject,
    documentCount: matter.latestCorrespondence?._count.documents ?? 0,
    latestFrom: matter.latestCorrespondence?.fromParty.name ?? null,
    latestTo: matter.latestCorrespondence?.toParty.name ?? null,
    referenceNo: matter.latestCorrespondence?.referenceNo ?? null,
    letterDate: matter.latestCorrespondence?.letterDate
      ? matter.latestCorrespondence.letterDate.toISOString().slice(0, 10)
      : null,
    currentClaimedAmount: matter.currentClaimedAmount.toString(),
    approvedAmount: matter.approvedAmount.toString(),
    rejectedAmount: matter.rejectedAmount.toString(),
    settledAmount: matter.settledAmount.toString(),
    status: matter.status.name,
    statusCategory: matter.status.category,
    entityCode: matter.entity.code,
    priority: matter.priority,
    dueDate: matter.dueDate ? matter.dueDate.toISOString().slice(0, 10) : null,
    createdAt: matter.createdAt.toISOString(),
    updatedAt: matter.updatedAt.toISOString(),
    version: matter.version,
    // Export aliases.
    from: matter.latestCorrespondence?.fromParty.name ?? null,
    to: matter.latestCorrespondence?.toParty.name ?? null,
    letterReference: matter.latestCorrespondence?.referenceNo ?? null,
    claimedAmount: matter.currentClaimedAmount.toString(),
  }));

  return {
    rows,
    total,
    page,
    pageSize,
    totalPages: registerTotalPages(total, pageSize),
    filters: { ...filters, page, pageSize },
  };
}

/* -------------------------------------------------------------------------- */
/* Matter reads                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Form options for the claim-create screen. Pass the current user so the
 * project and claim-type pickers are scoped in the data layer; the no-user
 * form is retained only for screens that need letters/parties, not a create
 * picker. The Server Action independently re-checks the submitted scope.
 */
export async function getMatterFormOptions(
  user?: CurrentUser,
): Promise<MatterFormOptions> {
  const { db } = await import("@/lib/db");
  const [projects, claimTypes, parties, letterTypes] = await Promise.all([
    db.project.findMany({
      where: user
        ? {
            AND: [
              { isActive: true, entity: { isActive: true } },
              projectScopeWhere(user, "create"),
            ],
          }
        : { isActive: true, entity: { isActive: true } },
      orderBy: { code: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        entity: { select: { code: true } },
      },
    }),
    db.claimType.findMany({
      where: user
        ? {
            AND: [{ isActive: true }, claimTypeScopeWhere(user, "create")],
          }
        : { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.party.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.documentType.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  return {
    projects: projects.map((project) => ({
      value: project.id,
      label: `${project.code} — ${project.name} (${project.entity.code})`,
    })),
    claimTypes: claimTypes.map(({ id, name }) => ({ value: id, label: name })),
    parties: parties.map(({ id, name }) => ({ value: id, label: name })),
    letterTypes: letterTypes.map(({ id, name }) => ({
      value: id,
      label: name,
    })),
  };
}

/**
 * Dropdown choices for the canonical register. These are convenience lists
 * only: `scopeWhere(user, "view")` still authorizes every row on the server,
 * and `buildRegisterWhere` owns the actual filtering. When a project filter is
 * active, dependent choices are narrowed to that project (if it is in scope).
 */
export async function getRegisterFilterOptions(
  user: CurrentUser,
  projectFilter = "",
): Promise<RegisterFilterOptions> {
  const { db } = await import("@/lib/db");
  const selectedProject = projectFilter.trim();

  const [projects, project] = await Promise.all([
    db.project.findMany({
      where: {
        AND: [
          { isActive: true, entity: { isActive: true } },
          projectScopeWhere(user, "view"),
        ],
      },
      orderBy: { code: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        entity: { select: { code: true } },
      },
    }),
    selectedProject
      ? db.project.findFirst({
          where: {
            AND: [
              isUuid(selectedProject)
                ? { id: selectedProject }
                : {
                    OR: [{ code: selectedProject }, { name: selectedProject }],
                  },
              projectScopeWhere(user, "view"),
            ],
          },
          select: { id: true },
        })
      : Promise.resolve(null),
  ]);

  const projectsWithValues = projects.map((item) => ({
    value: item.id,
    label: `${item.code} — ${item.name} (${item.entity.code})`,
  }));

  // A project that is filtered but not visible to this user contributes no
  // dependent choices at all. Falling back to every scoped matter would expose
  // party, type and status values outside the selected project.
  if (selectedProject && !project) {
    return {
      projects: projectsWithValues,
      claimTypes: [],
      statuses: [],
      fromParties: [],
      toParties: [],
    };
  }

  const matterScope: Prisma.MatterWhereInput = {
    AND: [
      scopeWhere(user, "view"),
      ...(project ? [{ projectId: project.id }] : []),
    ],
  };

  const [matters, fromParties, toParties] = await Promise.all([
    db.matter.findMany({
      where: matterScope,
      // Option lists are a convenience, not a data source: cap the scan so a
      // large register does not load every in-scope matter just to fill selects.
      take: 5000,
      select: {
        claimType: { select: { id: true, name: true } },
        status: { select: { id: true, name: true } },
      },
    }),
    // Parties come from every correspondence in scope, not just each matter's
    // latest letter: an older letter still makes its From/To party relevant.
    db.party.findMany({
      where: { sentLetters: { some: { matter: matterScope } } },
      orderBy: { name: "asc" },
      take: 5000,
      select: { id: true, name: true },
    }),
    db.party.findMany({
      where: { receivedLetters: { some: { matter: matterScope } } },
      orderBy: { name: "asc" },
      take: 5000,
      select: { id: true, name: true },
    }),
  ]);

  const choices = (
    items: ({ id: string; name: string } | null | undefined)[],
  ): Option[] => {
    const byId = new Map<string, string>();
    for (const item of items) {
      if (item) byId.set(item.id, item.name);
    }
    return [...byId.entries()]
      .sort((left, right) => left[1].localeCompare(right[1]))
      .map(([value, label]) => ({ value, label }));
  };

  return {
    projects: projectsWithValues,
    claimTypes: choices(matters.map((matter) => matter.claimType)),
    statuses: choices(matters.map((matter) => matter.status)),
    fromParties: choices(fromParties),
    toParties: choices(toParties),
  };
}

export async function listMatters(user: CurrentUser) {
  const { db } = await import("@/lib/db");
  return db.matter.findMany({
    where: scopeWhere(user, "view"),
    orderBy: { updatedAt: "desc" },
    take: 200,
    select: {
      id: true,
      number: true,
      subject: true,
      currentClaimedAmount: true,
      project: { select: { code: true } },
      claimType: { select: { name: true } },
      status: { select: { name: true, category: true } },
      latestCorrespondence: {
        select: { referenceNo: true, letterDate: true },
      },
      _count: { select: { correspondence: true } },
    },
  });
}

export type EditableMatterState = {
  id: string;
  number: string;
  entityId: string;
  projectId: string;
  claimTypeId: string;
  statusId: string;
  status: { name: string; category: "OPEN" | "CLOSED" };
  closedAt: Date | null;
  version: number;
};

/**
 * Scoped look-up of the fields needed to decide whether a matter may be edited.
 * Callers still apply their own `can()` check for the specific action.
 */
export async function getEditableMatterState(
  user: CurrentUser,
  matterId: string,
): Promise<EditableMatterState | null> {
  if (!isUuid(matterId)) return null;

  const { db } = await import("@/lib/db");
  return db.matter.findFirst({
    where: { AND: [{ id: matterId }, scopeWhere(user, "view")] },
    select: {
      id: true,
      number: true,
      entityId: true,
      projectId: true,
      claimTypeId: true,
      statusId: true,
      status: { select: { name: true, category: true } },
      closedAt: true,
      version: true,
    },
  });
}

export const CLOSED_MATTER_MESSAGE =
  "This claim is closed and read-only. Reopen it before making changes.";

export async function getMatterDetail(user: CurrentUser, matterId: string) {
  if (!isUuid(matterId)) {
    return null;
  }

  const { db } = await import("@/lib/db");
  return db.matter.findFirst({
    where: { AND: [{ id: matterId }, scopeWhere(user, "view")] },
    select: {
      id: true,
      number: true,
      projectId: true,
      entityId: true,
      claimTypeId: true,
      statusId: true,
      closedAt: true,
      version: true,
      subject: true,
      description: true,
      remarks: true,
      initialClaimedAmount: true,
      currentClaimedAmount: true,
      approvedAmount: true,
      rejectedAmount: true,
      settledAmount: true,
      ageingStartDate: true,
      dueDate: true,
      updatedAt: true,
      createdAt: true,
      project: { select: { code: true, name: true } },
      entity: { select: { code: true, name: true } },
      claimType: { select: { name: true } },
      status: { select: { name: true, category: true } },
      raisedBy: { select: { name: true } },
      raisedAgainst: { select: { name: true } },
      owner: { select: { displayName: true } },
      hoHandler: { select: { displayName: true } },
      latestCorrespondenceId: true,
      createdBy: true,
      updatedBy: true,
      creator: { select: { id: true, displayName: true } },
      updater: { select: { id: true, displayName: true } },
      amountRevisions: {
        orderBy: { at: "desc" },
        select: {
          id: true,
          field: true,
          oldValue: true,
          newValue: true,
          reason: true,
          at: true,
          user: { select: { displayName: true } },
        },
      },
      workflowEvents: {
        orderBy: { at: "desc" },
        select: {
          id: true,
          actionKey: true,
          fromStatusName: true,
          toStatusName: true,
          remarks: true,
          documentId: true,
          at: true,
          user: { select: { displayName: true } },
        },
      },
      correspondence: {
        orderBy: [{ letterDate: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          direction: true,
          referenceNo: true,
          letterDate: true,
          receivedSentDate: true,
          subject: true,
          summary: true,
          remarks: true,
          statedAmount: true,
          fromParty: { select: { name: true } },
          toParty: { select: { name: true } },
          references: {
            select: {
              referencedCorrespondence: {
                select: { id: true, referenceNo: true },
              },
            },
          },
          documents: {
            orderBy: { uploadedAt: "asc" },
            select: {
              id: true,
              originalName: true,
              sizeBytes: true,
              scanStatus: true,
              uploadedAt: true,
              documentType: { select: { name: true } },
            },
          },
        },
      },
    },
  });
}

export type MatterDetail = NonNullable<
  Awaited<ReturnType<typeof getMatterDetail>>
>;

export type MatterAuditRow = {
  id: string;
  at: string;
  action: string;
  entityType: string;
  actor: string;
};

/** Audit history for one matter, only after a scoped matter look-up succeeds. */
export async function listMatterAudit(
  user: CurrentUser,
  matterId: string,
): Promise<MatterAuditRow[]> {
  if (!isUuid(matterId)) return [];
  if (!canAny(user, "view_audit")) return [];

  const { db } = await import("@/lib/db");
  // Both the view scope and the audit scope must match the matter: an audit
  // grant never makes an out-of-scope matter's history readable.
  const scopedMatter = await db.matter.findFirst({
    where: {
      AND: [
        { id: matterId },
        scopeWhere(user, "view"),
        scopeWhere(user, "view_audit"),
      ],
    },
    select: { id: true },
  });

  if (!scopedMatter) return [];

  const events = await db.auditEvent.findMany({
    where: {
      OR: [
        { entityType: "Matter", entityId: matterId },
        {
          entityType: "Correspondence",
          meta: { path: ["matterId"], equals: matterId },
        },
        {
          entityType: "AmountRevision",
          meta: { path: ["matterId"], equals: matterId },
        },
      ],
    },
    orderBy: { at: "desc" },
    take: 200,
    select: {
      id: true,
      at: true,
      action: true,
      entityType: true,
      user: { select: { displayName: true } },
    },
  });

  return events.map((event) => ({
    id: event.id,
    at: event.at.toISOString(),
    action: event.action,
    entityType: event.entityType,
    actor: event.user?.displayName ?? "System",
  }));
}
