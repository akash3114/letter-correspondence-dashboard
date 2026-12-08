import { describe, expect, it } from "vitest";
import {
  canvasReducer,
  createWorkflowGraph,
  initialCanvasState,
  layoutFromGraph,
  parseWorkflowLayout,
  validateWorkflowGraph,
  type WorkflowGraphSource,
} from "@/lib/workflow-graph";

const source: WorkflowGraphSource = {
  statuses: [
    {
      id: "draft",
      name: "Draft",
      category: "OPEN",
      isInitial: true,
      isActive: true,
      sortOrder: 1,
    },
    {
      id: "reviewed",
      name: "Reviewed",
      category: "OPEN",
      isInitial: false,
      isActive: true,
      sortOrder: 2,
    },
    {
      id: "approved",
      name: "Approved",
      category: "CLOSED",
      isInitial: false,
      isActive: true,
      sortOrder: 3,
    },
  ],
  transitions: [
    {
      id: "verify",
      fromStatusId: "draft",
      toStatusId: "reviewed",
      actionKey: "verify",
      label: "Verify",
      approvalMode: "ONE",
      isActive: true,
      requiresRemarks: false,
      requiresClosureDocument: false,
      requiresSupportingDocument: false,
      roleIds: ["ho"],
      targetIds: ["verifier"],
      conditionCount: 0,
    },
    {
      id: "approve",
      fromStatusId: "reviewed",
      toStatusId: "approved",
      actionKey: "approve",
      label: "Approve",
      approvalMode: "ONE",
      isActive: true,
      requiresRemarks: false,
      requiresClosureDocument: false,
      requiresSupportingDocument: false,
      roleIds: ["ho"],
      targetIds: ["approver"],
      conditionCount: 0,
    },
  ],
  targets: [
    {
      id: "verifier",
      transitionId: "verify",
      kind: "USER",
      label: "A",
      isActive: true,
      eligibleCount: 1,
    },
    {
      id: "approver",
      transitionId: "approve",
      kind: "USER",
      label: "B",
      isActive: true,
      eligibleCount: 1,
    },
  ],
};

describe("workflow graph conversion", () => {
  it("renders sequential review actions as separate connected transitions", () => {
    const graph = createWorkflowGraph(source);
    const transitions = graph.nodes.filter(
      (node) => node.kind === "transition",
    );
    expect(transitions.map((node) => node.entityId)).toEqual([
      "verify",
      "approve",
    ]);
    expect(
      graph.edges.filter(
        (edge) => edge.from === "gate:verify" && edge.to === "status:reviewed",
      ),
    ).toHaveLength(1);
    expect(
      graph.edges.filter(
        (edge) =>
          edge.from === "status:reviewed" && edge.to === "transition:approve",
      ),
    ).toHaveLength(1);
  });

  it("round-trips presentation positions without adding runtime order", () => {
    const graph = createWorkflowGraph(source);
    const moved = graph.nodes.map((node) =>
      node.id === "status:draft" ? { ...node, x: 700, y: 25 } : node,
    );
    const layout = layoutFromGraph({ ...graph, nodes: moved });
    expect(parseWorkflowLayout(layout)).toEqual(layout);
    expect(Object.keys(layout.positions)).toContain("status:draft");
    expect(layout.positions["status:draft"]).toEqual({ x: 700, y: 25 });
  });

  it("keeps legacy ONE transitions as direct sequences without a gate", () => {
    const legacy: WorkflowGraphSource = {
      ...source,
      statuses: source.statuses.slice(0, 2),
      transitions: [{ ...source.transitions[0]!, targetIds: [] }],
      targets: [],
    };
    const graph = createWorkflowGraph(legacy);
    expect(graph.nodes.some((node) => node.kind === "gate")).toBe(false);
    expect(
      graph.edges.some(
        (edge) =>
          edge.from === "transition:verify" && edge.to === "status:reviewed",
      ),
    ).toBe(true);
    expect(validateWorkflowGraph(legacy, graph)).toEqual([]);
  });

  it("reports duplicate actions and empty or unavailable approval gates", () => {
    const invalid: WorkflowGraphSource = {
      ...source,
      transitions: [
        ...source.transitions,
        {
          ...source.transitions[0]!,
          id: "verify-duplicate",
          approvalMode: "ALL",
          targetIds: [],
        },
      ],
      targets: source.targets.map((target) =>
        target.id === "approver" ? { ...target, eligibleCount: 0 } : target,
      ),
    };
    const messages = validateWorkflowGraph(invalid);
    expect(
      messages.some((message) => message.message.includes("Duplicate")),
    ).toBe(true);
    expect(
      messages.some((message) => message.message.includes("no active")),
    ).toBe(true);
    expect(
      messages.some((message) => message.message.includes("no eligible users")),
    ).toBe(true);
  });
});

describe("workflow canvas reducer", () => {
  it("marks keyboard and pointer moves dirty until saved", () => {
    const initial = initialCanvasState(createWorkflowGraph(source));
    const moved = canvasReducer(initial, {
      type: "move",
      nodeId: "status:draft",
      dx: 40,
      dy: 20,
    });
    expect(moved.dirty).toBe(true);
    expect(
      moved.graph.nodes.find((node) => node.id === "status:draft"),
    ).toMatchObject({ x: 96, y: 92 });
    expect(canvasReducer(moved, { type: "saved" }).dirty).toBe(false);
  });
});
