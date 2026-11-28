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

/** Human-readable text for before/after audit payloads in the viewer. */
export function auditJsonToText(value: AuditJson | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

export type AuditJson =
  string | number | boolean | null | AuditJson[] | { [key: string]: AuditJson };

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

function toAuditJson(value: unknown, seen: WeakSet<object>): AuditJson {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "object") return String(value);
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  let result: AuditJson;
  if (Array.isArray(value)) {
    result = value.map((item) => toAuditJson(item, seen));
  } else {
    const record: { [key: string]: AuditJson } = {};
    for (const [key, item] of Object.entries(value)) {
      record[key] = toAuditJson(item, seen);
    }
    result = record;
  }
  seen.delete(value);
  return result;
}

/** JSONB payloads may arrive with bigint values; serialize them as decimals. */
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
