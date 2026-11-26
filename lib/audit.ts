import "server-only";

/* eslint-disable @typescript-eslint/no-unused-vars -- stub keeps the real signature */

/*
 * TEMPORARY STUB (PLAN.md §12.1) — owned by Person A.
 * No-op until the real audit log lands. Callers pass the transaction client so the real
 * implementation can write the audit row atomically with the change.
 */
export type AuditEventInput = {
  userId: string;
  action: string;
  entityType: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  meta?: unknown;
};

export async function logAudit(
  _tx: unknown,
  _event: AuditEventInput,
): Promise<void> {}
