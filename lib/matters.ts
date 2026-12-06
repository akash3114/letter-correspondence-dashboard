import "server-only";

import type { Action, Prisma } from "@/generated/prisma/client";
import {
  canAny,
  claimTypeScopeWhere,
  mergeEffectiveAccess,
  projectScopeWhere,
  scopeWhere,
} from "@/lib/authz";
import type { CurrentUser } from "@/lib/auth";
import {
  correspondenceOrderBy,
  correspondenceWhere,
  type CorrespondenceDirection,
  type CorrespondenceFilters,
  type CorrespondenceOption,
  type CorrespondencePartyOptions,
} from "@/lib/correspondence-filters";
import { DASHBOARD_QUERY_PREFIX } from "@/lib/dashboard-filters";
import {
  DEFAULT_REGISTER_COLUMNS,
  REGISTER_COLUMNS,
  REGISTER_PAGE_SIZES,
  REGISTER_SORT_KEYS,
  buildRegisterWhere,
  emptyMatterFilters,
  matterFilterOrderBy,
  matterFilterWhere,
  parseExportFilters,
  parseRegisterFilters,
  registerExportParams,
  registerHref,
  registerParams,
  type MatterFilterState,
  type RegisterColumnKey,
  type RegisterDirection,
  type RegisterFilters,
  type RegisterSortKey,
  type SearchParams,
} from "@/lib/matter-filters";

export {
  DEFAULT_REGISTER_COLUMNS,
  REGISTER_COLUMNS,
  REGISTER_PAGE_SIZES,
  REGISTER_SORT_KEYS,
  buildRegisterWhere,
  emptyMatterFilters,
  matterFilterOrderBy,
  matterFilterWhere,
  parseExportFilters,
  parseRegisterFilters,
  registerExportParams,
  registerHref,
  registerParams,
};
export type {
  MatterFilterState,
  RegisterColumnKey,
  RegisterDirection,
  RegisterFilters,
  RegisterSortKey,
  SearchParams,
};

export type Option = { value: string; label: string };

export type MatterFormOptions = {
  projects: Option[];
  claimTypes: Option[];
  parties: Option[];
  letterTypes: Option[];
  owners: Option[];
  hoHandlers: Option[];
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
/* Register filters - compatibility surface over the canonical contract.     */
/* -------------------------------------------------------------------------- */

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

export function registerPagination(
  filters: Pick<MatterFilterState, "page" | "pageSize">,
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

/** Compatibility alias for the canonical order helper. */
export const registerOrderBy = matterFilterOrderBy;

/**
 * Legacy URL DTO kept for callers that still build a flat query object. New
 * callers should pass a `MatterFilterState`; the canonical parser is the only
 * place that owns URL semantics.
 */
export type RegisterQuery = {
  q?: string;
  number?: string;
  entityId?: string;
  projectId?: string;
  claimTypeId?: string;
  statusId?: string;
  entityIds?: string[];
  projectIds?: string[];
  claimTypeIds?: string[];
  statusIds?: string[];
  raisedBy?: string[];
  raisedAgainst?: string[];
  letterFrom?: string[];
  letterTo?: string[];
  financialYear?: string;
  statusCategory?: string;
  openOnly?: boolean;
  approvedOnly?: boolean;
  settledOnly?: boolean;
  owner?: string[];
  hoHandler?: string[];
  from?: string;
  to?: string;
  dateFrom?: string;
  dateTo?: string;
  dateField?: "createdAt" | "letterDate";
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

function isIsoDateValue(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/** Legacy flat queries are converted once into the canonical state. */
function isMatterFilterState(
  query: RegisterQuery | MatterFilterState,
): query is MatterFilterState {
  const candidate = query as MatterFilterState;
  return (
    Array.isArray(candidate.entityIds) &&
    Array.isArray(candidate.projectIds) &&
    Array.isArray(candidate.columns)
  );
}

function filtersFromRegisterQuery(query: RegisterQuery): MatterFilterState {
  const params = new URLSearchParams();
  const set = (key: string, value: string | undefined) => {
    if (value) params.set(key, value);
  };
  const append = (key: string, values: readonly string[] | undefined) => {
    for (const value of values ?? []) if (value) params.append(key, value);
  };

  set("q", query.q);
  set("number", query.number);
  set("entityId", query.entityId);
  set("projectId", query.projectId);
  set("claimTypeId", query.claimTypeId);
  set("statusId", query.statusId);
  append("entityIds", query.entityIds);
  append("projectIds", query.projectIds);
  append("claimTypeIds", query.claimTypeIds);
  append("statusIds", query.statusIds);
  append("raisedBy", query.raisedBy);
  append("raisedAgainst", query.raisedAgainst);
  append("letterFrom", query.letterFrom);
  append("letterTo", query.letterTo);
  set("financialYear", query.financialYear);
  set("statusCategory", query.statusCategory);
  if (query.openOnly) params.set("openOnly", "1");
  if (query.approvedOnly) params.set("approvedOnly", "1");
  if (query.settledOnly) params.set("settledOnly", "1");
  append("owner", query.owner);
  append("hoHandler", query.hoHandler);
  // The flat DTO's `from`/`to` were dates on the old export route. Preserve
  // that meaning for valid ISO values, but never silently drop a party name.
  if (query.from) {
    if (isIsoDateValue(query.from)) set("from", query.from);
    else params.append("letterFrom", query.from);
  }
  if (query.to) {
    if (isIsoDateValue(query.to)) set("to", query.to);
    else params.append("letterTo", query.to);
  }
  set("dateFrom", query.dateFrom);
  set("dateTo", query.dateTo);
  set("dateField", query.dateField);
  set("sort", query.sort);
  set("dir", query.dir);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  append("cols", query.columns);

  return parseExportFilters(params);
}

/**
 * Scoped, paginated, filterable register query shared by the canonical
 * `/register` route and `/api/export`. Every query includes
 * `scopeWhere(user, action)`, which defaults to `"view"` for the register and
 * is `"export"` for the export route.
 */
export async function listRegisterMatters(
  user: CurrentUser,
  query: RegisterQuery | MatterFilterState,
  action: Action = "view",
): Promise<RegisterResult> {
  const { db } = await import("@/lib/db");
  const filters = isMatterFilterState(query)
    ? query
    : filtersFromRegisterQuery(query);

  const page = clampQueryInt(filters.page, 1, 1, 1_000_000);
  // Keep the pre-Task-10 export ceiling: the route loops with
  // MAX_EXPORT_PAGES, so a larger page size would silently expand the cap.
  const pageSize = clampQueryInt(filters.pageSize, 25, 1, 1_000);
  const where = buildRegisterWhere(filters, scopeWhere(user, action));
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

  const users = await db.user.findMany({
    where: { isActive: true },
    orderBy: [{ displayName: "asc" }, { username: "asc" }],
    select: {
      id: true,
      displayName: true,
      username: true,
      role: {
        select: {
          key: true,
          permissions: { select: { action: true } },
        },
      },
      customRole: {
        select: {
          id: true,
          isActive: true,
          permissions: { select: { action: true } },
          scopeGrants: {
            select: {
              effect: true,
              entityId: true,
              projectId: true,
              claimTypeId: true,
              actions: true,
            },
          },
        },
      },
      scopeGrants: {
        select: {
          effect: true,
          entityId: true,
          projectId: true,
          claimTypeId: true,
          actions: true,
        },
      },
    },
  });

  const userOptions = users.map((person) => {
    const access = mergeEffectiveAccess({
      rolePermissions: person.role.permissions,
      personalScopeGrants: person.scopeGrants,
      customRole: person.customRole,
    });
    return {
      option: { value: person.id, label: person.displayName },
      access: {
        role: { key: person.role.key, permissions: access.permissions },
        scopeGrants: access.scopeGrants,
      },
    };
  });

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
    owners: userOptions.map(({ option }) => option),
    // The HO picker is a convenience list. The Server Action still re-checks
    // `can(candidate, "verify", scope)` for the selected project and claim type.
    hoHandlers: userOptions
      .filter(({ access }) => canAny(access, "verify"))
      .map(({ option }) => option),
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
      priority: true,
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

export type MatterCorrespondenceRow = {
  id: string;
  direction: CorrespondenceDirection;
  referenceNo: string;
  letterDate: Date;
  receivedSentDate: Date;
  subject: string;
  summary: string | null;
  remarks: string | null;
  statedAmount: bigint | null;
  fromParty: { id: string; name: string };
  toParty: { id: string; name: string };
};

export type MatterCorrespondenceResult = {
  rows: MatterCorrespondenceRow[];
  total: number;
  fromParties: CorrespondenceOption[];
  toParties: CorrespondenceOption[];
  /** Grouped form of the two party lists. */
  options: CorrespondencePartyOptions;
  filters: CorrespondenceFilters;
};

function emptyMatterCorrespondence(
  filters: CorrespondenceFilters,
): MatterCorrespondenceResult {
  const fromParties: CorrespondenceOption[] = [];
  const toParties: CorrespondenceOption[] = [];
  return {
    rows: [],
    total: 0,
    fromParties,
    toParties,
    options: { fromParties, toParties },
    filters,
  };
}

function partyOptions(
  items: readonly { id: string; name: string }[],
): CorrespondenceOption[] {
  const byId = new Map<string, string>();
  for (const item of items) byId.set(item.id, item.name);
  return [...byId.entries()]
    .sort((left, right) => left[1].localeCompare(right[1]))
    .map(([value, label]) => ({ value, label }));
}

/**
 * Scoped, server-side correspondence query for one matter.
 *
 * The matter is re-read with `scopeWhere(user, "view")` before any letter is
 * loaded, and the same scope is repeated on the correspondence query. Party
 * options intentionally come from every letter in the matter, not from the
 * filtered rows, so a filter cannot hide the choices needed to remove it.
 */
export async function listMatterCorrespondence(
  user: CurrentUser,
  matterId: string,
  filters: CorrespondenceFilters,
): Promise<MatterCorrespondenceResult> {
  // Party columns are UUID foreign keys. Drop malformed values here so a
  // crafted URL cannot make PostgreSQL raise 22P02/P2023 as a 500.
  const fromPartyId = filters.fromPartyId.trim();
  const toPartyId = filters.toPartyId.trim();
  const appliedFilters: CorrespondenceFilters = {
    ...filters,
    fromPartyId: isUuid(fromPartyId) ? fromPartyId : "",
    toPartyId: isUuid(toPartyId) ? toPartyId : "",
  };

  if (!isUuid(matterId)) return emptyMatterCorrespondence(appliedFilters);

  const { db } = await import("@/lib/db");
  const scope = scopeWhere(user, "view");
  const matter = await db.matter.findFirst({
    where: { AND: [{ id: matterId }, scope] },
    select: { id: true },
  });
  if (!matter) return emptyMatterCorrespondence(appliedFilters);

  const where: Prisma.CorrespondenceWhereInput = {
    AND: [{ matterId }, { matter: scope }, correspondenceWhere(appliedFilters)],
  };

  const [letters, total, letterParties] = await Promise.all([
    db.correspondence.findMany({
      where,
      orderBy: correspondenceOrderBy(appliedFilters),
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
        fromParty: { select: { id: true, name: true } },
        toParty: { select: { id: true, name: true } },
      },
    }),
    db.correspondence.count({ where }),
    db.correspondence.findMany({
      where: { AND: [{ matterId }, { matter: scope }] },
      select: {
        fromParty: { select: { id: true, name: true } },
        toParty: { select: { id: true, name: true } },
      },
    }),
  ]);

  const fromParties = partyOptions(
    letterParties.map((letter) => letter.fromParty),
  );
  const toParties = partyOptions(letterParties.map((letter) => letter.toParty));

  return {
    rows: letters,
    total,
    fromParties,
    toParties,
    options: { fromParties, toParties },
    filters: appliedFilters,
  };
}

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
