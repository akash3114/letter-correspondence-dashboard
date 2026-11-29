import "server-only";

import type { Action, Prisma, StatusCategory } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import { can, scopeWhere } from "@/lib/authz";
import { logAudit } from "@/lib/audit";

const MAX_LOCK_ATTEMPTS = 3;

/** Only reopen-style transitions may be offered/used from a closed status. */
const REOPEN_ACTIONS: ReadonlySet<Action> = new Set([
  "reopen",
  "reopen_request",
]);

/** Content-changing actions are blocked while a matter is closed. */
const CLOSED_MATTER_BLOCKED_ACTIONS: ReadonlySet<Action> = new Set([
  "create",
  "edit",
  "upload",
]);

/** The last submitter cannot also verify or close the same matter. */
const SELF_VERIFY_BLOCKED_ACTIONS: ReadonlySet<Action> = new Set([
  "verify",
  "close",
]);

export type WorkflowAction = {
  actionKey: Action;
  label: string;
  requiresRemarks: boolean;
  requiresClosureDocument: boolean;
};

export type WorkflowSubject = {
  id: string;
  statusId: string;
  entityId: string;
  projectId: string;
  claimTypeId: string;
  statusCategory?: StatusCategory;
  closedAt?: Date | null;
};

export type TransitionResult =
  | { ok: true; toStatusId: string; toStatusName: string }
  | { ok: false; message: string };

type TransitionInput = { remarks?: string; documentId?: string };
type TransitionOutcome = TransitionResult | "retry";

function scopeOf(
  matter: Pick<WorkflowSubject, "entityId" | "projectId" | "claimTypeId">,
) {
  return {
    entityId: matter.entityId,
    projectId: matter.projectId,
    claimTypeId: matter.claimTypeId,
  };
}

function isClosed(matter: WorkflowSubject): boolean {
  return (
    matter.statusCategory === "CLOSED" ||
    (matter.statusCategory === undefined && Boolean(matter.closedAt))
  );
}

/** Active transitions the current user may perform from the given status. */
export async function getAvailableActions(
  user: CurrentUser,
  matter: WorkflowSubject,
): Promise<WorkflowAction[]> {
  const { db } = await import("@/lib/db");
  const transitions = await db.statusTransition.findMany({
    where: { fromStatusId: matter.statusId, isActive: true },
    include: { allowedRoles: { select: { key: true } } },
    orderBy: { label: "asc" },
  });

  // UI mirror of the server-side submitter guard. The latest completion
  // submission, not the matter creator, decides which identity must not see
  // the verify/close controls; role changes do not change that identity. The
  // id tie-breaker matches the in-transaction lookup for same-instant events.
  const lastSubmit = await db.workflowEvent.findFirst({
    where: { matterId: matter.id, actionKey: "submit" },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    select: { userId: true },
  });

  const scope = scopeOf(matter);
  const closed = isClosed(matter);
  return transitions
    .filter((transition) =>
      transition.allowedRoles.some((role) => role.key === user.role.key),
    )
    .filter((transition) => !closed || REOPEN_ACTIONS.has(transition.actionKey))
    .filter(
      (transition) =>
        !(
          SELF_VERIFY_BLOCKED_ACTIONS.has(transition.actionKey) &&
          lastSubmit?.userId === user.id
        ),
    )
    .filter((transition) => can(user, transition.actionKey, scope))
    .map((transition) => ({
      actionKey: transition.actionKey,
      label: transition.label,
      requiresRemarks: transition.requiresRemarks,
      requiresClosureDocument: transition.requiresClosureDocument,
    }));
}

async function performTransition(
  tx: Prisma.TransactionClient,
  user: CurrentUser,
  matterId: string,
  actionKey: Action,
  input: TransitionInput,
): Promise<TransitionOutcome> {
  // Re-read inside the transaction through the scope filter: out-of-scope
  // matters are invisible to the mutation, not merely rejected afterwards.
  const matter = await tx.matter.findFirst({
    where: { AND: [{ id: matterId }, scopeWhere(user, actionKey)] },
    include: {
      status: { select: { name: true, category: true } },
      workflowEvents: {
        where: { actionKey: "submit" },
        orderBy: [{ at: "desc" }, { id: "desc" }],
        take: 1,
        select: { userId: true },
      },
    },
  });
  if (!matter) {
    return {
      ok: false,
      message: "Matter not found or outside your assigned scope.",
    };
  }

  // Submitter/verifier separation takes precedence over the other transition
  // checks, but only after the scoped matter look-up has succeeded.
  if (SELF_VERIFY_BLOCKED_ACTIONS.has(actionKey)) {
    const lastSubmitUserId = matter.workflowEvents?.[0]?.userId;
    if (lastSubmitUserId && lastSubmitUserId === user.id) {
      return {
        ok: false,
        message: "The submitter cannot verify or close this claim.",
      };
    }
  }

  const scope = scopeOf(matter);
  if (
    matter.status.category === "CLOSED" &&
    CLOSED_MATTER_BLOCKED_ACTIONS.has(actionKey)
  ) {
    return {
      ok: false,
      message: "Closed matters are read-only. Request a reopen first.",
    };
  }
  if (!can(user, actionKey, scope)) {
    return {
      ok: false,
      message: "You do not have permission to perform this action.",
    };
  }

  const transition = await tx.statusTransition.findFirst({
    where: { fromStatusId: matter.statusId, actionKey, isActive: true },
    include: {
      fromStatus: { select: { name: true, category: true } },
      toStatus: { select: { id: true, name: true, category: true } },
      allowedRoles: { select: { key: true } },
    },
  });
  if (!transition) {
    return {
      ok: false,
      message: "That action is not available from the current status.",
    };
  }
  if (!transition.allowedRoles.some((role) => role.key === user.role.key)) {
    return {
      ok: false,
      message: "Your role is not allowed to perform this transition.",
    };
  }

  const remarks = input.remarks?.trim() ?? "";
  if (transition.requiresRemarks && !remarks) {
    return { ok: false, message: "Remarks are required for this transition." };
  }
  if (transition.requiresClosureDocument) {
    if (!input.documentId) {
      return {
        ok: false,
        message: "Select a closure document before completing this transition.",
      };
    }
    const document = await tx.document.findFirst({
      where: {
        id: input.documentId,
        correspondence: { matterId: matter.id },
        documentType: { isClosureDocument: true },
      },
      select: { id: true },
    });
    if (!document) {
      return {
        ok: false,
        message:
          "The selected document is not a closure document on this matter.",
      };
    }
  }

  const now = new Date();
  const reopened =
    transition.fromStatus.category === "CLOSED" &&
    transition.toStatus.category === "OPEN";
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );

  // Compare-and-increment optimistic lock. A zero count means another writer
  // won the race; the caller re-reads and validates the whole transition again.
  const claimed = await tx.matter.updateMany({
    where: { id: matter.id, version: matter.version },
    data: {
      statusId: transition.toStatus.id,
      version: { increment: 1 },
      updatedBy: user.id,
      closedAt: transition.toStatus.category === "CLOSED" ? now : null,
      ...(reopened ? { ageingStartDate: todayUtc } : {}),
    },
  });
  if (claimed.count !== 1) return "retry";

  await tx.workflowEvent.create({
    data: {
      matterId: matter.id,
      fromStatusId: matter.statusId,
      toStatusId: transition.toStatus.id,
      actionKey,
      remarks: remarks || null,
      documentId: input.documentId ?? null,
      userId: user.id,
      fromStatusName: transition.fromStatus.name,
      toStatusName: transition.toStatus.name,
    },
  });

  await logAudit(tx, {
    userId: user.id,
    action: "workflow.transition",
    entityType: "Matter",
    entityId: matter.id,
    before: { statusId: matter.statusId },
    after: {
      statusId: transition.toStatus.id,
      statusName: transition.toStatus.name,
    },
    meta: { actionKey, remarks: remarks || null },
  });

  return {
    ok: true,
    toStatusId: transition.toStatus.id,
    toStatusName: transition.toStatus.name,
  };
}

/** Execute one configured transition atomically; never throws on DB errors. */
export async function executeTransition(
  user: CurrentUser,
  matterId: string,
  actionKey: Action,
  input: TransitionInput = {},
): Promise<TransitionResult> {
  try {
    const { db } = await import("@/lib/db");
    return await db.$transaction(async (tx): Promise<TransitionResult> => {
      for (let attempt = 0; attempt < MAX_LOCK_ATTEMPTS; attempt++) {
        const outcome = await performTransition(
          tx,
          user,
          matterId,
          actionKey,
          input,
        );
        if (outcome !== "retry") return outcome;
      }
      return {
        ok: false,
        message:
          "This matter changed while the transition was being saved. Reload and try again.",
      };
    });
  } catch {
    return {
      ok: false,
      message: "The transition could not be saved. Please try again.",
    };
  }
}

/** Pure configuration check shared by the admin workflow viewer. */
export function validateTransitionConfiguration(
  input: {
    fromStatusId: string;
    toStatusId: string;
    actionKey: Action;
    isActive: boolean;
  }[],
  statuses: {
    id: string;
    isInitial: boolean;
    category: StatusCategory;
    isActive: boolean;
  }[],
): string[] {
  const messages: string[] = [];
  const activeTransitions = input.filter((transition) => transition.isActive);
  const activeStatuses = statuses.filter((status) => status.isActive);
  const hasOutgoing = (statusId: string) =>
    activeTransitions.some(
      (transition) => transition.fromStatusId === statusId,
    );

  if (!activeStatuses.some((status) => status.isInitial)) {
    messages.push("At least one active status must be marked as initial.");
  }
  for (const status of activeStatuses) {
    if (status.category !== "CLOSED" && !hasOutgoing(status.id)) {
      messages.push(
        `Status ${status.id} is active and open but has no active outgoing transition.`,
      );
    }
  }

  const usedStatusIds = new Set(
    input.flatMap((transition) => [
      transition.fromStatusId,
      transition.toStatusId,
    ]),
  );
  for (const status of statuses) {
    if (!usedStatusIds.has(status.id)) continue;
    if (!status.isActive) {
      messages.push(
        `Warning: status ${status.id} is used by a transition but is inactive.`,
      );
    } else if (status.category === "CLOSED" && !hasOutgoing(status.id)) {
      messages.push(
        `Warning: closed status ${status.id} is in use but has no active outgoing transition.`,
      );
    }
  }
  return messages;
}
