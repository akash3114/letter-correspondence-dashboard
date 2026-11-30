import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import { can, canAny, scopeWhere } from "@/lib/authz";

export type AuditInput = {
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  ip?: string | null;
  meta?: Prisma.InputJsonValue;
};

export function logAudit(tx: Prisma.TransactionClient, event: AuditInput) {
  return tx.auditEvent.create({
    data: {
      userId: event.userId ?? null,
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId ?? null,
      before: event.before,
      after: event.after,
      ip: event.ip ?? null,
      meta: event.meta,
    },
  });
}

export type AuditQuery = {
  action?: string;
  entityType?: string;
  entityId?: string;
  userId?: string;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
};

/** Pagination shape used by the audit viewer (skip/take rather than page). */
export type AuditPageQuery = Omit<AuditQuery, "page" | "pageSize"> & {
  skip?: number;
  take?: number;
};

/**
 * Compatibility wrapper for the audit viewer. Resolves the current user from
 * the session rather than accepting a user from the caller, then delegates to
 * the scoped `listAuditEvents` reader.
 */
export async function queryAuditEvents(query: AuditPageQuery = {}) {
  const { requireUser } = await import("@/lib/auth");
  const user = await requireUser();
  const take = Math.min(100, Math.max(1, Math.floor(query.take ?? 25)));
  const skip = Math.max(0, Math.floor(query.skip ?? 0));
  const { rows, total } = await listAuditEvents(user, {
    action: query.action,
    entityType: query.entityType,
    entityId: query.entityId,
    userId: query.userId,
    from: query.from,
    to: query.to,
    page: Math.floor(skip / take) + 1,
    pageSize: take,
  });
  return { rows, total };
}

/**
 * Human-readable text for before/after audit payloads in the viewer. Callers
 * pass values already sanitized by `serializeAuditPayload`; redaction and
 * truncation are deliberately applied once at that boundary so every viewer
 * field is covered without changing what `logAudit` persists.
 */
export function auditJsonToText(value: AuditJson | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

export type AuditJson =
  string | number | boolean | null | AuditJson[] | { [key: string]: AuditJson };

const REDACTED_MARKER = "[REDACTED]";
const TRUNCATED_MARKER = "[Truncated]";
const TRUNCATED_OBJECT_KEY = "__truncated__";
const MAX_STRING_LENGTH = 2_000;
const MAX_KEYS = 100;
const MAX_ITEMS = 100;
const MAX_DEPTH = 12;

/** Keys whose values must never reach the audit viewer. Case-insensitive. */
const SENSITIVE_KEY_PATTERNS: readonly RegExp[] = [
  /password/i,
  /secret/i,
  /token/i,
  /hash/i,
  /authorization/i,
  /cookie/i,
  /api[-_ ]?key/i,
];

function isSensitiveKey(key: string): boolean {
  // NFKC folds fullwidth lookalikes (e.g. Ｐassword) before matching. Audit
  // keys are developer-controlled; this is a safety net, not a guarantee
  // against deliberately chosen homoglyph key names.
  const normalized = key.normalize("NFKC");
  return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(normalized));
}

export type AuditEventView = {
  id: string;
  at: Date;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: AuditJson | null;
  after: AuditJson | null;
  meta: AuditJson | null;
  user: { username: string; displayName: string } | null;
};

export type AuditListResult = {
  rows: AuditEventView[];
  total: number;
  page: number;
  pageSize: number;
};

/**
 * Single viewer-serialization boundary for `before`, `after` and `meta`.
 * `logAudit` still writes the original JSONB unchanged; only the values handed
 * to the audit viewer are redacted and bounded. Bigint/decimal, date and
 * circular-reference handling is preserved while applying the limits.
 */
function toAuditJson(
  value: unknown,
  seen: WeakSet<object>,
  depth = 0,
): AuditJson {
  if (depth >= MAX_DEPTH) return TRUNCATED_MARKER;
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}${TRUNCATED_MARKER}`
      : value;
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "object") return String(value);
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  let result: AuditJson;
  if (Array.isArray(value)) {
    const items = value
      .slice(0, MAX_ITEMS)
      .map((item) => toAuditJson(item, seen, depth + 1));
    if (value.length > MAX_ITEMS) items.push(TRUNCATED_MARKER);
    result = items;
  } else {
    // Null-prototype object: a JSONB key named "__proto__" must not invoke the
    // inherited setter and pollute the returned view object.
    const record = Object.create(null) as { [key: string]: AuditJson };
    const entries = Object.entries(value);
    for (const [key, item] of entries.slice(0, MAX_KEYS)) {
      // Do not recurse into sensitive values at all: a secret object or array
      // is replaced before its contents can be serialized or truncated.
      record[key] = isSensitiveKey(key)
        ? REDACTED_MARKER
        : toAuditJson(item, seen, depth + 1);
    }
    if (entries.length > MAX_KEYS) {
      record[TRUNCATED_OBJECT_KEY] = TRUNCATED_MARKER;
    }
    result = record;
  }
  seen.delete(value);
  return result;
}

/**
 * Serialize a JSONB payload for the audit viewer. Bigints may arrive from
 * money fields, so decimal strings are used; redaction and size bounds are
 * applied here so `before`, `after` and `meta` all share one policy.
 */
function serializeAuditPayload(value: unknown): AuditJson | null {
  if (value === null || value === undefined) return null;
  return toAuditJson(value, new WeakSet<object>());
}

/**
 * Read audit history without leaking out-of-scope matter events. Matter rows
 * require both `view` and `view_audit` scope. Events without a matter (auth,
 * user management, system) have no dimensions to scope, so they are visible
 * only to users holding an unscoped `view_audit` grant — never by hard-coded
 * role key.
 */
export async function listAuditEvents(
  user: CurrentUser,
  query: AuditQuery = {},
): Promise<AuditListResult> {
  if (!canAny(user, "view_audit")) {
    throw new Error("You do not have permission to view the audit log.");
  }

  const page =
    typeof query.page === "number" && Number.isFinite(query.page)
      ? Math.max(1, Math.floor(query.page))
      : 1;
  const requestedPageSize =
    typeof query.pageSize === "number" && Number.isFinite(query.pageSize)
      ? query.pageSize
      : 25;
  const pageSize = Math.min(100, Math.max(1, Math.floor(requestedPageSize)));

  const { db } = await import("@/lib/db");
  const scopedMatters = await db.matter.findMany({
    where: {
      AND: [scopeWhere(user, "view"), scopeWhere(user, "view_audit")],
    },
    select: { id: true },
  });
  const visibleMatterIds = scopedMatters.map((matter) => matter.id);

  const scopeFilter: Prisma.AuditEventWhereInput = can(user, "view_audit")
    ? {
        OR: [
          { entityType: "Matter", entityId: { in: visibleMatterIds } },
          { entityType: { not: "Matter" } },
        ],
      }
    : { entityType: "Matter", entityId: { in: visibleMatterIds } };

  const filters: Prisma.AuditEventWhereInput[] = [];
  if (query.action) filters.push({ action: query.action });
  if (query.entityType) filters.push({ entityType: query.entityType });
  if (query.entityId) filters.push({ entityId: query.entityId });
  if (query.userId) filters.push({ userId: query.userId });
  if (query.from && !Number.isNaN(query.from.getTime())) {
    filters.push({ at: { gte: query.from } });
  }
  if (query.to && !Number.isNaN(query.to.getTime())) {
    filters.push({ at: { lte: query.to } });
  }
  const where: Prisma.AuditEventWhereInput = {
    AND: [scopeFilter, ...filters],
  };

  const [rows, total] = await Promise.all([
    db.auditEvent.findMany({
      where,
      orderBy: [{ at: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        at: true,
        userId: true,
        action: true,
        entityType: true,
        entityId: true,
        before: true,
        after: true,
        meta: true,
        user: { select: { username: true, displayName: true } },
      },
    }),
    db.auditEvent.count({ where }),
  ]);

  return {
    rows: rows.map((row) => ({
      id: row.id,
      at: row.at,
      userId: row.userId,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      before: serializeAuditPayload(row.before),
      after: serializeAuditPayload(row.after),
      meta: serializeAuditPayload(row.meta),
      user: row.user,
    })),
    total,
    page,
    pageSize,
  };
}
