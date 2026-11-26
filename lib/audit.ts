import "server-only";

import type { Prisma } from "@/generated/prisma/client";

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
