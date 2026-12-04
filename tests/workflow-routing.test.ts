import { describe, expect, it } from "vitest";
import {
  evaluateJoin,
  evaluateStageDecisions,
  initialRoutingTasks,
  parseWorkflowRouting,
  remapRoutingInstance,
  routingFromTransitionMatrix,
  routeConditionMatches,
  selectRoutes,
  targetMatchesAssignee,
  validateWorkflowRouting,
  workflowRoutingSchema,
  type RoutingRoute,
  type RoutingStage,
  type WorkflowRouting,
} from "@/lib/workflow-routing";

const statuses = [
  { id: "s-open", category: "OPEN" as const, isInitial: true, isActive: true },
  {
    id: "s-review",
    category: "OPEN" as const,
    isInitial: false,
    isActive: true,
  },
  {
    id: "s-closed",
    category: "CLOSED" as const,
    isInitial: false,
    isActive: true,
  },
];

function assignee(
  overrides: Partial<RoutingStage["assignees"][number]> = {},
): RoutingStage["assignees"][number] {
  return {
    id: "a-1",
    kind: "USER",
    systemRoleId: null,
    customRoleId: null,
    departmentId: null,
    userId: "u-1",
    order: 0,
    isActive: true,
    ...overrides,
  };
}

function stage(overrides: Partial<RoutingStage> = {}): RoutingStage {
  return {
    id: "start",
    key: "start",
    kind: "START",
    name: "Start",
    statusId: "s-open",
    sortOrder: 0,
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
    ...overrides,
  };
}

function route(overrides: Partial<RoutingRoute> = {}): RoutingRoute {
  return {
    id: "r-1",
    fromStageId: "start",
    toStageId: "end",
    kind: "SEQUENTIAL",
    order: 0,
    isDefault: true,
    isActive: true,
    condition: null,
    ...overrides,
  };
}

function routing(overrides: Partial<WorkflowRouting> = {}): WorkflowRouting {
  return {
    version: 1,
    entryStageId: "start",
    stages: [
      stage(),
      stage({
        id: "task",
        key: "task",
        kind: "TASK",
        name: "Review",
        statusId: "s-review",
        sortOrder: 1,
        actionKey: "approve",
        assignees: [assignee()],
      }),
      stage({
        id: "end",
        key: "end",
        kind: "END",
        name: "Closed",
        statusId: "s-closed",
        sortOrder: 2,
      }),
    ],
    routes: [
      route({ id: "r-start", fromStageId: "start", toStageId: "task" }),
      route({ id: "r-end", fromStageId: "task", toStageId: "end", order: 1 }),
    ],
    ...overrides,
  };
}

describe("routing schema", () => {
  it("parses a valid routing graph with defaults", () => {
    const parsed = parseWorkflowRouting(routing());
    expect(parsed?.entryStageId).toBe("start");
    expect(parsed?.stages[1]?.assignees[0]?.kind).toBe("USER");
  });

  it("rejects an assignee without exactly one target", () => {
    const parsed = workflowRoutingSchema.safeParse(
      routing({
        stages: [
          stage({
            assignees: [
              assignee({ kind: "USER", userId: "u-1", systemRoleId: "role-1" }),
            ],
          }),
        ],
      }),
    );
    expect(parsed.success).toBe(false);
  });

  it("rejects a task without an action key", () => {
    const parsed = workflowRoutingSchema.safeParse(
      routing({
        stages: [
          stage({
            kind: "TASK",
            id: "task",
            key: "task",
            actionKey: null,
            assignees: [assignee()],
          }),
        ],
      }),
    );
    expect(parsed.success).toBe(false);
  });
});

describe("routing validation", () => {
  it("accepts a valid start-task-end graph", () => {
    expect(validateWorkflowRouting(routing(), statuses)).toEqual([]);
  });

  it("reports entry, end, unreachable, assignee and approval errors", () => {
    const messages = validateWorkflowRouting(
      routing({
        entryStageId: "missing",
        stages: [
          stage({ id: "start", statusId: "s-open" }),
          stage({
            id: "task",
            key: "task",
            kind: "TASK",
            statusId: "s-review",
            actionKey: "approve",
            requiredApprovals: 3,
            assignees: [assignee()],
          }),
          stage({
            id: "orphan",
            key: "orphan",
            kind: "TASK",
            statusId: "s-review",
            actionKey: "approve",
            assignees: [assignee({ id: "a-2" })],
          }),
        ],
        routes: [route({ fromStageId: "start", toStageId: "task" })],
      }),
      statuses,
    );
    const text = messages.map((message) => message.message).join("\n");
    expect(text).toMatch(/entry stage/i);
    expect(text).toMatch(/END/i);
    expect(text).toMatch(/unreachable|not reachable/i);
    expect(text).toMatch(/required approval/i);
  });

  it("requires a default route for an exclusive split", () => {
    const messages = validateWorkflowRouting(
      routing({
        stages: [
          stage(),
          stage({
            id: "task",
            key: "task",
            kind: "TASK",
            statusId: "s-review",
            actionKey: "approve",
            assignees: [assignee()],
          }),
          stage({ id: "split", key: "split", kind: "SPLIT", statusId: null }),
          stage({ id: "end", key: "end", kind: "END", statusId: "s-closed" }),
        ],
        routes: [
          route({ id: "r1", fromStageId: "start", toStageId: "split" }),
          route({
            id: "r2",
            fromStageId: "split",
            toStageId: "task",
            kind: "EXCLUSIVE",
            isDefault: false,
            condition: { projectIds: ["p1"], documentTypeIds: [] },
          }),
          route({
            id: "r3",
            fromStageId: "split",
            toStageId: "end",
            kind: "EXCLUSIVE",
            isDefault: false,
            condition: { projectIds: ["p2"], documentTypeIds: [] },
          }),
          route({ id: "r4", fromStageId: "task", toStageId: "end" }),
        ],
      }),
      statuses,
    );
    expect(
      messages.some((message) =>
        /default|unconditional/i.test(message.message),
      ),
    ).toBe(true);
  });

  it("rejects a cycle of ordinary task routes", () => {
    const messages = validateWorkflowRouting(
      routing({
        routes: [
          route({ id: "r-start", fromStageId: "start", toStageId: "task" }),
          route({ id: "r-loop", fromStageId: "task", toStageId: "start" }),
          route({
            id: "r-end",
            fromStageId: "task",
            toStageId: "end",
            order: 1,
          }),
        ],
      }),
      statuses,
    );
    expect(messages.some((message) => /cycle/i.test(message.message))).toBe(
      true,
    );
  });

  it("allows a reopen-only loop from a closed status", () => {
    const messages = validateWorkflowRouting(
      routing({
        stages: [
          stage(),
          stage({
            id: "open",
            key: "open",
            kind: "TASK",
            statusId: "s-open",
            actionKey: "edit",
            assignees: [assignee()],
          }),
          stage({
            id: "closed",
            key: "closed",
            kind: "TASK",
            statusId: "s-closed",
            actionKey: "reopen",
            assignees: [assignee({ id: "a-2" })],
          }),
          stage({ id: "end", key: "end", kind: "END", statusId: "s-closed" }),
        ],
        routes: [
          route({ id: "r1", fromStageId: "start", toStageId: "open" }),
          route({ id: "r2", fromStageId: "open", toStageId: "closed" }),
          route({ id: "r3", fromStageId: "closed", toStageId: "open" }),
          route({ id: "r4", fromStageId: "open", toStageId: "end", order: 1 }),
        ],
      }),
      statuses,
    );
    expect(
      messages.filter((message) => /cycle/i.test(message.message)),
    ).toEqual([]);
  });

  it("rejects leaving a closed status with a non-reopen action", () => {
    const messages = validateWorkflowRouting(
      routing({
        stages: [
          stage({ id: "start", statusId: "s-open" }),
          stage({
            id: "closed",
            key: "closed",
            kind: "TASK",
            statusId: "s-closed",
            actionKey: "edit",
            assignees: [assignee()],
          }),
          stage({ id: "end", key: "end", kind: "END", statusId: "s-closed" }),
        ],
        routes: [
          route({ id: "r1", fromStageId: "start", toStageId: "closed" }),
          route({ id: "r2", fromStageId: "closed", toStageId: "end" }),
        ],
      }),
      statuses,
    );
    expect(
      messages.some((message) => /closed status/i.test(message.message)),
    ).toBe(true);
  });

  it("checks quorum against inbound branches", () => {
    const messages = validateWorkflowRouting(
      routing({
        stages: [
          stage(),
          stage({
            id: "task",
            key: "task",
            kind: "TASK",
            statusId: "s-review",
            actionKey: "approve",
            assignees: [assignee()],
          }),
          stage({
            id: "join",
            key: "join",
            kind: "JOIN",
            joinMode: "QUORUM",
            quorum: 3,
            statusId: null,
          }),
          stage({ id: "end", key: "end", kind: "END", statusId: "s-closed" }),
        ],
        routes: [
          route({ id: "r1", fromStageId: "start", toStageId: "task" }),
          route({ id: "r2", fromStageId: "task", toStageId: "join" }),
          route({ id: "r3", fromStageId: "join", toStageId: "end" }),
        ],
      }),
      statuses,
    );
    expect(messages.some((message) => /quorum/i.test(message.message))).toBe(
      true,
    );
  });
});

describe("assignee and decision helpers", () => {
  const candidate = {
    id: "u-1",
    roleId: "role-1",
    customRoleId: "custom-1",
    departmentId: "dept-1",
  };

  it("matches every assignee kind", () => {
    expect(
      targetMatchesAssignee(
        assignee({ kind: "SYSTEM_ROLE", userId: null, systemRoleId: "role-1" }),
        candidate,
      ),
    ).toBe(true);
    expect(
      targetMatchesAssignee(
        assignee({
          kind: "CUSTOM_ROLE",
          userId: null,
          customRoleId: "custom-1",
        }),
        candidate,
      ),
    ).toBe(true);
    expect(
      targetMatchesAssignee(
        assignee({ kind: "DEPARTMENT", userId: null, departmentId: "dept-1" }),
        candidate,
      ),
    ).toBe(true);
    expect(targetMatchesAssignee(assignee(), candidate)).toBe(true);
    expect(targetMatchesAssignee(assignee({ userId: "u-2" }), candidate)).toBe(
      false,
    );
  });

  it("evaluates sequential ordered assignees one step at a time", () => {
    const task = stage({
      kind: "TASK",
      id: "task",
      key: "task",
      actionKey: "approve",
      assigneeMode: "SEQUENTIAL",
      assignees: [
        assignee({ id: "a-1", userId: "u-1", order: 0 }),
        assignee({ id: "a-2", userId: "u-2", order: 1 }),
      ],
    });
    expect(
      evaluateStageDecisions(task, [{ userId: "u-1", assigneeId: "a-1" }]),
    ).toMatchObject({ satisfied: false, remaining: 1, sequenceIndex: 1 });
    expect(
      evaluateStageDecisions(task, [
        { userId: "u-1", assigneeId: "a-1" },
        { userId: "u-2", assigneeId: "a-2" },
      ]),
    ).toMatchObject({ satisfied: true, remaining: 0 });
  });

  it("uses the configured approval count for parallel assignees", () => {
    const task = stage({
      kind: "TASK",
      id: "task",
      key: "task",
      actionKey: "approve",
      assigneeMode: "PARALLEL",
      requiredApprovals: 2,
      assignees: [
        assignee({
          id: "a-1",
          kind: "SYSTEM_ROLE",
          userId: null,
          systemRoleId: "role-1",
        }),
        assignee({
          id: "a-2",
          kind: "SYSTEM_ROLE",
          userId: null,
          systemRoleId: "role-1",
          order: 1,
        }),
        assignee({
          id: "a-3",
          kind: "SYSTEM_ROLE",
          userId: null,
          systemRoleId: "role-1",
          order: 2,
        }),
      ],
    });
    expect(
      evaluateStageDecisions(task, [{ userId: "u-1", assigneeId: "a-1" }]),
    ).toMatchObject({ satisfied: false, remaining: 1 });
    expect(
      evaluateStageDecisions(task, [
        { userId: "u-1", assigneeId: "a-1" },
        { userId: "u-2", assigneeId: "a-2" },
      ]),
    ).toMatchObject({ satisfied: true, remaining: 0 });
  });

  it("evaluates join modes over arrived branches", () => {
    expect(evaluateJoin("ALL", null, ["r1", "r2"], ["r1"])).toEqual({
      satisfied: false,
      remaining: 1,
      arrived: 1,
      required: 2,
    });
    expect(evaluateJoin("ANY", null, ["r1", "r2"], ["r2"])).toEqual({
      satisfied: true,
      remaining: 0,
      arrived: 1,
      required: 1,
    });
    expect(evaluateJoin("QUORUM", 2, ["r1", "r2", "r3"], ["r1"])).toEqual({
      satisfied: false,
      remaining: 1,
      arrived: 1,
      required: 2,
    });
  });
});

describe("route selection and traversal", () => {
  const context = {
    matter: { projectId: "p1" },
    cleanDocumentTypeIds: ["dt-1"],
  };

  it("selects a matching exclusive branch and falls back to the default", () => {
    const graph = routing({
      stages: [
        stage(),
        stage({ id: "split", key: "split", kind: "SPLIT", statusId: null }),
        stage({
          id: "a",
          key: "a",
          kind: "TASK",
          actionKey: "approve",
          statusId: "s-review",
          assignees: [assignee()],
        }),
        stage({
          id: "b",
          key: "b",
          kind: "TASK",
          actionKey: "approve",
          statusId: "s-review",
          assignees: [assignee()],
        }),
        stage({ id: "end", key: "end", kind: "END", statusId: "s-closed" }),
      ],
      routes: [
        route({ id: "r1", fromStageId: "start", toStageId: "split" }),
        route({
          id: "r2",
          fromStageId: "split",
          toStageId: "a",
          kind: "EXCLUSIVE",
          isDefault: false,
          condition: { projectIds: ["p1"], documentTypeIds: [] },
        }),
        route({
          id: "r3",
          fromStageId: "split",
          toStageId: "b",
          kind: "EXCLUSIVE",
          isDefault: true,
        }),
        route({ id: "r4", fromStageId: "a", toStageId: "end" }),
        route({ id: "r5", fromStageId: "b", toStageId: "end" }),
      ],
    });
    expect(
      selectRoutes(graph, "split", context).map((itemRoute) => itemRoute.id),
    ).toEqual(["r2"]);
    expect(
      selectRoutes(graph, "split", {
        matter: { projectId: "p9" },
        cleanDocumentTypeIds: [],
      }).map((itemRoute) => itemRoute.id),
    ).toEqual(["r3"]);
  });

  it("matches project and document conditions", () => {
    expect(
      routeConditionMatches(
        { projectIds: [], documentTypeIds: [] },
        { projectId: "p1" },
        [],
      ),
    ).toBe(true);
    expect(
      routeConditionMatches(
        { projectIds: ["p2"], documentTypeIds: [] },
        { projectId: "p1" },
        [],
      ),
    ).toBe(false);
    expect(
      routeConditionMatches(
        { projectIds: [], documentTypeIds: ["dt-2"] },
        { projectId: "p1" },
        ["dt-1"],
      ),
    ).toBe(false);
  });

  it("finds initial tasks without persisted tokens", () => {
    const tasks = initialRoutingTasks(routing(), context);
    expect(tasks).toEqual([
      { stageId: "task", branchKey: "start/r-start", viaRouteId: "r-start" },
    ]);
  });
});

describe("transition matrix conversion", () => {
  const transition = (
    id: string,
    fromStatusId: string,
    toStatusId: string,
    actionKey: "approve" | "close",
  ) => ({
    id,
    fromStatusId,
    toStatusId,
    actionKey,
    label: `Action ${id}`,
    isActive: true,
    approvalMode: "ONE" as const,
    requiresRemarks: false,
    requiresClosureDocument: false,
    requiresSupportingDocument: false,
    allowedRoles: [{ id: "role-1" }],
    targets: [],
  });

  it("converts a single path into start, task and end stages", () => {
    const converted = routingFromTransitionMatrix({
      statuses: [
        {
          id: "s-open",
          name: "Open",
          category: "OPEN",
          isInitial: true,
          isActive: true,
          sortOrder: 0,
        },
        {
          id: "s-closed",
          name: "Closed",
          category: "CLOSED",
          isInitial: false,
          isActive: true,
          sortOrder: 1,
        },
      ],
      transitions: [transition("t-1", "s-open", "s-closed", "close")],
    });
    expect(converted.stages.map((stage) => stage.kind).sort()).toEqual([
      "END",
      "START",
      "TASK",
    ]);
    expect(converted.routes).toHaveLength(2);
    expect(validateWorkflowRouting(converted, statuses)).toEqual([]);
  });

  it("adds a synthetic reopen task for a closed status", () => {
    const converted = routingFromTransitionMatrix({
      statuses: [
        {
          id: "s-open",
          name: "Open",
          category: "OPEN",
          isInitial: true,
          isActive: true,
          sortOrder: 0,
        },
        {
          id: "s-closed",
          name: "Closed",
          category: "CLOSED",
          isInitial: false,
          isActive: true,
          sortOrder: 1,
        },
      ],
      transitions: [
        transition("t-close", "s-open", "s-closed", "close"),
        {
          ...transition("t-reopen", "s-closed", "s-open", "close"),
          actionKey: "reopen" as const,
          label: "Reopen",
        },
      ],
    });
    expect(
      converted.stages.some(
        (stage) => stage.actionKey === "reopen" && stage.kind === "TASK",
      ),
    ).toBe(true);
    expect(
      validateWorkflowRouting(converted, statuses).filter((message) =>
        message.message.includes("not reachable"),
      ),
    ).toEqual([]);
  });

  it("inserts a split when one status has multiple actions", () => {
    const converted = routingFromTransitionMatrix({
      statuses: [
        {
          id: "s-open",
          name: "Open",
          category: "OPEN",
          isInitial: true,
          isActive: true,
          sortOrder: 0,
        },
        {
          id: "s-review",
          name: "Review",
          category: "OPEN",
          isInitial: false,
          isActive: true,
          sortOrder: 1,
        },
        {
          id: "s-closed",
          name: "Closed",
          category: "CLOSED",
          isInitial: false,
          isActive: true,
          sortOrder: 2,
        },
      ],
      transitions: [
        transition("t-1", "s-open", "s-review", "approve"),
        transition("t-2", "s-open", "s-closed", "close"),
        transition("t-3", "s-review", "s-closed", "close"),
      ],
    });
    expect(converted.stages.some((stage) => stage.kind === "SPLIT")).toBe(true);
    expect(
      converted.routes.filter((route) => route.fromStageId === "split:s-open"),
    ).toHaveLength(2);
  });
});

describe("version remapping", () => {
  it("keeps tokens whose stage key survives and restarts missing stages", () => {
    const oldGraph = routing();
    const newGraph = routing({
      entryStageId: "start-v2",
      stages: [
        stage({ id: "start-v2", key: "start" }),
        stage({
          id: "task-v2",
          key: "task",
          kind: "TASK",
          statusId: "s-review",
          actionKey: "approve",
          assignees: [assignee()],
        }),
        stage({ id: "end-v2", key: "end", kind: "END", statusId: "s-closed" }),
      ],
      routes: [
        route({
          id: "r-start-v2",
          fromStageId: "start-v2",
          toStageId: "task-v2",
        }),
        route({ id: "r-end-v2", fromStageId: "task-v2", toStageId: "end-v2" }),
      ],
    });
    const remapped = remapRoutingInstance(oldGraph, newGraph, [
      {
        stageId: "task",
        stageKey: "task",
        branchKey: "start/r-start",
        status: "ACTIVE",
      },
    ]);
    expect(remapped.restarted).toBe(false);
    expect(remapped.tokens[0]).toMatchObject({
      stageId: "task-v2",
      status: "ACTIVE",
    });

    const restarted = remapRoutingInstance(oldGraph, newGraph, [
      {
        stageId: "gone",
        stageKey: "gone",
        branchKey: "start/r-start",
        status: "ACTIVE",
      },
    ]);
    expect(restarted.restarted).toBe(true);
    expect(restarted.tokens).toEqual([
      {
        stageId: "task-v2",
        stageKey: "task",
        branchKey: "start/r-start-v2",
        status: "ACTIVE",
        splitGroup: null,
        splitOrder: null,
      },
    ]);
  });
});
