import "server-only";

import { Prisma, type Action } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import { can, scopeWhere } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import {
  closedTransitionEffect,
  isEligibleSupportingDocument,
  parsePublishedWorkflowSnapshot,
  userAtPublishedSnapshot,
  type PublishedWorkflowSnapshot,
} from "@/lib/workflow-config";
import {
  activeAssignees,
  evaluateJoin,
  evaluateStageDecisions,
  initialRoutingTasks,
  initialRoutingTokenPlan,
  remapRoutingInstance,
  routingInboundRoutes,
  routingStageById,
  routingStageByKey,
  selectRoutes,
  targetMatchesAssignee,
  type RoutingAssignee,
  type RoutingRoute,
  type RoutingStage,
  type RoutingRouteContext,
  type WorkflowRouting,
} from "@/lib/workflow-routing";
import type {
  TransitionResult,
  WorkflowAction,
  WorkflowSubject,
} from "@/lib/workflow";

const MAX_LOCK_ATTEMPTS = 3;

/** Abort and retry the whole transaction so no partial routing state commits. */
class RetryTransitionError extends Error {}

const REOPEN_ACTIONS: ReadonlySet<Action> = new Set([
  "reopen",
  "reopen_request",
]);

const SELF_VERIFY_BLOCKED_ACTIONS: ReadonlySet<Action> = new Set([
  "verify",
  "approve",
  "close",
]);

export type RoutingTransitionInput = {
  remarks?: string;
  documentId?: string;
  supportDocumentId?: string;
  taskId?: string;
  stageId?: string;
};

type RoutingMatterRow = {
  id: string;
  version: number;
  statusId: string;
  entityId: string;
  projectId: string;
  claimTypeId: string;
  closedAt: Date | null;
  workflowConfigVersionId: string | null;
  status: { name: string; category: "OPEN" | "CLOSED" };
  workflowEvents: { userId: string }[];
};

type SnapshotContext = {
  versionId: string;
  snapshot: PublishedWorkflowSnapshot;
  routing: WorkflowRouting;
};

type TokenRow = {
  id: string;
  stageId: string;
  stageKey: string;
  branchKey: string;
  viaRouteId: string | null;
  splitGroup: string | null;
  splitOrder: number | null;
  status: "ACTIVE" | "WAITING" | "COMPLETED" | "CONSUMED";
};

type DecisionRow = {
  tokenId: string;
  userId: string;
  assigneeId: string | null;
};

function isClosedSubject(matter: WorkflowSubject): boolean {
  return (
    matter.statusCategory === "CLOSED" ||
    (matter.statusCategory === undefined && Boolean(matter.closedAt))
  );
}

function scopeOf(
  matter: Pick<WorkflowSubject, "entityId" | "projectId" | "claimTypeId">,
) {
  return {
    entityId: matter.entityId,
    projectId: matter.projectId,
    claimTypeId: matter.claimTypeId,
  };
}

function candidateOf(user: CurrentUser) {
  return {
    id: user.id,
    roleId: user.role.id,
    customRoleId: user.customRoleId ?? null,
    departmentId: user.departmentId ?? null,
  };
}

async function loadSnapshotContext(
  client: Prisma.TransactionClient,
  matter: { workflowConfigVersionId?: string | null },
  instanceVersionId?: string | null,
): Promise<SnapshotContext | null> {
  const pinnedId = instanceVersionId ?? matter.workflowConfigVersionId;
  const pinned = pinnedId
    ? await client.workflowConfigVersion.findFirst({
        where: {
          id: pinnedId,
          status: "PUBLISHED",
        },
        select: { id: true, snapshot: true },
      })
    : null;
  const row =
    pinned ??
    (await client.workflowConfigVersion.findFirst({
      where: { status: "PUBLISHED" },
      orderBy: { version: "desc" },
      select: { id: true, snapshot: true },
    }));
  if (!row) return null;
  const snapshot = parsePublishedWorkflowSnapshot(row.snapshot);
  if (!snapshot?.routing) return null;
  return {
    versionId: row.id,
    snapshot,
    routing: snapshot.routing,
  };
}

/** Resolve the routing snapshot pinned by a matter (or the latest fallback). */
export async function routingSnapshotForMatter(
  client: Prisma.TransactionClient,
  matter: { workflowConfigVersionId?: string | null },
  instanceVersionId?: string | null,
): Promise<SnapshotContext | null> {
  return loadSnapshotContext(client, matter, instanceVersionId);
}

async function routingContext(
  client: Prisma.TransactionClient,
  matterId: string,
  routing: WorkflowRouting,
): Promise<RoutingRouteContext> {
  const documentTypeIds = [
    ...new Set(
      routing.routes.flatMap((route) => route.condition?.documentTypeIds ?? []),
    ),
  ];
  const cleanDocumentTypeIds =
    documentTypeIds.length === 0
      ? []
      : (
          await client.document.findMany({
            where: {
              correspondence: { matterId },
              documentTypeId: { in: documentTypeIds },
              scanStatus: "CLEAN",
            },
            select: { documentTypeId: true },
          })
        ).map((document) => document.documentTypeId);
  const matter = await client.matter.findFirst({
    where: { id: matterId },
    select: { projectId: true },
  });
  return {
    matter: { projectId: matter?.projectId ?? "" },
    cleanDocumentTypeIds,
  };
}

function assigneeForUser(
  stage: RoutingStage,
  evaluation: ReturnType<typeof evaluateStageDecisions>,
  user: CurrentUser,
): RoutingAssignee | null {
  const candidate = candidateOf(user);
  const assignees = activeAssignees(stage);
  if (assignees.length === 0) return null;
  if (stage.assigneeMode === "SEQUENTIAL") {
    const current = assignees[evaluation.sequenceIndex];
    if (!current || !targetMatchesAssignee(current, candidate)) return null;
    if (evaluation.approvedAssigneeIds.includes(current.id)) return null;
    return current;
  }
  if (evaluation.approvedUserIds.includes(user.id)) return null;
  return (
    assignees.find((assignee) => targetMatchesAssignee(assignee, candidate)) ??
    null
  );
}

function decisionEvaluation(
  stage: RoutingStage,
  decisions: readonly DecisionRow[],
) {
  return evaluateStageDecisions(
    stage,
    decisions.map((decision) => ({
      userId: decision.userId,
      assigneeId: decision.assigneeId,
    })),
  );
}

type RoutingTask = {
  stage: RoutingStage;
  token: TokenRow | null;
  branchKey: string;
  evaluation: ReturnType<typeof evaluateStageDecisions>;
  syntheticReopen?: boolean;
};

function routingTasksForToken(
  routing: WorkflowRouting,
  token: TokenRow,
  decisions: readonly DecisionRow[],
): RoutingTask | null {
  if (token.status !== "ACTIVE") return null;
  const stage = routingStageById(routing, token.stageId);
  if (!stage || stage.kind !== "TASK" || !stage.isActive) return null;
  const tokenDecisions = decisions.filter(
    (decision) => decision.tokenId === token.id,
  );
  return {
    stage,
    token,
    branchKey: token.branchKey,
    evaluation: decisionEvaluation(stage, tokenDecisions),
  };
}

function pendingTasksForMatter(
  routing: WorkflowRouting,
  context: RoutingRouteContext,
): RoutingTask[] {
  return initialRoutingTasks(routing, context).flatMap((task) => {
    const stage = routingStageById(routing, task.stageId);
    if (!stage || stage.kind !== "TASK" || !stage.isActive) return [];
    return [
      {
        stage,
        token: null,
        branchKey: task.branchKey,
        evaluation: decisionEvaluation(stage, []),
      },
    ];
  });
}

/**
 * A completed routing instance has no active tokens, but a closed matter must
 * still be able to run a configured reopen/reopen-request task. Synthesize
 * those actions from closed-status task stages; execution creates the token.
 */
function reopenTasksForMatter(
  routing: WorkflowRouting,
  matter: WorkflowSubject,
): RoutingTask[] {
  return routing.stages.flatMap((stage) => {
    if (
      !stage.isActive ||
      stage.kind !== "TASK" ||
      !stage.actionKey ||
      !REOPEN_ACTIONS.has(stage.actionKey)
    ) {
      return [];
    }
    // Only the closed status the matter is actually in may offer reopen.
    if (stage.statusId !== matter.statusId) return [];
    return [
      {
        stage,
        token: null,
        branchKey: `reopen/${stage.id}`,
        evaluation: evaluateStageDecisions(stage, []),
        syntheticReopen: true,
      },
    ];
  });
}

function taskIdFor(task: RoutingTask): string {
  if (task.syntheticReopen) return `reopen:${task.stage.id}`;
  return task.token
    ? task.token.id
    : `pending:${task.stage.id}:${task.branchKey}`;
}

function actionForTask(
  task: RoutingTask,
  user: CurrentUser,
  lastSubmitUserId: string | null,
  closed: boolean,
): WorkflowAction | null {
  const stage = task.stage;
  const actionKey = stage.actionKey;
  if (!actionKey) return null;
  if (closed && !REOPEN_ACTIONS.has(actionKey)) return null;
  if (
    lastSubmitUserId === user.id &&
    SELF_VERIFY_BLOCKED_ACTIONS.has(actionKey)
  ) {
    return null;
  }
  const assignee = assigneeForUser(stage, task.evaluation, user);
  if (!assignee) return null;
  return {
    actionKey,
    label: stage.name,
    requiresRemarks: stage.requiresRemarks,
    requiresClosureDocument: stage.requiresClosureDocument,
    ...(stage.requiresSupportingDocument
      ? { requiresSupportingDocument: true }
      : {}),
    taskId: taskIdFor(task),
    stageId: stage.id,
    stageName: stage.name,
    assigneeMode: stage.assigneeMode,
    approvalProgress: {
      approved: task.evaluation.approvedCount,
      required: task.evaluation.required,
    },
    approvalsRemaining: task.evaluation.remaining,
  };
}

/** Dynamic tasks for a routed matter, or null when the snapshot is legacy. */
export async function getRoutingActions(
  user: CurrentUser,
  matter: WorkflowSubject,
): Promise<WorkflowAction[] | null> {
  const { db } = await import("@/lib/db");
  // The legacy unit harness does not model routing tables; absence means no
  // instance, which is also the real state before the first task.
  const instance =
    (await db.workflowInstance?.findUnique({
      where: { matterId: matter.id },
      include: { tokens: true, decisions: true },
    })) ?? null;
  const context = await loadSnapshotContext(
    db,
    matter,
    instance?.configVersionId,
  );
  if (!context) return null;
  const workflowUser = userAtPublishedSnapshot(user, context.snapshot);
  const routeContext = await routingContext(db, matter.id, context.routing);
  const lastSubmit = await db.workflowEvent.findFirst({
    where: { matterId: matter.id, actionKey: "submit" },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    select: { userId: true },
  });
  const closed = isClosedSubject(matter);
  const activeTasks = instance
    ? instance.tokens.flatMap((token) => {
        const task = routingTasksForToken(
          context.routing,
          token as TokenRow,
          instance.decisions as DecisionRow[],
        );
        return task ? [task] : [];
      })
    : pendingTasksForMatter(context.routing, routeContext);
  const syntheticReopenTasks = closed
    ? reopenTasksForMatter(context.routing, matter)
    : [];
  const tasks =
    closed && syntheticReopenTasks.length > 0
      ? syntheticReopenTasks
      : activeTasks;
  const scope = scopeOf(matter);
  return tasks.flatMap((task) => {
    const action = actionForTask(
      task,
      workflowUser,
      lastSubmit?.userId ?? null,
      closed,
    );
    if (!action) return [];
    if (!can(workflowUser, action.actionKey, scope)) return [];
    return [action];
  });
}

type AdvanceState = {
  instanceId: string;
  matterId: string;
  configVersionId: string;
  routing: WorkflowRouting;
  snapshot: PublishedWorkflowSnapshot;
  context: RoutingRouteContext;
  userId: string;
  now: Date;
};

async function createToken(
  tx: Prisma.TransactionClient,
  instanceId: string,
  stage: RoutingStage,
  branchKey: string,
  viaRouteId: string | null,
  status: "ACTIVE" | "WAITING" | "COMPLETED" | "CONSUMED",
  split?: { group: string; order: number },
) {
  return tx.workflowToken.create({
    data: {
      instanceId,
      stageId: stage.id,
      stageKey: stage.key,
      branchKey,
      viaRouteId,
      splitGroup: split?.group ?? null,
      splitOrder: split?.order ?? null,
      status,
    },
  });
}

async function routingEvent(
  tx: Prisma.TransactionClient,
  state: AdvanceState,
  action: string,
  stageId: string | null,
  routeId: string | null,
  meta?: Prisma.InputJsonValue,
) {
  await tx.workflowRoutingEvent.create({
    data: {
      matterId: state.matterId,
      instanceId: state.instanceId,
      stageId,
      routeId,
      action,
      userId: state.userId,
      ...(meta ? { meta } : {}),
    },
  });
}

async function activateSequentialSibling(
  tx: Prisma.TransactionClient,
  state: AdvanceState,
  splitGroup: string,
): Promise<string | null> {
  const next = await tx.workflowToken.findFirst({
    where: {
      instanceId: state.instanceId,
      splitGroup,
      status: "WAITING",
    },
    orderBy: [{ splitOrder: "asc" }, { createdAt: "asc" }],
  });
  if (!next) return null;
  await tx.workflowToken.update({
    where: { id: next.id },
    data: { status: "ACTIVE" },
  });
  await routingEvent(
    tx,
    state,
    "branch_activated",
    next.stageId,
    next.viaRouteId,
  );
  const stage = routingStageById(state.routing, next.stageId);
  return stage?.statusId ?? null;
}

async function projectInstanceStatus(
  tx: Prisma.TransactionClient,
  state: AdvanceState,
): Promise<void> {
  const active = await tx.workflowToken.count({
    where: {
      instanceId: state.instanceId,
      status: { in: ["ACTIVE", "WAITING"] },
    },
  });
  if (active === 0) {
    await tx.workflowInstance.update({
      where: { id: state.instanceId },
      data: { status: "COMPLETED", completedAt: state.now },
    });
  } else {
    await tx.workflowInstance.updateMany({
      where: { id: state.instanceId, status: "COMPLETED" },
      data: { status: "ACTIVE", completedAt: null },
    });
  }
}

async function enterStage(
  tx: Prisma.TransactionClient,
  state: AdvanceState,
  fromStage: RoutingStage,
  route: RoutingRoute,
  branchKey: string,
  splitGroup?: string,
): Promise<string | null> {
  const target = routingStageById(state.routing, route.toStageId);
  if (!target || !target.isActive) {
    throw new Error("The workflow routing target is unavailable.");
  }
  if (target.kind === "END") {
    await createToken(
      tx,
      state.instanceId,
      target,
      branchKey,
      route.id,
      "COMPLETED",
    );
    await routingEvent(tx, state, "stage_entered", target.id, route.id);
    if (splitGroup) await activateSequentialSibling(tx, state, splitGroup);
    // Do not project a closed status while another branch is still runnable;
    // the final branch's END closes the matter.
    const remaining = await tx.workflowToken.count({
      where: {
        instanceId: state.instanceId,
        status: { in: ["ACTIVE", "WAITING"] },
      },
    });
    return remaining > 0 ? null : (target.statusId ?? null);
  }

  if (target.kind === "JOIN") {
    await createToken(
      tx,
      state.instanceId,
      target,
      branchKey,
      route.id,
      "COMPLETED",
    );
    await routingEvent(tx, state, "join_arrived", target.id, route.id);
    if (splitGroup) await activateSequentialSibling(tx, state, splitGroup);
    const alreadyAdvanced = await tx.workflowToken.count({
      where: {
        instanceId: state.instanceId,
        stageId: target.id,
        status: "CONSUMED",
      },
    });
    if (alreadyAdvanced > 0) {
      await tx.workflowToken.updateMany({
        where: {
          instanceId: state.instanceId,
          stageId: target.id,
          status: "COMPLETED",
        },
        data: { status: "CONSUMED" },
      });
      return target.statusId ?? null;
    }
    const arrived = await tx.workflowToken.findMany({
      where: {
        instanceId: state.instanceId,
        stageId: target.id,
        status: "COMPLETED",
      },
      select: { viaRouteId: true },
    });
    const evaluation = evaluateJoin(
      target.joinMode ?? "ALL",
      target.quorum,
      routingInboundRoutes(state.routing, target.id).map((item) => item.id),
      arrived
        .map((token) => token.viaRouteId)
        .filter((value): value is string => Boolean(value)),
    );
    if (!evaluation.satisfied) return target.statusId ?? null;
    await tx.workflowToken.updateMany({
      where: {
        instanceId: state.instanceId,
        stageId: target.id,
        status: "COMPLETED",
      },
      data: { status: "CONSUMED" },
    });
    const outgoing = selectRoutes(state.routing, target.id, state.context);
    if (outgoing.length === 0) return target.statusId ?? null;
    return enterStage(
      tx,
      state,
      target,
      outgoing[0]!,
      `${branchKey}/join:${target.id}`,
    );
  }

  if (target.kind === "SPLIT") {
    await createToken(
      tx,
      state.instanceId,
      target,
      branchKey,
      route.id,
      "COMPLETED",
    );
    await routingEvent(tx, state, "split_entered", target.id, route.id);
    const routes = selectRoutes(state.routing, target.id, state.context);
    if (routes.length === 0) {
      throw new Error("The split stage has no matching route.");
    }
    const kind = routes[0]!.kind;
    const group = `${branchKey}/${target.id}`;
    if (kind === "SEQUENTIAL") {
      for (const [index, branch] of routes.entries()) {
        if (index === 0) continue;
        const branchTarget = routingStageById(state.routing, branch.toStageId);
        if (!branchTarget) continue;
        await createToken(
          tx,
          state.instanceId,
          branchTarget,
          `${branchKey}/${branch.id}`,
          branch.id,
          "WAITING",
          { group, order: index },
        );
      }
      return enterStage(
        tx,
        state,
        target,
        routes[0]!,
        `${branchKey}/${routes[0]!.id}`,
        group,
      );
    }
    let projection: string | null = target.statusId ?? null;
    for (const branch of routes) {
      const branchProjection = await enterStage(
        tx,
        state,
        target,
        branch,
        `${branchKey}/${branch.id}`,
        splitGroup,
      );
      projection = branchProjection ?? projection;
    }
    return projection;
  }

  if (target.kind === "START") {
    await createToken(
      tx,
      state.instanceId,
      target,
      branchKey,
      route.id,
      "COMPLETED",
    );
    const outgoing = selectRoutes(state.routing, target.id, state.context);
    if (outgoing.length === 0) return target.statusId ?? null;
    return enterStage(tx, state, target, outgoing[0]!, branchKey, splitGroup);
  }

  await createToken(
    tx,
    state.instanceId,
    target,
    branchKey,
    route.id,
    "ACTIVE",
    splitGroup ? { group: splitGroup, order: 0 } : undefined,
  );
  await routingEvent(tx, state, "stage_entered", target.id, route.id);
  return target.statusId ?? null;
}

async function advanceAfterTask(
  tx: Prisma.TransactionClient,
  state: AdvanceState,
  stage: RoutingStage,
  token: TokenRow,
): Promise<string | null> {
  const outgoing = selectRoutes(state.routing, stage.id, state.context);
  if (outgoing.length === 0) {
    throw new Error("No matching workflow route is available from this task.");
  }
  return enterStage(
    tx,
    state,
    stage,
    outgoing[0]!,
    token.branchKey,
    token.splitGroup ?? undefined,
  );
}

function validateDocuments(
  tx: Prisma.TransactionClient,
  matterId: string,
  input: RoutingTransitionInput,
  stage: RoutingStage,
): Promise<string | null> {
  return (async () => {
    if (stage.requiresClosureDocument) {
      if (!input.documentId) {
        return "Select a closure document before completing this task.";
      }
      const document = await tx.document.findFirst({
        where: {
          id: input.documentId,
          correspondence: { matterId },
          documentType: { isClosureDocument: true },
        },
        select: { id: true },
      });
      if (!document) {
        return "The selected document is not a closure document on this matter.";
      }
    }
    if (stage.requiresSupportingDocument) {
      const supportDocumentId = input.supportDocumentId ?? input.documentId;
      if (!supportDocumentId) {
        return "Select a supporting document before submitting completion.";
      }
      const support = await tx.document.findFirst({
        where: {
          id: supportDocumentId,
          correspondence: { matterId },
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
          matterId,
        )
      ) {
        return "The supporting document must be a clean document on this matter.";
      }
    }
    return null;
  })();
}

async function performRoutingStep(
  tx: Prisma.TransactionClient,
  user: CurrentUser,
  matterId: string,
  actionKey: Action,
  input: RoutingTransitionInput,
): Promise<TransitionResult> {
  const matter = (await tx.matter.findFirst({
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
  })) as unknown as RoutingMatterRow | null;
  if (!matter) {
    return {
      ok: false,
      message: "Matter not found or outside your assigned scope.",
    };
  }
  const lastSubmitUserId = matter.workflowEvents[0]?.userId ?? null;
  if (
    SELF_VERIFY_BLOCKED_ACTIONS.has(actionKey) &&
    lastSubmitUserId === user.id
  ) {
    return {
      ok: false,
      message: "The submitter cannot verify, approve or close this claim.",
    };
  }
  if (matter.status.category === "CLOSED" && !REOPEN_ACTIONS.has(actionKey)) {
    return {
      ok: false,
      message: "Closed matters are read-only. Request a reopen first.",
    };
  }

  let instance = await tx.workflowInstance.findUnique({
    where: { matterId: matter.id },
    include: { tokens: true, decisions: true },
  });
  const snapshotContext = await loadSnapshotContext(
    tx,
    matter,
    instance?.configVersionId,
  );
  if (!snapshotContext) {
    return {
      ok: false,
      message: "No published dynamic workflow is available for this matter.",
    };
  }
  const { routing, snapshot, versionId } = snapshotContext;
  const workflowUser = userAtPublishedSnapshot(user, snapshot);
  const scope = scopeOf(matter);
  const context = await routingContext(tx, matter.id, routing);

  const hadInstance = Boolean(instance);
  if (!instance) {
    const initial = initialRoutingTokenPlan(routing, context);
    if (!initial.some((token) => token.status === "ACTIVE")) {
      return {
        ok: false,
        message: "This workflow has no runnable task at its entry stage.",
      };
    }
    try {
      instance = await tx.workflowInstance.create({
        data: {
          matterId: matter.id,
          configVersionId: versionId,
          entryStageId: routing.entryStageId,
          tokens: {
            create: initial.map((token) => {
              const taskStage = routingStageById(routing, token.stageId);
              return {
                stageId: token.stageId,
                stageKey: taskStage?.key ?? token.stageId,
                branchKey: token.branchKey,
                viaRouteId: token.viaRouteId || null,
                splitGroup: token.splitGroup ?? null,
                splitOrder: token.splitOrder ?? null,
                status: token.status,
              };
            }),
          },
        },
        include: { tokens: true, decisions: true },
      });
      // Pin the matter as soon as the instance exists, so a pending approval
      // cannot silently follow a later publish.
      await tx.matter.update({
        where: { id: matter.id },
        data: { workflowConfigVersionId: versionId },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        instance = await tx.workflowInstance.findUniqueOrThrow({
          where: { matterId: matter.id },
          include: { tokens: true, decisions: true },
        });
      } else {
        throw error;
      }
    }
  }
  if (!instance) {
    return {
      ok: false,
      message: "The workflow instance could not be created. Please try again.",
    };
  }

  const requestedTaskId = input.taskId?.trim() ?? "";
  const requestedStageId = input.stageId?.trim() ?? "";
  // A completed instance has no active token. A configured reopen task is
  // materialized on demand so closed routed matters remain reopenable.
  const reopenStageId = requestedTaskId.startsWith("reopen:")
    ? requestedTaskId.slice("reopen:".length)
    : REOPEN_ACTIONS.has(actionKey) && matter.status.category === "CLOSED"
      ? requestedStageId
      : "";
  if (reopenStageId) {
    const reopenStage = routingStageById(routing, reopenStageId);
    if (
      !reopenStage ||
      reopenStage.kind !== "TASK" ||
      !reopenStage.actionKey ||
      !REOPEN_ACTIONS.has(reopenStage.actionKey)
    ) {
      return { ok: false, message: "That reopen task is not configured." };
    }
    const existing = instance.tokens.find(
      (token) => token.stageId === reopenStage.id && token.status === "ACTIVE",
    );
    if (!existing) {
      const createdToken = await tx.workflowToken.create({
        data: {
          instanceId: instance.id,
          stageId: reopenStage.id,
          stageKey: reopenStage.key,
          branchKey: `reopen/${reopenStage.id}`,
          status: "ACTIVE",
        },
      });
      instance.tokens = [...instance.tokens, createdToken];
    }
  }

  const tasks = instance.tokens.flatMap((token) => {
    const task = routingTasksForToken(
      routing,
      token as TokenRow,
      instance!.decisions as DecisionRow[],
    );
    return task ? [task] : [];
  });
  let task: RoutingTask | undefined;
  if (requestedTaskId.startsWith("reopen:")) {
    task = tasks.find((candidate) => candidate.stage.id === reopenStageId);
    if (!task) {
      return {
        ok: false,
        message: "That reopen task is not active on this matter.",
      };
    }
  } else if (requestedTaskId && !requestedTaskId.startsWith("pending:")) {
    task = tasks.find((candidate) => candidate.token?.id === requestedTaskId);
    if (!task) {
      return {
        ok: false,
        message: "That workflow task is not active on this matter.",
      };
    }
  } else if (requestedTaskId && !hadInstance) {
    // The first submission carries the deterministic pending id shown before
    // the instance existed; resolve it against the freshly created token.
    task = tasks.find(
      (candidate) =>
        candidate.stage.id === requestedStageId &&
        candidate.stage.actionKey === actionKey,
    );
    if (!task) {
      return {
        ok: false,
        message: "That workflow task is not active on this matter.",
      };
    }
  } else {
    const actionable = tasks.filter(
      (candidate) =>
        candidate.stage.actionKey === actionKey &&
        (!requestedStageId || candidate.stage.id === requestedStageId) &&
        assigneeForUser(candidate.stage, candidate.evaluation, workflowUser),
    );
    if (actionable.length !== 1) {
      if (actionable.length === 0) {
        // A repeated submission is idempotent: the unique decision already
        // exists, so report the remaining count instead of writing again.
        const alreadyApproved = tasks.find(
          (candidate) =>
            candidate.stage.actionKey === actionKey &&
            (!requestedStageId || candidate.stage.id === requestedStageId) &&
            candidate.evaluation.approvedUserIds.includes(workflowUser.id) &&
            !candidate.evaluation.satisfied,
        );
        if (alreadyApproved) {
          return {
            ok: true,
            toStatusId: matter.statusId,
            toStatusName: matter.status.name,
            pending: true,
            approvalsRemaining: alreadyApproved.evaluation.remaining,
          };
        }
      }
      return {
        ok: false,
        message:
          actionable.length === 0
            ? "You do not have an active task for this action."
            : "Select the workflow task you are acting on.",
      };
    }
    task = actionable[0];
  }
  if (!task || !task.token) {
    return { ok: false, message: "That workflow task is not active." };
  }
  if (requestedStageId && requestedStageId !== task.stage.id) {
    return {
      ok: false,
      message: "The workflow stage does not match the selected task.",
    };
  }
  const stage = task.stage;
  if (stage.actionKey !== actionKey) {
    return {
      ok: false,
      message: "That action does not belong to the selected workflow task.",
    };
  }
  if (!can(workflowUser, actionKey, scope)) {
    return {
      ok: false,
      message: "You do not have permission to perform this action.",
    };
  }
  if (
    task.evaluation.approvedUserIds.includes(workflowUser.id) &&
    !task.evaluation.satisfied
  ) {
    const status = stage.statusId
      ? snapshot.statuses.find((item) => item.id === stage.statusId)
      : undefined;
    return {
      ok: true,
      toStatusId: stage.statusId ?? matter.statusId,
      toStatusName: status?.name ?? matter.status.name,
      pending: true,
      approvalsRemaining: task.evaluation.remaining,
    };
  }
  const assignee = assigneeForUser(stage, task.evaluation, workflowUser);
  if (!assignee) {
    return {
      ok: false,
      message: "You are not an active assignee for this workflow task.",
    };
  }
  const remarks = input.remarks?.trim() ?? "";
  if (stage.requiresRemarks && !remarks) {
    return { ok: false, message: "Remarks are required for this transition." };
  }
  const documentError = await validateDocuments(tx, matter.id, input, stage);
  if (documentError) return { ok: false, message: documentError };
  const supportDocumentId = stage.requiresSupportingDocument
    ? (input.supportDocumentId ?? input.documentId ?? null)
    : null;

  const token = task.token;
  let created = true;
  try {
    await tx.workflowStageDecision.create({
      data: {
        instanceId: instance.id,
        tokenId: token.id,
        stageId: stage.id,
        stageKey: stage.key,
        userId: user.id,
        assigneeId: assignee.id,
        actionKey,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      created = false;
    } else {
      throw error;
    }
  }
  const decisions = await tx.workflowStageDecision.findMany({
    where: { tokenId: token.id },
    select: { tokenId: true, userId: true, assigneeId: true },
  });
  const evaluation = decisionEvaluation(stage, decisions);
  const now = new Date();
  const advanceState: AdvanceState = {
    instanceId: instance.id,
    matterId: matter.id,
    configVersionId: versionId,
    routing,
    snapshot,
    context,
    userId: user.id,
    now,
  };

  if (!evaluation.satisfied) {
    if (created) {
      await routingEvent(tx, advanceState, "decision", stage.id, null, {
        actionKey,
        assigneeId: assignee.id,
        remaining: evaluation.remaining,
      });
      await logAudit(tx, {
        userId: user.id,
        action: "workflow.task_decision",
        entityType: "Matter",
        entityId: matter.id,
        meta: {
          actionKey,
          stageId: stage.id,
          taskId: token.id,
          approvalsRemaining: evaluation.remaining,
          configVersionId: versionId,
        },
      });
    }
    const status = stage.statusId
      ? snapshot.statuses.find((item) => item.id === stage.statusId)
      : undefined;
    return {
      ok: true,
      toStatusId: stage.statusId ?? matter.statusId,
      toStatusName: status?.name ?? matter.status.name,
      pending: true,
      approvalsRemaining: evaluation.remaining,
    };
  }

  const claimed = await tx.workflowToken.updateMany({
    where: { id: token.id, status: "ACTIVE" },
    data: { status: "COMPLETED" },
  });
  if (claimed.count !== 1) throw new RetryTransitionError();
  await routingEvent(tx, advanceState, "stage_completed", stage.id, null, {
    actionKey,
    assigneeId: assignee.id,
  });

  const projection = await advanceAfterTask(
    tx,
    advanceState,
    stage,
    token as TokenRow,
  );
  const targetStatusId = projection ?? matter.statusId;
  const targetStatus =
    snapshot.statuses.find((item) => item.id === targetStatusId) ??
    (targetStatusId === matter.statusId ? matter.status : undefined);
  const effect = closedTransitionEffect({
    fromCategory: matter.status.category,
    toCategory: targetStatus?.category ?? matter.status.category,
    actionKey,
  });
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const updated = await tx.matter.updateMany({
    where: { id: matter.id, version: matter.version },
    data: {
      statusId: targetStatusId,
      version: { increment: 1 },
      updatedBy: user.id,
      workflowConfigVersionId: versionId,
      ...(effect.closedAt === "set" ? { closedAt: now } : {}),
      ...(effect.closedAt === "clear" ? { closedAt: null } : {}),
      ...(effect.resetAgeing ? { ageingStartDate: todayUtc } : {}),
    },
  });
  if (updated.count !== 1) throw new RetryTransitionError();

  await tx.workflowEvent.create({
    data: {
      matterId: matter.id,
      fromStatusId: matter.statusId,
      toStatusId: targetStatusId,
      actionKey,
      remarks: remarks || null,
      documentId: input.documentId || null,
      supportDocumentId,
      userId: user.id,
      fromStatusName: matter.status.name,
      toStatusName: targetStatus?.name ?? matter.status.name,
    },
  });
  await logAudit(tx, {
    userId: user.id,
    action: "workflow.transition",
    entityType: "Matter",
    entityId: matter.id,
    before: { statusId: matter.statusId },
    after: {
      statusId: targetStatusId,
      statusName: targetStatus?.name ?? matter.status.name,
    },
    meta: {
      actionKey,
      remarks: remarks || null,
      supportDocumentId,
      routing: true,
      stageId: stage.id,
      taskId: token.id,
      configVersionId: versionId,
    },
  });

  await projectInstanceStatus(tx, advanceState);
  return {
    ok: true,
    toStatusId: targetStatusId,
    toStatusName: targetStatus?.name ?? matter.status.name,
  };
}

/** Execute one task-aware routing step; never throws on DB errors. */
export async function executeRoutingAction(
  user: CurrentUser,
  matterId: string,
  actionKey: Action,
  input: RoutingTransitionInput = {},
): Promise<TransitionResult> {
  try {
    const { db } = await import("@/lib/db");
    for (let attempt = 0; attempt < MAX_LOCK_ATTEMPTS; attempt++) {
      try {
        return await db.$transaction((tx) =>
          performRoutingStep(tx, user, matterId, actionKey, input),
        );
      } catch (error) {
        if (!(error instanceof RetryTransitionError)) throw error;
      }
    }
    return {
      ok: false,
      message:
        "This matter changed while the task was being saved. Reload and try again.",
    };
  } catch {
    return {
      ok: false,
      message: "The workflow task could not be saved. Please try again.",
    };
  }
}

export type RoutingMigrationResult = {
  migrated: number;
  restarted: number;
};

/**
 * Move active routed matters to a newly published version. Tokens are remapped
 * by stable stage key; a deleted stage restarts the instance deterministically
 * and is recorded in audit and routing history.
 */
export async function migrateActiveRoutingMatters(
  tx: Prisma.TransactionClient,
  previousVersionId: string | null,
  nextVersionId: string,
  nextRouting: WorkflowRouting | null,
  actorId: string,
): Promise<RoutingMigrationResult> {
  if (!nextRouting) return { migrated: 0, restarted: 0 };
  const matters = await tx.matter.findMany({
    where: previousVersionId
      ? {
          OR: [
            { workflowConfigVersionId: previousVersionId },
            {
              routingInstance: {
                is: { configVersionId: previousVersionId },
              },
            },
          ],
        }
      : { routingInstance: { isNot: null } },
    select: {
      id: true,
      status: { select: { category: true } },
      routingInstance: { include: { tokens: true } },
    },
  });
  let migrated = 0;
  let restarted = 0;
  for (const matter of matters) {
    if (matter.status.category === "CLOSED") continue;
    const instance = matter.routingInstance;
    if (!instance) {
      await tx.matter.update({
        where: { id: matter.id },
        data: { workflowConfigVersionId: nextVersionId },
      });
      migrated += 1;
      continue;
    }
    if (instance.status === "COMPLETED") continue;
    const activeTokens = instance.tokens.filter(
      (token) => token.status === "ACTIVE" || token.status === "WAITING",
    );
    const remapped = remapRoutingInstance(
      {
        version: 1,
        entryStageId: instance.entryStageId,
        stages: [],
        routes: [],
      },
      nextRouting,
      activeTokens.map((token) => ({
        stageId: token.stageId,
        stageKey: token.stageKey,
        branchKey: token.branchKey,
        status: token.status,
        splitGroup: token.splitGroup,
        splitOrder: token.splitOrder,
      })),
    );
    await tx.matter.update({
      where: { id: matter.id },
      data: { workflowConfigVersionId: nextVersionId },
    });
    await tx.workflowInstance.update({
      where: { id: instance.id },
      data: {
        configVersionId: nextVersionId,
        entryStageId: nextRouting.entryStageId,
        ...(remapped.restarted
          ? { status: remapped.tokens.length > 0 ? "ACTIVE" : "COMPLETED" }
          : {}),
        ...(remapped.tokens.length === 0 && remapped.restarted
          ? { completedAt: new Date() }
          : {}),
      },
    });
    if (remapped.restarted) {
      restarted += 1;
      await tx.workflowToken.updateMany({
        where: {
          instanceId: instance.id,
          status: { in: ["ACTIVE", "WAITING"] },
        },
        data: { status: "CONSUMED" },
      });
      for (const token of remapped.tokens) {
        const stage = routingStageByKey(nextRouting, token.stageKey);
        if (!stage) continue;
        await tx.workflowToken.create({
          data: {
            instanceId: instance.id,
            stageId: stage.id,
            stageKey: stage.key,
            branchKey: token.branchKey,
            splitGroup: token.splitGroup ?? null,
            splitOrder: token.splitOrder ?? null,
            status: token.status,
          },
        });
      }
    } else {
      for (const [index, token] of activeTokens.entries()) {
        const mapped = remapped.tokens[index];
        if (!mapped) continue;
        await tx.workflowToken.update({
          where: { id: token.id },
          data: { stageId: mapped.stageId, stageKey: mapped.stageKey },
        });
      }
      migrated += 1;
    }
    await tx.workflowRoutingEvent.create({
      data: {
        matterId: matter.id,
        instanceId: instance.id,
        action: "migrated",
        userId: actorId,
        meta: {
          fromVersionId: previousVersionId,
          toVersionId: nextVersionId,
          restarted: remapped.restarted,
        },
      },
    });
    await logAudit(tx, {
      userId: actorId,
      action: "workflow.routing_migrated",
      entityType: "Matter",
      entityId: matter.id,
      meta: {
        fromVersionId: previousVersionId,
        toVersionId: nextVersionId,
        restarted: remapped.restarted,
      },
    });
  }
  return { migrated, restarted };
}
