import { z } from "zod";
import type { Action, StatusCategory } from "@/generated/prisma/client";

/**
 * Pure dynamic workflow routing model. Nothing here touches the database or
 * authorization, so the same rules run in the admin editor, the runtime engine
 * and unit tests. The legacy StatusTransition matrix remains a separate,
 * backwards-compatible engine.
 */

/** Runtime mirror of the Action enum; workflow-config re-exports this list. */
export const ACTION_VALUES = [
  "view",
  "create",
  "edit",
  "upload",
  "download",
  "submit",
  "verify",
  "approve",
  "close",
  "reopen",
  "reopen_request",
  "export",
  "view_audit",
  "configure",
] as const satisfies readonly Action[];

export const STAGE_KINDS = ["START", "TASK", "SPLIT", "JOIN", "END"] as const;
export const ROUTE_KINDS = ["SEQUENTIAL", "PARALLEL", "EXCLUSIVE"] as const;
export const ASSIGNEE_KINDS = [
  "SYSTEM_ROLE",
  "CUSTOM_ROLE",
  "DEPARTMENT",
  "USER",
] as const;
export const JOIN_MODES = ["ALL", "ANY", "QUORUM"] as const;
export const ASSIGNEE_MODES = ["SEQUENTIAL", "PARALLEL"] as const;
export const REOPEN_ACTIONS = ["reopen", "reopen_request"] as const;

export type RoutingStageKind = (typeof STAGE_KINDS)[number];
export type RoutingRouteKind = (typeof ROUTE_KINDS)[number];
export type RoutingAssigneeKind = (typeof ASSIGNEE_KINDS)[number];
export type RoutingJoinMode = (typeof JOIN_MODES)[number];
export type RoutingAssigneeMode = (typeof ASSIGNEE_MODES)[number];

const identifier = z.string().trim().min(1).max(160);
const optionalIdentifier = identifier.nullable().optional();

export const routingAssigneeSchema = z
  .object({
    id: identifier,
    kind: z.enum(ASSIGNEE_KINDS),
    systemRoleId: optionalIdentifier,
    customRoleId: optionalIdentifier,
    departmentId: optionalIdentifier,
    userId: optionalIdentifier,
    order: z.number().int().min(0).max(10_000).default(0),
    isActive: z.boolean().default(true),
  })
  .superRefine((assignee, context) => {
    const selected = [
      assignee.systemRoleId,
      assignee.customRoleId,
      assignee.departmentId,
      assignee.userId,
    ].filter(Boolean);
    if (selected.length !== 1) {
      context.addIssue({
        code: "custom",
        path: ["target"],
        message: "An assignee needs exactly one selected target.",
      });
    }
    const matchesKind =
      (assignee.kind === "SYSTEM_ROLE" && Boolean(assignee.systemRoleId)) ||
      (assignee.kind === "CUSTOM_ROLE" && Boolean(assignee.customRoleId)) ||
      (assignee.kind === "DEPARTMENT" && Boolean(assignee.departmentId)) ||
      (assignee.kind === "USER" && Boolean(assignee.userId));
    if (!matchesKind) {
      context.addIssue({
        code: "custom",
        path: ["kind"],
        message: "The assignee kind must match its selected target.",
      });
    }
  });

export type RoutingAssignee = z.infer<typeof routingAssigneeSchema>;

export const routingRouteConditionSchema = z
  .object({
    projectIds: z.array(identifier).default([]),
    documentTypeIds: z.array(identifier).default([]),
  })
  .nullable()
  .optional();

export const routingRouteSchema = z.object({
  id: identifier,
  fromStageId: identifier,
  toStageId: identifier,
  kind: z.enum(ROUTE_KINDS),
  order: z.number().int().min(0).max(10_000).default(0),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
  condition: routingRouteConditionSchema,
});

export type RoutingRoute = z.infer<typeof routingRouteSchema>;

export const routingStageSchema = z
  .object({
    id: identifier,
    key: identifier,
    kind: z.enum(STAGE_KINDS),
    name: z.string().trim().min(1).max(200),
    statusId: optionalIdentifier,
    sortOrder: z.number().int().min(0).max(10_000).default(0),
    isActive: z.boolean().default(true),
    actionKey: z.enum(ACTION_VALUES).nullable().optional(),
    assigneeMode: z.enum(ASSIGNEE_MODES).default("PARALLEL"),
    requiredApprovals: z.number().int().min(1).max(1_000).nullable().optional(),
    joinMode: z.enum(JOIN_MODES).nullable().optional(),
    quorum: z.number().int().min(1).max(1_000).nullable().optional(),
    requiresRemarks: z.boolean().default(false),
    requiresClosureDocument: z.boolean().default(false),
    requiresSupportingDocument: z.boolean().default(false),
    assignees: z.array(routingAssigneeSchema).default([]),
  })
  .superRefine((stage, context) => {
    if (stage.kind === "TASK" && !stage.actionKey) {
      context.addIssue({
        code: "custom",
        path: ["actionKey"],
        message: "A task stage needs an action key.",
      });
    }
    if (
      stage.requiredApprovals !== null &&
      stage.requiredApprovals !== undefined &&
      stage.requiredApprovals > Math.max(stage.assignees.length, 1)
    ) {
      context.addIssue({
        code: "custom",
        path: ["requiredApprovals"],
        message: "Required approvals cannot exceed the assignee count.",
      });
    }
  });

export type RoutingStage = z.infer<typeof routingStageSchema>;

export const workflowRoutingSchema = z.object({
  version: z.literal(1),
  entryStageId: identifier,
  stages: z.array(routingStageSchema),
  routes: z.array(routingRouteSchema),
});

export type WorkflowRouting = z.infer<typeof workflowRoutingSchema>;

export function parseWorkflowRouting(value: unknown): WorkflowRouting | null {
  const parsed = workflowRoutingSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type RoutingStatus = {
  id: string;
  category: StatusCategory;
  isInitial: boolean;
  isActive: boolean;
};

export type RoutingValidationMessage = {
  severity: "error" | "warning";
  stageId?: string;
  routeId?: string;
  message: string;
};

export function routingErrorMessages(
  messages: readonly RoutingValidationMessage[],
): string[] {
  return messages
    .filter((message) => message.severity === "error")
    .map((message) => message.message);
}

function sortByOrder<T extends { order: number; id: string }>(
  items: readonly T[],
): T[] {
  return [...items].sort(
    (left, right) =>
      left.order - right.order || left.id.localeCompare(right.id),
  );
}

export function routingStageById(
  routing: WorkflowRouting,
  stageId: string,
): RoutingStage | undefined {
  return routing.stages.find((stage) => stage.id === stageId);
}

export function routingStageByKey(
  routing: WorkflowRouting,
  key: string,
): RoutingStage | undefined {
  return routing.stages.find((stage) => stage.key === key);
}

export function routingOutboundRoutes(
  routing: WorkflowRouting,
  stageId: string,
): RoutingRoute[] {
  return sortByOrder(
    routing.routes.filter(
      (route) => route.fromStageId === stageId && route.isActive,
    ),
  );
}

export function routingInboundRoutes(
  routing: WorkflowRouting,
  stageId: string,
): RoutingRoute[] {
  return sortByOrder(
    routing.routes.filter(
      (route) => route.toStageId === stageId && route.isActive,
    ),
  );
}

export type RoutingDecision = {
  userId: string;
  assigneeId?: string | null;
};

export type StageDecisionEvaluation = {
  satisfied: boolean;
  remaining: number;
  approvedCount: number;
  required: number;
  sequenceIndex: number;
  approvedUserIds: string[];
  approvedAssigneeIds: string[];
};

/**
 * A sequential stage advances one ordered assignee entry at a time; a parallel
 * stage counts distinct approving users up to the configured requirement.
 */
export function evaluateStageDecisions(
  stage: RoutingStage,
  decisions: readonly RoutingDecision[],
): StageDecisionEvaluation {
  const assignees = sortByOrder(
    stage.assignees.filter((assignee) => assignee.isActive),
  );
  const activeAssigneeIds = new Set(assignees.map((assignee) => assignee.id));
  const eligibleDecisions = decisions.filter(
    (decision) =>
      !decision.assigneeId || activeAssigneeIds.has(decision.assigneeId),
  );
  const approvedUserIds = [
    ...new Set(eligibleDecisions.map((item) => item.userId)),
  ];
  const approvedAssigneeIds = [
    ...new Set(
      eligibleDecisions
        .map((item) => item.assigneeId)
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  if (assignees.length === 0) {
    return {
      satisfied: false,
      remaining: 0,
      approvedCount: 0,
      required: 0,
      sequenceIndex: 0,
      approvedUserIds,
      approvedAssigneeIds,
    };
  }
  const required = Math.min(
    Math.max(stage.requiredApprovals ?? assignees.length, 1),
    assignees.length,
  );

  if (stage.assigneeMode === "SEQUENTIAL") {
    let completed = 0;
    for (const assignee of assignees) {
      if (!approvedAssigneeIds.includes(assignee.id)) break;
      completed += 1;
    }
    return {
      satisfied: completed >= required,
      remaining: Math.max(0, required - completed),
      approvedCount: completed,
      required,
      sequenceIndex: Math.min(completed, required),
      approvedUserIds,
      approvedAssigneeIds,
    };
  }

  const approvedCount = approvedUserIds.length;
  return {
    satisfied: approvedCount >= required,
    remaining: Math.max(0, required - approvedCount),
    approvedCount,
    required,
    sequenceIndex: 0,
    approvedUserIds,
    approvedAssigneeIds,
  };
}

export type JoinEvaluation = {
  satisfied: boolean;
  remaining: number;
  arrived: number;
  /** Denominator implied by the wait rule, not the raw inbound-route count. */
  required: number;
};

export function evaluateJoin(
  mode: RoutingJoinMode,
  quorum: number | null | undefined,
  inboundRouteIds: readonly string[],
  arrivedRouteIds: readonly string[],
): JoinEvaluation {
  const inbound = new Set(inboundRouteIds);
  const arrived = new Set(arrivedRouteIds.filter((id) => inbound.has(id)));
  if (inbound.size === 0) {
    return { satisfied: false, remaining: 0, arrived: 0, required: 0 };
  }
  const required =
    mode === "ALL"
      ? inbound.size
      : mode === "ANY"
        ? 1
        : Math.min(Math.max(quorum ?? inbound.size, 1), inbound.size);
  return {
    satisfied: arrived.size >= required,
    remaining: Math.max(0, required - arrived.size),
    arrived: arrived.size,
    required,
  };
}

export type RoutingCandidate = {
  id: string;
  roleId: string;
  customRoleId?: string | null;
  departmentId?: string | null;
};

export function targetMatchesAssignee(
  assignee: RoutingAssignee,
  candidate: RoutingCandidate,
): boolean {
  switch (assignee.kind) {
    case "SYSTEM_ROLE":
      return (
        Boolean(assignee.systemRoleId) &&
        assignee.systemRoleId === candidate.roleId
      );
    case "CUSTOM_ROLE":
      return (
        Boolean(assignee.customRoleId) &&
        assignee.customRoleId === candidate.customRoleId
      );
    case "DEPARTMENT":
      return (
        Boolean(assignee.departmentId) &&
        assignee.departmentId === candidate.departmentId
      );
    case "USER":
      return Boolean(assignee.userId) && assignee.userId === candidate.id;
    default:
      return false;
  }
}

export function activeAssignees(stage: RoutingStage): RoutingAssignee[] {
  return sortByOrder(stage.assignees.filter((assignee) => assignee.isActive));
}

export type RoutingRouteContext = {
  matter: { projectId: string };
  cleanDocumentTypeIds: readonly string[];
};

export function routeConditionMatches(
  condition: RoutingRoute["condition"],
  matter: { projectId: string },
  cleanDocumentTypeIds: readonly string[],
): boolean {
  if (!condition) return true;
  const projectIds = condition.projectIds ?? [];
  const documentTypeIds = condition.documentTypeIds ?? [];
  if (projectIds.length > 0 && !projectIds.includes(matter.projectId)) {
    return false;
  }
  if (
    documentTypeIds.length > 0 &&
    !documentTypeIds.some((id) => cleanDocumentTypeIds.includes(id))
  ) {
    return false;
  }
  return true;
}

function isUnconditional(route: RoutingRoute): boolean {
  return (
    !route.condition ||
    ((route.condition.projectIds ?? []).length === 0 &&
      (route.condition.documentTypeIds ?? []).length === 0)
  );
}

/**
 * Select the active routes leaving a stage. Splits use their route kind:
 * PARALLEL/SEQUENTIAL fan out (the caller decides waiting/active order) and
 * EXCLUSIVE picks the first matching route, falling back to a default.
 */
export function selectRoutes(
  routing: WorkflowRouting,
  fromStageId: string,
  context: RoutingRouteContext,
  ignoreConditions = false,
): RoutingRoute[] {
  const stage = routingStageById(routing, fromStageId);
  const candidates = routingOutboundRoutes(routing, fromStageId).filter(
    (route) =>
      ignoreConditions ||
      routeConditionMatches(
        route.condition,
        context.matter,
        context.cleanDocumentTypeIds,
      ),
  );
  if (stage?.kind !== "SPLIT") return candidates;
  const kind = candidates[0]?.kind ?? "SEQUENTIAL";
  if (kind === "EXCLUSIVE") {
    const fallback = candidates.find(isUnconditional);
    return [candidates[0] ?? fallback].filter((route): route is RoutingRoute =>
      Boolean(route),
    );
  }
  return candidates;
}

export type InitialRoutingToken = {
  stageId: string;
  branchKey: string;
  viaRouteId: string;
  status: "ACTIVE" | "WAITING";
  splitGroup?: string;
  splitOrder?: number;
};

/**
 * Deterministically materialize the tokens a fresh instance needs. A parallel
 * split activates every branch; a sequential split activates the first task
 * and parks the rest as WAITING so the runtime can advance them in order.
 */
export function initialRoutingTokenPlan(
  routing: WorkflowRouting,
  context: RoutingRouteContext,
  ignoreConditions = false,
): InitialRoutingToken[] {
  const tokens: InitialRoutingToken[] = [];
  const visit = (
    stageId: string,
    branchKey: string,
    viaRouteId: string,
    trail: Set<string>,
    options?: {
      status?: "ACTIVE" | "WAITING";
      splitGroup?: string;
      splitOrder?: number;
    },
  ) => {
    if (trail.has(stageId)) return;
    const stage = routingStageById(routing, stageId);
    if (!stage || !stage.isActive) return;
    if (stage.kind === "TASK") {
      tokens.push({
        stageId,
        branchKey,
        viaRouteId,
        status: options?.status ?? "ACTIVE",
        ...(options?.splitGroup ? { splitGroup: options.splitGroup } : {}),
        ...(options?.splitOrder !== undefined
          ? { splitOrder: options.splitOrder }
          : {}),
      });
      return;
    }
    if (stage.kind === "END" || stage.kind === "JOIN") return;
    const nextTrail = new Set(trail).add(stageId);
    if (stage.kind === "START") {
      for (const route of selectRoutes(
        routing,
        stageId,
        context,
        ignoreConditions,
      )) {
        visit(route.toStageId, `${branchKey}/${route.id}`, route.id, nextTrail);
      }
      return;
    }
    const routes = selectRoutes(routing, stageId, context, ignoreConditions);
    if (routes[0]?.kind === "SEQUENTIAL") {
      const splitGroup = `${branchKey}/${stage.id}`;
      routes.forEach((route, index) => {
        visit(
          route.toStageId,
          `${branchKey}/${route.id}`,
          route.id,
          nextTrail,
          {
            status: index === 0 ? "ACTIVE" : "WAITING",
            splitGroup,
            splitOrder: index,
          },
        );
      });
      return;
    }
    for (const route of routes) {
      visit(route.toStageId, `${branchKey}/${route.id}`, route.id, nextTrail);
    }
  };
  visit(routing.entryStageId, "start", "", new Set());
  return tokens;
}

export type InitialRoutingTask = {
  stageId: string;
  branchKey: string;
  viaRouteId: string;
};

/** Active first tasks for display before an instance exists. */
export function initialRoutingTasks(
  routing: WorkflowRouting,
  context: RoutingRouteContext,
  ignoreConditions = false,
): InitialRoutingTask[] {
  return initialRoutingTokenPlan(routing, context, ignoreConditions)
    .filter((token) => token.status === "ACTIVE")
    .map((token) => ({
      stageId: token.stageId,
      branchKey: token.branchKey,
      viaRouteId: token.viaRouteId,
    }));
}

export type RemapToken = {
  stageId: string;
  stageKey: string;
  branchKey: string;
  status: "ACTIVE" | "WAITING" | "COMPLETED" | "CONSUMED";
  splitGroup?: string | null;
  splitOrder?: number | null;
};

export type RemapResult = {
  restarted: boolean;
  remapped: number;
  tokens: RemapToken[];
};

/**
 * A published version can remap stages by stable key. If an active stage no
 * longer exists, the instance restarts at the new entry deterministically
 * instead of silently stranding a token on a deleted stage.
 */
export function remapRoutingInstance(
  _previous: WorkflowRouting,
  next: WorkflowRouting,
  tokens: readonly RemapToken[],
): RemapResult {
  let remapped = 0;
  let restarted = false;
  const mapped: RemapToken[] = [];
  for (const token of tokens) {
    const stage = routingStageByKey(next, token.stageKey);
    if (!stage) {
      restarted = true;
      continue;
    }
    remapped += 1;
    mapped.push({
      stageId: stage.id,
      stageKey: stage.key,
      branchKey: token.branchKey,
      status: token.status,
      splitGroup: token.splitGroup ?? null,
      splitOrder: token.splitOrder ?? null,
    });
  }
  if (restarted) {
    const entry = initialRoutingTokenPlan(
      next,
      {
        matter: { projectId: "" },
        cleanDocumentTypeIds: [],
      },
      true,
    );
    return {
      restarted: true,
      remapped,
      tokens: entry.map((token) => ({
        stageId: token.stageId,
        stageKey: routingStageById(next, token.stageId)?.key ?? token.stageId,
        branchKey: token.branchKey,
        status: token.status,
        splitGroup: token.splitGroup ?? null,
        splitOrder: token.splitOrder ?? null,
      })),
    };
  }
  return { restarted: false, remapped, tokens: mapped };
}

export type TransitionMatrixSource = {
  statuses: {
    id: string;
    name: string;
    category: StatusCategory;
    isInitial: boolean;
    isActive: boolean;
    sortOrder: number;
  }[];
  transitions: {
    id: string;
    fromStatusId: string;
    toStatusId: string;
    actionKey: Action;
    label: string;
    isActive: boolean;
    approvalMode: "ALL" | "ANY" | "ONE";
    requiresRemarks: boolean;
    requiresClosureDocument: boolean;
    requiresSupportingDocument: boolean;
    allowedRoles: { id: string }[];
    conditions?: {
      projectId: string | null;
      documentTypeId: string | null;
      isActive: boolean;
    }[];
    targets: {
      id: string;
      kind: RoutingAssigneeKind;
      systemRoleId: string | null;
      customRoleId: string | null;
      departmentId: string | null;
      userId: string | null;
      isActive: boolean;
    }[];
  }[];
};

/**
 * Convert the legacy transition matrix into an editable routing draft. It is a
 * starting point, not a claim that the matrix is a complete graph: reopen edges
 * are omitted (add them explicitly) and multi-action statuses fan out in
 * parallel so no action is silently dropped.
 */
export function routingFromTransitionMatrix(
  source: TransitionMatrixSource,
): WorkflowRouting {
  const stages = new Map<string, RoutingStage>();
  const routes: RoutingRoute[] = [];
  const routeKeys = new Set<string>();
  const taskByTransition = new Map<string, string>();
  const endByStatus = new Map<string, string>();
  let order = 0;

  const addStage = (stage: RoutingStage) => {
    if (!stages.has(stage.id)) stages.set(stage.id, stage);
    return stage.id;
  };
  const addRoute = (route: RoutingRoute) => {
    const key = `${route.fromStageId}:${route.toStageId}`;
    if (routeKeys.has(key)) return;
    routeKeys.add(key);
    routes.push(route);
  };

  const activeStatuses = source.statuses.filter((status) => status.isActive);
  const entry =
    activeStatuses.find((status) => status.isInitial) ??
    activeStatuses.find((status) => status.category === "OPEN") ??
    activeStatuses[0];
  if (!entry)
    return { version: 1, entryStageId: "start", stages: [], routes: [] };

  const startId = addStage({
    id: "start",
    key: "start",
    kind: "START",
    name: entry.name,
    statusId: entry.id,
    sortOrder: order++,
    isActive: true,
    actionKey: null,
    assigneeMode: "PARALLEL",
    requiredApprovals: null,
    joinMode: null,
    quorum: null,
    requiresRemarks: false,
    requiresClosureDocument: false,
    requiresSupportingDocument: false,
    assignees: [],
  });

  const endFor = (statusId: string) => {
    const status = source.statuses.find((item) => item.id === statusId);
    if (!status) return null;
    const id = endByStatus.get(statusId) ?? `end:${statusId}`;
    endByStatus.set(statusId, id);
    addStage({
      id,
      key: id,
      kind: "END",
      name: status.name,
      statusId: status.id,
      sortOrder: order++,
      isActive: true,
      actionKey: null,
      assigneeMode: "PARALLEL",
      requiredApprovals: null,
      joinMode: null,
      quorum: null,
      requiresRemarks: false,
      requiresClosureDocument: false,
      requiresSupportingDocument: false,
      assignees: [],
    });
    return id;
  };

  const taskFor = (
    transition: TransitionMatrixSource["transitions"][number],
  ) => {
    const existing = taskByTransition.get(transition.id);
    if (existing) return existing;
    const activeTargets = transition.targets.filter(
      (target) => target.isActive,
    );
    const assignees: RoutingAssignee[] = activeTargets.map((target, index) => ({
      id: target.id || `target:${transition.id}:${index}`,
      kind: target.kind,
      systemRoleId: target.systemRoleId,
      customRoleId: target.customRoleId,
      departmentId: target.departmentId,
      userId: target.userId,
      order: index,
      isActive: true,
    }));
    if (assignees.length === 0) {
      for (const [index, role] of transition.allowedRoles.entries()) {
        assignees.push({
          id: `role:${transition.id}:${role.id}`,
          kind: "SYSTEM_ROLE",
          systemRoleId: role.id,
          customRoleId: null,
          departmentId: null,
          userId: null,
          order: index,
          isActive: true,
        });
      }
    }
    const id = `task:${transition.id}`;
    taskByTransition.set(transition.id, id);
    addStage({
      id,
      key: `transition:${transition.id}`,
      kind: "TASK",
      name: transition.label,
      // The task runs from its source status; the next stage (or END) applies
      // the destination, so status projection does not move one step early.
      statusId: transition.fromStatusId,
      sortOrder: order++,
      isActive: true,
      actionKey: transition.actionKey,
      assigneeMode: "PARALLEL",
      requiredApprovals:
        transition.approvalMode === "ALL" ? Math.max(1, assignees.length) : 1,
      joinMode: null,
      quorum: null,
      requiresRemarks: transition.requiresRemarks,
      requiresClosureDocument: transition.requiresClosureDocument,
      requiresSupportingDocument: transition.requiresSupportingDocument,
      assignees,
    });
    return id;
  };

  const conditionFor = (
    transition: TransitionMatrixSource["transitions"][number],
  ): RoutingRoute["condition"] => {
    const conditions = (transition.conditions ?? []).filter(
      (condition) => condition.isActive,
    );
    const projectIds = [
      ...new Set(
        conditions
          .map((condition) => condition.projectId)
          .filter((value): value is string => Boolean(value)),
      ),
    ];
    const documentTypeIds = [
      ...new Set(
        conditions
          .map((condition) => condition.documentTypeId)
          .filter((value): value is string => Boolean(value)),
      ),
    ];
    return projectIds.length > 0 || documentTypeIds.length > 0
      ? { projectIds, documentTypeIds }
      : null;
  };

  const connect = (
    fromStageId: string,
    statusId: string,
    trail: Set<string>,
  ) => {
    if (trail.has(statusId)) return;
    const next = new Set(trail).add(statusId);
    const transitions = source.transitions.filter(
      (transition) =>
        transition.isActive &&
        transition.fromStatusId === statusId &&
        !REOPEN_ACTIONS.includes(
          transition.actionKey as (typeof REOPEN_ACTIONS)[number],
        ),
    );
    if (transitions.length === 0) {
      const end = endFor(statusId);
      if (end) addRoute(routeFor(fromStageId, end, "SEQUENTIAL"));
      return;
    }
    if (transitions.length === 1) {
      const transition = transitions[0]!;
      const task = taskFor(transition);
      const condition = conditionFor(transition);
      if (condition) {
        // Conditions belong to split routes, never directly to TASK/START/JOIN.
        const conditionalSplitId = `split:${statusId}:conditional`;
        addStage({
          id: conditionalSplitId,
          key: conditionalSplitId,
          kind: "SPLIT",
          name: `Conditional route from ${source.statuses.find((item) => item.id === statusId)?.name ?? "status"}`,
          statusId: null,
          sortOrder: order++,
          isActive: true,
          actionKey: null,
          assigneeMode: "PARALLEL",
          requiredApprovals: null,
          joinMode: null,
          quorum: null,
          requiresRemarks: false,
          requiresClosureDocument: false,
          requiresSupportingDocument: false,
          assignees: [],
        });
        addRoute(routeFor(fromStageId, conditionalSplitId, "SEQUENTIAL"));
        addRoute(routeFor(conditionalSplitId, task, "PARALLEL", 0, condition));
      } else {
        addRoute(routeFor(fromStageId, task, "SEQUENTIAL"));
      }
      const target = source.statuses.find(
        (status) => status.id === transition.toStatusId,
      );
      if (target?.category === "CLOSED") {
        const end = endFor(target.id);
        if (end) addRoute(routeFor(task, end, "SEQUENTIAL"));
      } else if (target) {
        connect(task, target.id, next);
      }
      return;
    }
    const splitId = `split:${statusId}`;
    addStage({
      id: splitId,
      key: splitId,
      kind: "SPLIT",
      name: `Route from ${source.statuses.find((status) => status.id === statusId)?.name ?? "status"}`,
      statusId: null,
      sortOrder: order++,
      isActive: true,
      actionKey: null,
      assigneeMode: "PARALLEL",
      requiredApprovals: null,
      joinMode: null,
      quorum: null,
      requiresRemarks: false,
      requiresClosureDocument: false,
      requiresSupportingDocument: false,
      assignees: [],
    });
    addRoute(routeFor(fromStageId, splitId, "SEQUENTIAL"));
    for (const [index, transition] of transitions.entries()) {
      const task = taskFor(transition);
      addRoute(
        routeFor(splitId, task, "PARALLEL", index, conditionFor(transition)),
      );
      const target = source.statuses.find(
        (status) => status.id === transition.toStatusId,
      );
      if (target?.category === "CLOSED") {
        const end = endFor(target.id);
        if (end) addRoute(routeFor(task, end, "SEQUENTIAL"));
      } else if (target) {
        connect(task, target.id, next);
      }
    }
  };

  connect(startId, entry.id, new Set());

  // Closed-status reopen/reopen-request tasks are intentional entry points when
  // the matter is already closed, so they need not be reachable from START.
  for (const status of activeStatuses.filter(
    (item) => item.category === "CLOSED",
  )) {
    const reopens = source.transitions.filter(
      (transition) =>
        transition.isActive &&
        transition.fromStatusId === status.id &&
        REOPEN_ACTIONS.includes(
          transition.actionKey as (typeof REOPEN_ACTIONS)[number],
        ),
    );
    for (const transition of reopens) {
      const task = taskFor(transition);
      const target = source.statuses.find(
        (item) => item.id === transition.toStatusId,
      );
      if (!target) continue;
      if (target.category === "CLOSED") {
        const end = endFor(target.id);
        if (end) addRoute(routeFor(task, end, "SEQUENTIAL"));
      } else {
        connect(task, target.id, new Set());
      }
    }
  }

  return {
    version: 1,
    entryStageId: startId,
    stages: [...stages.values()],
    routes,
  };
}

function routeFor(
  fromStageId: string,
  toStageId: string,
  kind: RoutingRouteKind,
  order = 0,
  condition: RoutingRoute["condition"] = null,
): RoutingRoute {
  return {
    id: `route:${fromStageId}:${toStageId}`,
    fromStageId,
    toStageId,
    kind,
    order,
    isDefault: kind === "EXCLUSIVE",
    isActive: true,
    condition,
  };
}

/**
 * Validation is deliberately pure and message-based so the same output can be
 * rendered in the editor and used to block publishing.
 */
export function validateWorkflowRouting(
  routing: WorkflowRouting,
  statuses: readonly RoutingStatus[] = [],
): RoutingValidationMessage[] {
  const messages: RoutingValidationMessage[] = [];
  const error = (
    message: string,
    target: { stageId?: string; routeId?: string } = {},
  ) => messages.push({ severity: "error", ...target, message });

  const statusById = new Map(statuses.map((status) => [status.id, status]));
  const stages = routing.stages;
  const routes = routing.routes;
  const stageIds = new Set<string>();
  const stageKeys = new Set<string>();
  for (const stage of stages) {
    if (stageIds.has(stage.id)) {
      error(`Duplicate stage id ${stage.id}.`, { stageId: stage.id });
    }
    if (stageKeys.has(stage.key)) {
      error(`Duplicate stage key ${stage.key}.`, { stageId: stage.id });
    }
    stageIds.add(stage.id);
    stageKeys.add(stage.key);
  }
  const routeIds = new Set<string>();
  for (const route of routes) {
    if (routeIds.has(route.id)) {
      error(`Duplicate route id ${route.id}.`, { routeId: route.id });
    }
    routeIds.add(route.id);
    if (!stageIds.has(route.fromStageId)) {
      error(`Route ${route.id} starts at a missing stage.`, {
        routeId: route.id,
      });
    }
    if (!stageIds.has(route.toStageId)) {
      error(`Route ${route.id} ends at a missing stage.`, {
        routeId: route.id,
      });
    }
  }

  const entry = stages.find((stage) => stage.id === routing.entryStageId);
  if (!entry) {
    error(`Routing entry stage ${routing.entryStageId} does not exist.`);
  } else if (entry.kind !== "START" || !entry.isActive) {
    error("The routing entry stage must be an active START stage.", {
      stageId: entry.id,
    });
  }
  const activeStages = stages.filter((stage) => stage.isActive);
  const startStages = activeStages.filter((stage) => stage.kind === "START");
  if (startStages.length !== 1) {
    error("Routing needs exactly one active START stage.");
  }
  if (!activeStages.some((stage) => stage.kind === "END")) {
    error("Routing needs at least one active END stage.");
  }

  const outbound = new Map<string, RoutingRoute[]>();
  const inbound = new Map<string, RoutingRoute[]>();
  for (const route of routes.filter((route) => route.isActive)) {
    outbound.set(route.fromStageId, [
      ...(outbound.get(route.fromStageId) ?? []),
      route,
    ]);
    inbound.set(route.toStageId, [
      ...(inbound.get(route.toStageId) ?? []),
      route,
    ]);
  }

  // An EXCLUSIVE split runs only one branch. If two of its branches converge
  // on an ALL join, the join waits for a branch that will never run. Reject it
  // instead of deadlocking the claim at runtime.
  const joinsReachedFrom = (startStageId: string): Set<string> => {
    const found = new Set<string>();
    const seen = new Set<string>();
    const stack = [startStageId];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const stage = routingStageById(routing, id);
      if (!stage || !stage.isActive) continue;
      if (stage.kind === "JOIN") {
        found.add(stage.id);
        continue;
      }
      if (stage.kind === "END" || stage.kind === "TASK") {
        for (const route of outbound.get(stage.id) ?? []) {
          stack.push(route.toStageId);
        }
        continue;
      }
      for (const route of outbound.get(stage.id) ?? []) {
        stack.push(route.toStageId);
      }
    }
    return found;
  };
  for (const split of activeStages.filter((stage) => stage.kind === "SPLIT")) {
    const branches = sortByOrder(outbound.get(split.id) ?? []);
    if (!branches.some((route) => route.kind === "EXCLUSIVE")) continue;
    const counts = new Map<string, number>();
    for (const branch of branches) {
      for (const joinId of joinsReachedFrom(branch.toStageId)) {
        counts.set(joinId, (counts.get(joinId) ?? 0) + 1);
      }
    }
    for (const [joinId, count] of counts) {
      const join = routingStageById(routing, joinId);
      if (
        count > 1 &&
        join?.kind === "JOIN" &&
        (join.joinMode ?? "ALL") === "ALL"
      ) {
        error(
          `“${join.name}” waits for every path, but “${split.name}” is a choose-one path where only one path runs. Use “wait for any one path”.`,
          { stageId: join.id },
        );
      }
    }
  }

  for (const stage of activeStages) {
    const outgoing = sortByOrder(outbound.get(stage.id) ?? []);
    const incoming = sortByOrder(inbound.get(stage.id) ?? []);
    const orderKeys = new Set<number>();
    for (const route of outgoing) {
      if (orderKeys.has(route.order)) {
        error(`Stage ${stage.name} has duplicate route order ${route.order}.`, {
          stageId: stage.id,
          routeId: route.id,
        });
      }
      orderKeys.add(route.order);
    }
    if (stage.kind === "END") {
      if (outgoing.length > 0) {
        error(`END stage ${stage.name} cannot have outgoing routes.`, {
          stageId: stage.id,
        });
      }
    } else if (outgoing.length === 0) {
      error(`Stage ${stage.name} has no active outgoing route.`, {
        stageId: stage.id,
      });
    }
    if (stage.kind !== "SPLIT") {
      for (const route of outgoing) {
        if (
          route.condition &&
          ((route.condition.projectIds ?? []).length > 0 ||
            (route.condition.documentTypeIds ?? []).length > 0)
        ) {
          error(
            `Conditional routes are only supported from a SPLIT stage (${stage.name}).`,
            { stageId: stage.id, routeId: route.id },
          );
        }
      }
    }
    if (
      (stage.kind === "START" ||
        stage.kind === "TASK" ||
        stage.kind === "JOIN") &&
      outgoing.length > 1
    ) {
      error(
        `Stage ${stage.name} must have exactly one active outgoing route.`,
        {
          stageId: stage.id,
        },
      );
    }

    if (stage.kind === "TASK") {
      const active = activeAssignees(stage);
      if (!stage.actionKey) {
        error(`Task stage ${stage.name} needs an action key.`, {
          stageId: stage.id,
        });
      }
      if (active.length === 0) {
        error(`Task stage ${stage.name} needs at least one active assignee.`, {
          stageId: stage.id,
        });
      }
      if (
        stage.requiredApprovals !== null &&
        stage.requiredApprovals !== undefined &&
        (stage.requiredApprovals < 1 || stage.requiredApprovals > active.length)
      ) {
        error(
          `Task stage ${stage.name} has an invalid required approval count.`,
          { stageId: stage.id },
        );
      }
      if (stage.assigneeMode === "SEQUENTIAL") {
        const orders = new Set<number>();
        for (const assignee of active) {
          if (orders.has(assignee.order)) {
            error(
              `Task stage ${stage.name} has duplicate sequential assignee order.`,
              { stageId: stage.id },
            );
          }
          orders.add(assignee.order);
        }
      }
      const targets = new Set<string>();
      for (const assignee of active) {
        const target =
          assignee.systemRoleId ??
          assignee.customRoleId ??
          assignee.departmentId ??
          assignee.userId ??
          "";
        const key = `${assignee.kind}:${target}`;
        if (targets.has(key)) {
          error(`Task stage ${stage.name} repeats the same assignee target.`, {
            stageId: stage.id,
          });
        }
        targets.add(key);
      }
    }

    if (stage.kind === "JOIN") {
      if (incoming.length === 0) {
        error(`JOIN stage ${stage.name} has no inbound routes.`, {
          stageId: stage.id,
        });
      }
      if (!stage.joinMode) {
        error(`JOIN stage ${stage.name} needs a join mode.`, {
          stageId: stage.id,
        });
      } else if (stage.joinMode === "QUORUM") {
        if (
          !stage.quorum ||
          stage.quorum < 1 ||
          (incoming.length > 0 && stage.quorum > incoming.length)
        ) {
          error(`JOIN stage ${stage.name} has an invalid quorum.`, {
            stageId: stage.id,
          });
        }
      }
    }

    if (stage.kind === "SPLIT") {
      const kinds = new Set(outgoing.map((route) => route.kind));
      if (kinds.size > 1) {
        error(`SPLIT stage ${stage.name} mixes route kinds.`, {
          stageId: stage.id,
        });
      }
      if (kinds.has("EXCLUSIVE") && !outgoing.some(isUnconditional)) {
        error(
          `SPLIT stage ${stage.name} needs an unconditional default route for EXCLUSIVE routing.`,
          { stageId: stage.id },
        );
      }
      if (kinds.has("SEQUENTIAL")) {
        for (const route of outgoing) {
          const target = routingStageById(routing, route.toStageId);
          if (target && target.kind !== "TASK") {
            error(`SEQUENTIAL split ${stage.name} must target task stages.`, {
              stageId: stage.id,
              routeId: route.id,
            });
          }
        }
      }
    }

    if (statuses.length > 0) {
      if (stage.statusId && !statusById.has(stage.statusId)) {
        error(`Stage ${stage.name} references a missing status.`, {
          stageId: stage.id,
        });
      }
      if (
        stage.statusId &&
        statusById.get(stage.statusId)?.isActive === false
      ) {
        error(`Stage ${stage.name} references an inactive status.`, {
          stageId: stage.id,
        });
      }
      if (stage.kind === "END" && !stage.statusId) {
        error(`END stage ${stage.name} needs a closed status.`, {
          stageId: stage.id,
        });
      }
    }
    const category = stage.statusId
      ? statusById.get(stage.statusId)?.category
      : undefined;
    if (category === "CLOSED" && stage.kind !== "END") {
      const action = stage.actionKey as string | null;
      const reopen = action
        ? REOPEN_ACTIONS.includes(action as (typeof REOPEN_ACTIONS)[number])
        : false;
      const closing = Boolean(
        action && ["close", "approve", "verify"].includes(action),
      );
      const onlyCloses =
        outgoing.length === 0 ||
        outgoing.every((route) => {
          const target = routingStageById(routing, route.toStageId);
          if (!target) return false;
          if (target.kind === "END") return true;
          const targetCategory = target.statusId
            ? statusById.get(target.statusId)?.category
            : undefined;
          return targetCategory === "CLOSED";
        });
      if (!reopen && !(closing && onlyCloses)) {
        error(
          `Stage ${stage.name} leaves a closed status with a non-reopen action.`,
          { stageId: stage.id },
        );
      }
    }
    if (
      stage.kind === "END" &&
      stage.statusId &&
      category &&
      category !== "CLOSED"
    ) {
      error(`END stage ${stage.name} must use a closed status.`, {
        stageId: stage.id,
      });
    }
  }

  // Reachability from the entry stage (all active routes, not just one branch).
  const syntheticReopenStageIds = new Set(
    activeStages
      .filter((stage) => {
        const category = stage.statusId
          ? statusById.get(stage.statusId)?.category
          : undefined;
        return (
          stage.kind === "TASK" &&
          category === "CLOSED" &&
          Boolean(
            stage.actionKey &&
            REOPEN_ACTIONS.includes(
              stage.actionKey as (typeof REOPEN_ACTIONS)[number],
            ),
          )
        );
      })
      .map((stage) => stage.id),
  );
  const reachable = new Set<string>();
  const reachEntry = entry ?? startStages[0];
  if (reachEntry || syntheticReopenStageIds.size > 0) {
    const stack = [
      ...(reachEntry ? [reachEntry.id] : []),
      ...syntheticReopenStageIds,
    ];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (reachable.has(id)) continue;
      reachable.add(id);
      for (const route of outbound.get(id) ?? []) {
        if (stageIds.has(route.toStageId)) stack.push(route.toStageId);
      }
    }
    for (const stage of activeStages) {
      if (!reachable.has(stage.id) && !syntheticReopenStageIds.has(stage.id)) {
        error(`Stage ${stage.name} is not reachable from the entry stage.`, {
          stageId: stage.id,
        });
      }
    }
  }

  // A cycle is only legal when every edge in it is a reopen edge; otherwise an
  // ordinary task loop would never terminate.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const cycle = (stageId: string, trail: string[]): boolean => {
    if (visiting.has(stageId)) return true;
    if (visited.has(stageId)) return false;
    visiting.add(stageId);
    for (const route of outbound.get(stageId) ?? []) {
      const source = stages.find((stage) => stage.id === stageId);
      const reopen = source?.actionKey
        ? REOPEN_ACTIONS.includes(
            source.actionKey as (typeof REOPEN_ACTIONS)[number],
          )
        : false;
      if (reopen) continue;
      if (cycle(route.toStageId, [...trail, stageId])) return true;
    }
    visiting.delete(stageId);
    visited.add(stageId);
    return false;
  };
  if (reachEntry && cycle(reachEntry.id, [])) {
    error("The routing graph contains a cycle of non-reopen routes.");
  }

  return messages;
}
