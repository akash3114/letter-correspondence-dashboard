import { z } from "zod";

export const workflowLayoutSchema = z.object({
  version: z.literal(1),
  positions: z.record(
    z.string().min(1),
    z.object({
      x: z.number().finite().min(-10_000).max(10_000),
      y: z.number().finite().min(-10_000).max(10_000),
    }),
  ),
});

export type WorkflowLayout = z.infer<typeof workflowLayoutSchema>;
export type WorkflowNodeKind = "status" | "transition" | "gate" | "target";

export type WorkflowGraphStatus = {
  id: string;
  name: string;
  category: "OPEN" | "CLOSED";
  isInitial: boolean;
  isActive: boolean;
  sortOrder: number;
};

export type WorkflowGraphTransition = {
  id: string;
  fromStatusId: string;
  toStatusId: string;
  actionKey: string;
  label: string;
  approvalMode: "ONE" | "ANY" | "ALL";
  isActive: boolean;
  requiresRemarks: boolean;
  requiresClosureDocument: boolean;
  requiresSupportingDocument: boolean;
  roleIds: string[];
  targetIds: string[];
  conditionCount: number;
};

export type WorkflowGraphTarget = {
  id: string;
  transitionId: string;
  kind: "SYSTEM_ROLE" | "CUSTOM_ROLE" | "DEPARTMENT" | "USER";
  label: string;
  isActive: boolean;
  eligibleCount: number;
};

export type WorkflowGraphSource = {
  statuses: WorkflowGraphStatus[];
  transitions: WorkflowGraphTransition[];
  targets: WorkflowGraphTarget[];
};

export type WorkflowNode = {
  id: string;
  kind: WorkflowNodeKind;
  entityId: string;
  label: string;
  subtitle: string;
  x: number;
  y: number;
  active: boolean;
  transitionId?: string;
  approvalMode?: "ONE" | "ANY" | "ALL";
  targetCount?: number;
};

export type WorkflowEdge = {
  id: string;
  from: string;
  to: string;
  kind: "sequence" | "approval";
};

export type WorkflowGraph = {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
};

export const EMPTY_WORKFLOW_LAYOUT: WorkflowLayout = {
  version: 1,
  positions: {},
};

const NODE_WIDTH: Record<WorkflowNodeKind, number> = {
  status: 184,
  transition: 208,
  gate: 132,
  target: 196,
};

export function workflowNodeWidth(kind: WorkflowNodeKind): number {
  return NODE_WIDTH[kind];
}

export function parseWorkflowLayout(value: unknown): WorkflowLayout | null {
  if (value === null || value === undefined) return EMPTY_WORKFLOW_LAYOUT;
  const parsed = workflowLayoutSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function createWorkflowGraph(
  source: WorkflowGraphSource,
  layout: WorkflowLayout = EMPTY_WORKFLOW_LAYOUT,
): WorkflowGraph {
  const nodes: WorkflowNode[] = [];
  const edges: WorkflowEdge[] = [];
  const statusColumns = new Map<string, { x: number; y: number }>();
  const orderedStatuses = [...source.statuses].sort(
    (left, right) =>
      left.sortOrder - right.sortOrder || left.name.localeCompare(right.name),
  );
  orderedStatuses.forEach((status, index) => {
    const id = `status:${status.id}`;
    const defaultPosition = { x: 56, y: 72 + index * 190 };
    const position = layout.positions[id] ?? defaultPosition;
    statusColumns.set(status.id, defaultPosition);
    nodes.push({
      id,
      kind: "status",
      entityId: status.id,
      label: status.name,
      subtitle: `${status.category}${status.isInitial ? " · Initial" : ""}`,
      x: position.x,
      y: position.y,
      active: status.isActive,
    });
  });

  source.transitions.forEach((transition, transitionIndex) => {
    const transitionId = `transition:${transition.id}`;
    const gateId = `gate:${transition.id}`;
    const hasDynamicGate = transition.targetIds.length > 0;
    const from = statusColumns.get(transition.fromStatusId) ?? {
      x: 56,
      y: 72,
    };
    const to = statusColumns.get(transition.toStatusId) ?? {
      x: 56,
      y: 72 + source.statuses.length * 190,
    };
    const midpoint = {
      x: 330 + (transitionIndex % 2) * 250,
      y: (from.y + to.y) / 2 + 26 + Math.floor(transitionIndex / 2) * 115,
    };
    const transitionPosition = layout.positions[transitionId] ?? midpoint;
    const gatePosition = layout.positions[gateId] ?? {
      x: midpoint.x + 286,
      y: midpoint.y + 2,
    };
    nodes.push({
      id: transitionId,
      kind: "transition",
      entityId: transition.id,
      label: transition.label,
      subtitle: transition.actionKey,
      x: transitionPosition.x,
      y: transitionPosition.y,
      active: transition.isActive,
      transitionId: transition.id,
      approvalMode: transition.approvalMode,
    });
    if (hasDynamicGate) {
      nodes.push({
        id: gateId,
        kind: "gate",
        entityId: transition.id,
        label: transition.approvalMode,
        subtitle:
          transition.approvalMode === "ALL"
            ? "Every target"
            : transition.approvalMode === "ANY"
              ? "Any target"
              : "One target",
        x: gatePosition.x,
        y: gatePosition.y,
        active: transition.isActive,
        transitionId: transition.id,
        approvalMode: transition.approvalMode,
        targetCount: transition.targetIds.length,
      });
    }
    edges.push({
      id: `${transitionId}:from`,
      from: `status:${transition.fromStatusId}`,
      to: transitionId,
      kind: "sequence",
    });
    if (hasDynamicGate) {
      edges.push(
        {
          id: `${transitionId}:gate`,
          from: transitionId,
          to: gateId,
          kind: "sequence",
        },
        {
          id: `${transitionId}:to`,
          from: gateId,
          to: `status:${transition.toStatusId}`,
          kind: "sequence",
        },
      );
    } else {
      edges.push({
        id: `${transitionId}:to`,
        from: transitionId,
        to: `status:${transition.toStatusId}`,
        kind: "sequence",
      });
    }
  });

  source.targets.forEach((target, targetIndex) => {
    const transition = source.transitions.find(
      (candidate) => candidate.id === target.transitionId,
    );
    const transitionIndex = transition
      ? source.transitions.indexOf(transition)
      : targetIndex;
    const targetId = `target:${target.id}`;
    const defaultPosition = {
      x: 900 + (targetIndex % 2) * 230,
      y: 72 + transitionIndex * 112 + (targetIndex % 3) * 86,
    };
    const position = layout.positions[targetId] ?? defaultPosition;
    nodes.push({
      id: targetId,
      kind: "target",
      entityId: target.id,
      label: target.label,
      subtitle: `${target.kind.replaceAll("_", " ").toLowerCase()} · ${
        target.eligibleCount
      } eligible`,
      x: position.x,
      y: position.y,
      active: target.isActive && target.eligibleCount > 0,
      transitionId: target.transitionId,
    });
    if (target.isActive) {
      edges.push({
        id: `${targetId}:gate`,
        from: targetId,
        to: `gate:${target.transitionId}`,
        kind: "approval",
      });
    }
  });

  return { nodes, edges };
}

export function layoutFromGraph(graph: WorkflowGraph): WorkflowLayout {
  return {
    version: 1,
    positions: Object.fromEntries(
      graph.nodes.map((node) => [node.id, { x: node.x, y: node.y }]),
    ),
  };
}

export type WorkflowValidationMessage = {
  severity: "error" | "warning";
  nodeId?: string;
  message: string;
};

export function validateWorkflowGraph(
  source: WorkflowGraphSource,
  graph: WorkflowGraph = createWorkflowGraph(source),
): WorkflowValidationMessage[] {
  const messages: WorkflowValidationMessage[] = [];
  const connected = new Set<string>();
  for (const edge of graph.edges) {
    connected.add(edge.from);
    connected.add(edge.to);
  }
  for (const node of graph.nodes) {
    if (!connected.has(node.id)) {
      messages.push({
        severity: "warning",
        nodeId: node.id,
        message: `${node.label} is disconnected from the workflow.`,
      });
    }
  }

  const duplicateKeys = new Map<string, number>();
  for (const transition of source.transitions.filter((item) => item.isActive)) {
    const key = `${transition.fromStatusId}:${transition.actionKey}`;
    duplicateKeys.set(key, (duplicateKeys.get(key) ?? 0) + 1);
  }
  for (const transition of source.transitions.filter((item) => item.isActive)) {
    const key = `${transition.fromStatusId}:${transition.actionKey}`;
    if ((duplicateKeys.get(key) ?? 0) > 1) {
      messages.push({
        severity: "error",
        nodeId: `transition:${transition.id}`,
        message: `Duplicate ${transition.actionKey} action from this status.`,
      });
    }
    const targets = source.targets.filter(
      (target) => target.transitionId === transition.id && target.isActive,
    );
    if (targets.length === 0 && transition.approvalMode !== "ONE") {
      messages.push({
        severity: "error",
        nodeId: `transition:${transition.id}`,
        message: `${transition.label} has no active approval targets.`,
      });
    } else if (
      transition.approvalMode === "ONE" &&
      targets.length > 0 &&
      targets.length !== 1
    ) {
      messages.push({
        severity: "error",
        nodeId: `gate:${transition.id}`,
        message: "ONE gates require exactly one active target.",
      });
    }
    if (targets.some((target) => target.eligibleCount === 0)) {
      messages.push({
        severity: "warning",
        nodeId: `gate:${transition.id}`,
        message: `${transition.label} contains an inactive or empty target.`,
      });
    }
  }
  for (const target of source.targets) {
    if (!target.isActive || target.eligibleCount === 0) {
      messages.push({
        severity: "warning",
        nodeId: `target:${target.id}`,
        message: target.isActive
          ? `${target.label} currently has no eligible users.`
          : `${target.label} is inactive.`,
      });
    }
  }
  return messages;
}

export type CanvasReducerState = {
  graph: WorkflowGraph;
  selectedNodeId: string | null;
  dirty: boolean;
  zoom: number;
  pan: { x: number; y: number };
};

export type CanvasAction =
  | { type: "select"; nodeId: string | null }
  | { type: "move"; nodeId: string; dx: number; dy: number }
  | { type: "setPosition"; nodeId: string; x: number; y: number }
  | { type: "zoom"; zoom: number }
  | { type: "pan"; dx: number; dy: number }
  | { type: "saved" }
  | { type: "reset"; graph: WorkflowGraph };

export function initialCanvasState(graph: WorkflowGraph): CanvasReducerState {
  return {
    graph,
    selectedNodeId: graph.nodes[0]?.id ?? null,
    dirty: false,
    zoom: 1,
    pan: { x: 0, y: 0 },
  };
}

export function canvasReducer(
  state: CanvasReducerState,
  action: CanvasAction,
): CanvasReducerState {
  if (action.type === "select") {
    return { ...state, selectedNodeId: action.nodeId };
  }
  if (action.type === "zoom") {
    return { ...state, zoom: Math.min(1.5, Math.max(0.45, action.zoom)) };
  }
  if (action.type === "pan") {
    return {
      ...state,
      pan: { x: state.pan.x + action.dx, y: state.pan.y + action.dy },
    };
  }
  if (action.type === "saved") return { ...state, dirty: false };
  if (action.type === "reset")
    return initialCanvasStateWithViewport(action.graph, state);
  if (action.type !== "move" && action.type !== "setPosition") return state;
  return {
    ...state,
    dirty: true,
    graph: {
      ...state.graph,
      nodes: state.graph.nodes.map((node) => {
        if (node.id !== action.nodeId) return node;
        if (action.type === "move") {
          return { ...node, x: node.x + action.dx, y: node.y + action.dy };
        }
        return { ...node, x: action.x, y: action.y };
      }),
    },
  };
}

function initialCanvasStateWithViewport(
  graph: WorkflowGraph,
  previous: CanvasReducerState,
): CanvasReducerState {
  return {
    graph,
    selectedNodeId:
      graph.nodes.find((node) => node.id === previous.selectedNodeId)?.id ??
      graph.nodes[0]?.id ??
      null,
    dirty: false,
    zoom: previous.zoom,
    pan: previous.pan,
  };
}
