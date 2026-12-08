import "server-only";

import type {
  Action,
  ApprovalMode,
  Prisma,
  StatusCategory,
} from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import { can, scopeWhere } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import {
  closedTransitionEffect,
  evaluateApprovals,
  isEligibleSupportingDocument,
  parsePublishedWorkflowSnapshot,
  targetMatchesUser,
  userAtPublishedSnapshot,
  type ApprovalTargetIdentity,
} from "@/lib/workflow-config";
import {
  executeRoutingAction,
  getRoutingActions,
  routingSnapshotForMatter,
} from "@/lib/workflow-routing-engine";

const MAX_LOCK_ATTEMPTS = 3;

/** Only reopen-style transitions may be offered/used from a closed status. */
const REOPEN_ACTIONS: ReadonlySet<Action> = new Set([
  "reopen",
  "reopen_request",
]);

/** The last submitter cannot also perform an equivalent review action. */
const SELF_VERIFY_BLOCKED_ACTIONS: ReadonlySet<Action> = new Set([
  "verify",
  "approve",
  "close",
]);

export type WorkflowAction = {
  actionKey: Action;
  label: string;
  requiresRemarks: boolean;
  requiresClosureDocument: boolean;
  requiresSupportingDocument?: boolean;
  approvalMode?: ApprovalMode;
  /** Dynamic routing task/stage identifiers; direct action keys cannot select them. */
  taskId?: string;
  stageId?: string;
  stageName?: string;
  assigneeMode?: "SEQUENTIAL" | "PARALLEL";
  approvalProgress?: { approved: number; required: number };
  approvalsRemaining?: number;
};

export type WorkflowSubject = {
  id: string;
  statusId: string;
  entityId: string;
  projectId: string;
  claimTypeId: string;
  statusCategory?: StatusCategory;
  closedAt?: Date | null;
  workflowConfigVersionId?: string | null;
};

export type TransitionResult =
  | {
      ok: true;
      toStatusId: string;
      toStatusName: string;
      pending?: boolean;
      approvalsRemaining?: number;
    }
  | { ok: false; message: string };

type TransitionInput = {
  remarks?: string;
  documentId?: string;
  supportDocumentId?: string;
  taskId?: string;
  stageId?: string;
};
type TransitionOutcome = TransitionResult | "retry" | "routing";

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

function approvalCandidate(user: CurrentUser) {
  return {
    id: user.id,
    roleId: user.role.id,
    departmentId: user.departmentId ?? null,
    customRoleId: user.customRoleId ?? null,
  };
}

function targetsForUser(
  targets: readonly ApprovalTargetIdentity[] | undefined,
  user: CurrentUser,
): boolean {
  if (!targets || targets.length === 0) return true;
  const candidate = approvalCandidate(user);
  return targets.some((target) => targetMatchesUser(target, candidate));
}

function projectConditionsMatch(
  conditions: readonly { projectId: string | null }[] | undefined,
  matter: WorkflowSubject,
): boolean {
  return !(conditions ?? []).some(
    (condition) =>
      condition.projectId && condition.projectId !== matter.projectId,
  );
}

function conditionsMatch(
  conditions:
    | readonly { projectId: string | null; documentTypeId: string | null }[]
    | undefined,
  matter: WorkflowSubject,
  cleanDocumentTypeIds: readonly string[],
): boolean {
  return (
    projectConditionsMatch(conditions, matter) &&
    !(conditions ?? []).some(
      (condition) =>
        condition.documentTypeId &&
        !cleanDocumentTypeIds.includes(condition.documentTypeId),
    )
  );
}

/** Active transitions the current user may perform from the given status. */
export async function getAvailableActions(
  user: CurrentUser,
  matter: WorkflowSubject,
): Promise<WorkflowAction[]> {
  const routingActions = await getRoutingActions(user, matter);
  if (routingActions !== null) return routingActions;
  const { db } = await import("@/lib/db");
  const published = await db.workflowConfigVersion.findFirst({
    where: { status: "PUBLISHED" },
    orderBy: { version: "desc" },
    select: { snapshot: true },
  });
  const snapshot = published
    ? parsePublishedWorkflowSnapshot(published.snapshot)
    : null;
  if (!snapshot) return [];
  const workflowUser = userAtPublishedSnapshot(user, snapshot);
  const transitions = snapshot.transitions
    .filter(
      (transition) =>
        transition.fromStatusId === matter.statusId && transition.isActive,
    )
    .map((transition) => ({
      ...transition,
      approvalTargets: snapshot.targets.filter(
        (target) => target.transitionId === transition.id && target.isActive,
      ),
      conditions: snapshot.conditions.filter(
        (condition) =>
          condition.transitionId === transition.id && condition.isActive,
      ),
    }))
    .sort((left, right) => left.label.localeCompare(right.label));

  // UI mirror of the server-side submitter guard. The latest completion
  // submission, not the matter creator, decides which identity must not see
  // the verify/close controls; role changes do not change that identity. The
  // id tie-breaker matches the in-transaction lookup for same-instant events.
  const lastSubmit = await db.workflowEvent.findFirst({
    where: { matterId: matter.id, actionKey: "submit" },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    select: { userId: true },
  });

  const documentTypeIds = [
    ...new Set(
      transitions.flatMap((transition) =>
        (transition.conditions ?? []).flatMap((condition) =>
          condition.documentTypeId ? [condition.documentTypeId] : [],
        ),
      ),
    ),
  ];
  const cleanDocumentTypeIds =
    documentTypeIds.length === 0
      ? []
      : (
          await db.document.findMany({
            where: {
              correspondence: { matterId: matter.id },
              documentTypeId: { in: documentTypeIds },
              scanStatus: "CLEAN",
            },
            select: { documentTypeId: true },
          })
        ).map((document) => document.documentTypeId);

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
          lastSubmit?.userId === workflowUser.id
        ),
    )
    .filter((transition) =>
      targetsForUser(transition.approvalTargets, workflowUser),
    )
    .filter((transition) =>
      conditionsMatch(transition.conditions, matter, cleanDocumentTypeIds),
    )
    .filter((transition) => can(workflowUser, transition.actionKey, scope))
    .map((transition) => ({
      actionKey: transition.actionKey,
      label: transition.label,
      requiresRemarks: transition.requiresRemarks,
      requiresClosureDocument: transition.requiresClosureDocument,
      ...(transition.requiresSupportingDocument
        ? { requiresSupportingDocument: true }
        : {}),
      ...(transition.approvalMode && transition.approvalMode !== "ONE"
        ? { approvalMode: transition.approvalMode }
        : {}),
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
      routingInstance: { select: { configVersionId: true } },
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
  if (matter.status.category === "CLOSED" && !REOPEN_ACTIONS.has(actionKey)) {
    return {
      ok: false,
      message: "Closed matters are read-only. Request a reopen first.",
    };
  }
  // A published routing graph takes precedence over the legacy transition
  // matrix. Reaching this point means the scoped lookup and self-verification
  // guard already passed, so the dynamic engine re-checks them independently.
  if (
    await routingSnapshotForMatter(
      tx,
      matter,
      matter.routingInstance?.configVersionId,
    )
  ) {
    return "routing";
  }
  const published = await tx.workflowConfigVersion.findFirst({
    where: { status: "PUBLISHED" },
    orderBy: { version: "desc" },
    select: { id: true, snapshot: true },
  });
  const snapshot = published
    ? parsePublishedWorkflowSnapshot(published.snapshot)
    : null;
  const configuredTransition = snapshot?.transitions.find(
    (candidate) =>
      candidate.fromStatusId === matter.statusId &&
      candidate.actionKey === actionKey &&
      candidate.isActive,
  );
  const fromStatus = snapshot?.statuses.find(
    (status) => status.id === matter.statusId,
  );
  const toStatus = configuredTransition
    ? snapshot?.statuses.find(
        (status) => status.id === configuredTransition.toStatusId,
      )
    : undefined;
  if (
    !published ||
    !snapshot ||
    !configuredTransition ||
    !fromStatus ||
    !toStatus
  ) {
    return {
      ok: false,
      message:
        "No published workflow configuration is available for that action.",
    };
  }
  const workflowUser = userAtPublishedSnapshot(user, snapshot);
  if (!can(workflowUser, actionKey, scope)) {
    return {
      ok: false,
      message: "You do not have permission to perform this action.",
    };
  }
  const transition = {
    ...configuredTransition,
    fromStatus,
    toStatus,
    approvalTargets: snapshot.targets.filter(
      (target) =>
        target.transitionId === configuredTransition.id && target.isActive,
    ),
    conditions: snapshot.conditions.filter(
      (condition) =>
        condition.transitionId === configuredTransition.id &&
        condition.isActive,
    ),
  };
  if (!transition.allowedRoles.some((role) => role.key === user.role.key)) {
    return {
      ok: false,
      message: "Your role is not allowed to perform this transition.",
    };
  }

  const conditions = transition.conditions ?? [];
  const conditionDocumentTypeIds = [
    ...new Set(
      conditions.flatMap((condition) =>
        condition.documentTypeId ? [condition.documentTypeId] : [],
      ),
    ),
  ];
  const cleanDocumentTypeIds =
    conditionDocumentTypeIds.length === 0
      ? []
      : (
          await tx.document.findMany({
            where: {
              correspondence: { matterId: matter.id },
              documentTypeId: { in: conditionDocumentTypeIds },
              scanStatus: "CLEAN",
            },
            select: { documentTypeId: true },
          })
        ).map((document) => document.documentTypeId);
  if (!conditionsMatch(conditions, matter, cleanDocumentTypeIds)) {
    return {
      ok: false,
      message: "This transition does not apply to this matter.",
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
  let supportDocumentId: string | null = null;
  if (transition.requiresSupportingDocument) {
    supportDocumentId = input.supportDocumentId ?? input.documentId ?? null;
    if (!supportDocumentId) {
      return {
        ok: false,
        message: "Select a supporting document before submitting completion.",
      };
    }
    const support = await tx.document.findFirst({
      where: {
        id: supportDocumentId,
        correspondence: { matterId: matter.id },
      },
      select: {
        id: true,
        scanStatus: true,
        correspondence: { select: { matterId: true } },
      },
    });
    if (
      !support ||
      !isEligibleSupportingDocument(
        {
          matterId: support.correspondence.matterId,
          scanStatus: support.scanStatus,
        },
        matter.id,
      )
    ) {
      return {
        ok: false,
        message:
          "The supporting document must be a clean document on this matter.",
      };
    }
  }

  const targets = transition.approvalTargets ?? [];
  if (targets.length > 0 && !targetsForUser(targets, workflowUser)) {
    return {
      ok: false,
      message: "You are not a configured approver for this transition.",
    };
  }

  const now = new Date();
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const effect = closedTransitionEffect({
    fromCategory: transition.fromStatus.category,
    toCategory: transition.toStatus.category,
    actionKey,
  });

  let publishedVersionId: string | null = null;
  if (targets.length > 0) {
    publishedVersionId = published.id;
    await tx.workflowApproval.upsert({
      where: {
        matterId_transitionId_configVersionId_userId: {
          matterId: matter.id,
          transitionId: transition.id,
          configVersionId: published.id,
          userId: user.id,
        },
      },
      create: {
        matterId: matter.id,
        transitionId: transition.id,
        configVersionId: published.id,
        userId: user.id,
      },
      update: {},
    });

    const recorded = await tx.workflowApproval.findMany({
      where: {
        matterId: matter.id,
        transitionId: transition.id,
        configVersionId: published.id,
      },
      select: { userId: true },
    });
    const approvalUserIds = recorded.map((approval) => approval.userId);
    const mode = transition.approvalMode ?? "ONE";
    let eligibleUserIds = approvalUserIds;
    if (mode === "ALL") {
      const or: Prisma.UserWhereInput[] = [];
      for (const target of targets) {
        if (target.kind === "SYSTEM_ROLE" && target.systemRoleId) {
          or.push({ roleId: target.systemRoleId });
        } else if (target.kind === "CUSTOM_ROLE" && target.customRoleId) {
          or.push({ customRoleId: target.customRoleId });
        } else if (target.kind === "DEPARTMENT" && target.departmentId) {
          or.push({ departmentId: target.departmentId });
        } else if (target.kind === "USER" && target.userId) {
          or.push({ id: target.userId });
        }
      }
      if (or.length === 0) {
        return {
          ok: false,
          message: "No eligible approvers are configured for this transition.",
        };
      }
      const submitterId = SELF_VERIFY_BLOCKED_ACTIONS.has(actionKey)
        ? (matter.workflowEvents?.[0]?.userId ?? "")
        : "";
      eligibleUserIds = (
        await tx.user.findMany({
          where: {
            isActive: true,
            OR: or.map((target) => {
              if ("customRoleId" in target) {
                return {
                  ...target,
                  customRole: { isActive: true },
                };
              }
              if ("departmentId" in target) {
                return {
                  ...target,
                  department: { isActive: true },
                };
              }
              return target;
            }),
            ...(submitterId ? { id: { not: submitterId } } : {}),
          },
          select: {
            id: true,
            roleId: true,
            role: { select: { key: true } },
            departmentId: true,
            customRoleId: true,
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
        })
      )
        .filter((candidate) => {
          const systemRole = snapshot.roles.find(
            (role) => role.id === candidate.roleId,
          );
          if (!systemRole) return false;
          const customRole = snapshot.customRoles.find(
            (role) => role.id === candidate.customRoleId && role.isActive,
          );
          return can(
            {
              role: {
                key: candidate.role.key,
                permissions: [
                  ...systemRole.permissions,
                  ...(customRole?.permissions ?? []),
                ],
              },
              scopeGrants: [
                ...candidate.scopeGrants,
                ...(customRole?.scopeGrants ?? []),
              ],
            },
            actionKey,
            scope,
          );
        })
        .map((candidate) => candidate.id);
      if (eligibleUserIds.length === 0) {
        return {
          ok: false,
          message: "No eligible approvers are configured for this transition.",
        };
      }
    }
    const evaluation = evaluateApprovals(
      mode,
      eligibleUserIds,
      approvalUserIds,
    );
    if (!evaluation.satisfied) {
      await logAudit(tx, {
        userId: user.id,
        action: "workflow.approval",
        entityType: "Matter",
        entityId: matter.id,
        meta: {
          actionKey,
          transitionId: transition.id,
          approvalsRemaining: evaluation.remaining,
          configVersionId: published.id,
        },
      });
      return {
        ok: true,
        toStatusId: transition.toStatus.id,
        toStatusName: transition.toStatus.name,
        pending: true,
        approvalsRemaining: evaluation.remaining,
      };
    }
  }

  // Compare-and-increment optimistic lock. A zero count means another writer
  // won the race; the caller re-reads and validates the whole transition again.
  const claimed = await tx.matter.updateMany({
    where: { id: matter.id, version: matter.version },
    data: {
      statusId: transition.toStatus.id,
      version: { increment: 1 },
      updatedBy: user.id,
      ...(effect.closedAt === "set" ? { closedAt: now } : {}),
      ...(effect.closedAt === "clear" ? { closedAt: null } : {}),
      ...(effect.resetAgeing ? { ageingStartDate: todayUtc } : {}),
    },
  });
  if (claimed.count !== 1) return "retry";

  if (publishedVersionId) {
    // Approvals belong to one transition cycle; the next cycle starts clean.
    await tx.workflowApproval.deleteMany({
      where: { matterId: matter.id, transitionId: transition.id },
    });
  }

  await tx.workflowEvent.create({
    data: {
      matterId: matter.id,
      fromStatusId: matter.statusId,
      toStatusId: transition.toStatus.id,
      actionKey,
      remarks: remarks || null,
      documentId: input.documentId ?? null,
      supportDocumentId,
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
    meta: {
      actionKey,
      remarks: remarks || null,
      supportDocumentId,
    },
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
    const outcome = await db.$transaction(
      async (tx): Promise<TransitionResult | "routing"> => {
        for (let attempt = 0; attempt < MAX_LOCK_ATTEMPTS; attempt++) {
          const result = await performTransition(
            tx,
            user,
            matterId,
            actionKey,
            input,
          );
          if (result === "routing") return "routing";
          if (result !== "retry") return result;
        }
        return {
          ok: false,
          message:
            "This matter changed while the transition was being saved. Reload and try again.",
        };
      },
    );
    if (outcome === "routing") {
      return await executeRoutingAction(user, matterId, actionKey, {
        remarks: input.remarks,
        documentId: input.documentId,
        supportDocumentId: input.supportDocumentId,
        taskId: input.taskId,
        stageId: input.stageId,
      });
    }
    return outcome;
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
