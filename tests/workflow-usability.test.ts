import type { Action } from "@/generated/prisma/client";
import { describe, expect, it } from "vitest";
import {
  WORKFLOW_TEMPLATES,
  addDecision,
  addStep,
  assigneeSummary,
  createRoutingFromTemplate,
  duplicateStep,
  moveStep,
  plainActionLabel,
  plainAssigneeLabel,
  plainConditionLabel,
  plainJoinLabel,
  plainValidationMessages,
  removeStep,
  updateDecision,
  updateStep,
  updateWait,
  workflowRoutingSignature,
  type WorkflowDesignerOptions,
} from "@/lib/workflow-usability";
import {
  evaluateJoin,
  routingStageByKey,
  validateWorkflowRouting,
} from "@/lib/workflow-routing";
import { simulateWorkflow } from "@/lib/workflow-simulation";
import { computePublishImpact } from "@/lib/workflow-publish";

const options: WorkflowDesignerOptions = {
  statuses: [
    {
      value: "status-open",
      label: "Active/Open",
      category: "OPEN",
      isInitial: true,
    },
    {
      value: "status-review",
      label: "Under Review",
      category: "OPEN",
      isInitial: false,
    },
    {
      value: "status-closed",
      label: "Verified and Closed",
      category: "CLOSED",
      isInitial: false,
    },
  ],
  roles: [
    { value: "role-pm", label: "Project Manager", key: "PROJECT_MANAGER" },
    { value: "role-ho", label: "HO User", key: "HO_USER" },
    { value: "role-admin", label: "Super Admin", key: "SUPER_ADMIN" },
  ],
  customRoles: [{ value: "custom-legal", label: "Legal reviewer" }],
  departments: [{ value: "dept-legal", label: "Legal team" }],
  users: [
    { value: "user-pm", label: "Priya Manager" },
    { value: "user-ho", label: "Hari Officer" },
  ],
  projects: [
    { value: "project-a", label: "Northern Expressway" },
    { value: "project-b", label: "Southern Corridor" },
  ],
  documentTypes: [
    { value: "doc-completion", label: "Completion certificate" },
    { value: "doc-closure", label: "Closure document" },
  ],
  people: [
    {
      value: "user-pm",
      label: "Priya Manager",
      roleId: "role-pm",
      roleKey: "PROJECT_MANAGER",
      roleName: "Project Manager",
      customRoleId: null,
      departmentId: null,
      isActive: true,
      actions: ["view", "submit", "edit", "reopen_request"],
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: [
            "view",
            "submit",
            "edit",
            "approve",
            "verify",
            "close",
            "reopen",
            "reopen_request",
          ],
        },
      ],
    },
    {
      value: "user-ho",
      label: "Hari Officer",
      roleId: "role-ho",
      roleKey: "HO_USER",
      roleName: "HO User",
      customRoleId: null,
      departmentId: "dept-legal",
      isActive: true,
      actions: ["view", "verify", "approve", "close", "reopen"],
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: [
            "view",
            "submit",
            "edit",
            "approve",
            "verify",
            "close",
            "reopen",
            "reopen_request",
          ],
        },
      ],
    },
    {
      value: "user-legal",
      label: "Leela Legal",
      roleId: "role-pm",
      roleKey: "PROJECT_MANAGER",
      roleName: "Project Manager",
      customRoleId: "custom-legal",
      departmentId: "dept-legal",
      isActive: true,
      actions: ["view", "approve"],
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["view", "approve"],
        },
      ],
    },
  ],
};

const statuses = options.statuses.map((status) => ({
  id: status.value,
  category: status.category,
  isInitial: status.isInitial,
  isActive: true,
}));

describe("plain language", () => {
  it("uses plain terms for actions, assignees, joins and conditions", () => {
    expect(plainActionLabel("approve")).toBe("Approve");
    expect(plainActionLabel("reopen_request")).toBe("Ask to reopen");
    expect(plainJoinLabel("ALL", null)).toBe("Wait for every path");
    expect(plainJoinLabel("ANY", null)).toBe("Wait for any one path");
    expect(plainJoinLabel("QUORUM", 2)).toBe("Wait for 2 paths");
    expect(
      plainAssigneeLabel(
        {
          id: "a-1",
          kind: "SYSTEM_ROLE",
          systemRoleId: "role-ho",
          customRoleId: null,
          departmentId: null,
          userId: null,
          order: 0,
          isActive: true,
        },
        options,
      ),
    ).toBe("HO User role");
    expect(
      plainConditionLabel(
        { projectIds: ["project-a"], documentTypeIds: ["doc-closure"] },
        options,
      ),
    ).toBe("Northern Expressway · Closure document");
    expect(
      plainConditionLabel({ projectIds: [], documentTypeIds: [] }, options),
    ).toBe("Every claim (fallback path)");
  });

  it("translates engine validation into readable messages", () => {
    const routing = createRoutingFromTemplate("simple-approval", options);
    const broken = {
      ...routing,
      stages: routing.stages.map((stage) =>
        stage.kind === "TASK" ? { ...stage, assignees: [] } : stage,
      ),
    };
    const messages = plainValidationMessages(broken, statuses).join("\n");
    expect(messages).toMatch(/add at least one person or team/i);
    expect(messages).not.toMatch(/TASK|START|END|assignee|stage/i);
  });
});

describe("workflow templates", () => {
  it("offers the six approved starting points", () => {
    expect(WORKFLOW_TEMPLATES.map((template) => template.id)).toEqual([
      "submit-review-close",
      "simple-approval",
      "parallel-sign-off",
      "ordered-approvals",
      "project-document-branch",
      "reopen",
    ]);
  });

  it.each(WORKFLOW_TEMPLATES.map((template) => template.id))(
    "%s produces a valid workflow",
    (templateId) => {
      const routing = createRoutingFromTemplate(templateId, options);
      expect(validateWorkflowRouting(routing, statuses)).toEqual([]);
    },
  );

  it("keeps both branch steps staffed when only one role has members", () => {
    const sparse: WorkflowDesignerOptions = {
      ...options,
      roles: [options.roles[0]!],
      customRoles: [],
      departments: [],
      users: [options.users[0]!],
      people: [options.people[0]!],
    };
    const branch = createRoutingFromTemplate("project-document-branch", sparse);
    expect(validateWorkflowRouting(branch, statuses)).toEqual([]);
    const decision = addDecision(
      createRoutingFromTemplate("simple-approval", sparse),
      sparse,
      "choose-one",
    );
    expect(validateWorkflowRouting(decision.routing, statuses)).toEqual([]);
  });

  it("models parallel, ordered, branch and reopen behaviour", () => {
    const parallel = createRoutingFromTemplate("parallel-sign-off", options);
    const parallelTask = parallel.stages.find(
      (stage) => stage.kind === "TASK" && stage.actionKey === "approve",
    );
    expect(parallelTask?.assigneeMode).toBe("PARALLEL");

    const ordered = createRoutingFromTemplate("ordered-approvals", options);
    const orderedTask = ordered.stages.find(
      (stage) => stage.kind === "TASK" && stage.actionKey === "approve",
    );
    expect(orderedTask?.assigneeMode).toBe("SEQUENTIAL");
    expect(orderedTask?.requiredApprovals ?? null).toBeNull();

    const branch = createRoutingFromTemplate(
      "project-document-branch",
      options,
    );
    const split = branch.stages.find((stage) => stage.kind === "SPLIT");
    const join = branch.stages.find((stage) => stage.kind === "JOIN");
    expect(split).toBeDefined();
    expect(join?.joinMode).toBe("ANY");
    expect(
      branch.routes.filter((route) => route.fromStageId === split?.id).length,
    ).toBe(2);

    const reopen = createRoutingFromTemplate("reopen", options);
    expect(
      reopen.stages.some(
        (stage) => stage.kind === "TASK" && stage.actionKey === "reopen",
      ),
    ).toBe(true);
  });
});

describe("stable signatures and editable steps", () => {
  it("ignores array ordering that does not change behaviour", () => {
    const routing = createRoutingFromTemplate("simple-approval", options);
    const reordered = {
      ...routing,
      stages: [...routing.stages].reverse(),
      routes: [...routing.routes].reverse(),
    };
    expect(workflowRoutingSignature(reordered)).toBe(
      workflowRoutingSignature(routing),
    );
    const changed = {
      ...routing,
      stages: routing.stages.map((stage) =>
        stage.kind === "TASK"
          ? { ...stage, name: `${stage.name} changed` }
          : stage,
      ),
    };
    expect(workflowRoutingSignature(changed)).not.toBe(
      workflowRoutingSignature(routing),
    );
  });

  it("adds, edits, duplicates, moves and removes a linear step", () => {
    const base = createRoutingFromTemplate("simple-approval", options);
    const added = addStep(base, options);
    expect(added.stageId).toBeTruthy();
    expect(added.routing.stages.length).toBe(base.stages.length + 1);
    expect(validateWorkflowRouting(added.routing, statuses)).toEqual([]);

    const edited = updateStep(
      added.routing,
      added.routing.stages.find((stage) => stage.id === added.stageId)!,
    );
    expect(edited).toBeTruthy();

    const duplicated = duplicateStep(added.routing, added.stageId, options) as {
      routing: typeof added.routing;
      stageId: string;
    };
    expect(duplicated.routing.stages.length).toBe(
      added.routing.stages.length + 1,
    );
    expect(validateWorkflowRouting(duplicated.routing, statuses)).toEqual([]);

    const moved = moveStep(duplicated.routing, duplicated.stageId, -1);
    expect(moved.moved).toBe(true);
    expect(validateWorkflowRouting(moved.routing, statuses)).toEqual([]);

    const removed = removeStep(moved.routing, duplicated.stageId);
    expect(removed.removed).toBe(true);
    expect(validateWorkflowRouting(removed.routing, statuses)).toEqual([]);
  });
});

describe("decisions and waits", () => {
  it("adds a choose-one decision with two paths and a wait", () => {
    const base = createRoutingFromTemplate("simple-approval", options);
    const decision = addDecision(base, options, "choose-one");
    expect(decision.routing.stages.length).toBeGreaterThan(
      base.stages.length + 2,
    );
    expect(validateWorkflowRouting(decision.routing, statuses)).toEqual([]);
    const split = decision.routing.stages.find(
      (stage) => stage.id === decision.splitId,
    );
    const join = decision.routing.stages.find(
      (stage) => stage.id === decision.joinId,
    );
    expect(split?.kind).toBe("SPLIT");
    expect(join?.joinMode).toBe("ANY");
  });

  it("updates path conditions and the wait rule", () => {
    const base = createRoutingFromTemplate("simple-approval", options);
    const decision = addDecision(base, options, "parallel");
    const updated = updateDecision(
      decision.routing,
      decision.splitId,
      {
        name: "Route by project",
        branches: [
          {
            routeId: decision.routing.routes.find(
              (route) =>
                route.fromStageId === decision.splitId && route.order === 0,
            )!.id,
            projectId: "project-a",
            documentTypeId: null,
          },
          {
            routeId: decision.routing.routes.find(
              (route) =>
                route.fromStageId === decision.splitId && route.order === 1,
            )!.id,
            projectId: null,
            documentTypeId: null,
          },
        ],
      },
      options,
    );
    expect(updated).not.toBeNull();
    expect(validateWorkflowRouting(updated!, statuses)).toEqual([]);

    const waited = updateWait(updated!, decision.joinId, {
      mode: "QUORUM",
      quorum: 1,
    });
    const join = waited.stages.find((stage) => stage.id === decision.joinId);
    expect(join?.joinMode).toBe("QUORUM");
    expect(join?.quorum).toBe(1);
  });

  it("rejects a choose-one decision that waits for every path", () => {
    const base = createRoutingFromTemplate("simple-approval", options);
    const decision = addDecision(base, options, "choose-one");
    const broken = updateWait(decision.routing, decision.joinId, {
      mode: "ALL",
      quorum: null,
    });
    const messages = validateWorkflowRouting(broken, statuses)
      .map((message) => message.message)
      .join("\n");
    expect(messages).toMatch(
      /choose one path|only one path|wait for every path/i,
    );
  });
});

describe("people summary", () => {
  it("counts members and warns when nobody can approve", () => {
    const routing = createRoutingFromTemplate("parallel-sign-off", options);
    const task = routing.stages.find(
      (stage) => stage.kind === "TASK" && stage.actionKey === "approve",
    )!;
    const summaries = task.assignees.map((assignee) =>
      assigneeSummary(assignee, task.actionKey!, options.people),
    );
    expect(summaries.some((summary) => summary.memberCount > 0)).toBe(true);
    expect(summaries.some((summary) => summary.permittedCount > 0)).toBe(true);
    expect(
      assigneeSummary(
        {
          id: "a-missing",
          kind: "CUSTOM_ROLE",
          systemRoleId: null,
          customRoleId: "custom-missing",
          departmentId: null,
          userId: null,
          order: 0,
          isActive: true,
        },
        "approve",
        options.people,
      ).warning,
    ).toMatch(/no active people/i);
  });
});

describe("join denominator", () => {
  it("reports the required denominator for every wait rule", () => {
    expect(evaluateJoin("ALL", null, ["a", "b"], ["a"])).toMatchObject({
      required: 2,
      arrived: 1,
      satisfied: false,
    });
    expect(evaluateJoin("ANY", null, ["a", "b"], ["b"])).toMatchObject({
      required: 1,
      arrived: 1,
      satisfied: true,
    });
    expect(evaluateJoin("QUORUM", 2, ["a", "b", "c"], ["a"])).toMatchObject({
      required: 2,
      arrived: 1,
      satisfied: false,
    });
  });
});

describe("simulation", () => {
  const matter = {
    label: "CLM-001",
    entityId: "entity-1",
    projectId: "project-a",
    projectName: "Northern Expressway",
    claimTypeId: "claim-1",
    claimTypeName: "Change of scope",
    statusId: "status-open",
    statusName: "Active/Open",
    statusCategory: "OPEN" as const,
    cleanDocumentTypeIds: ["doc-closure"],
    cleanDocumentIds: ["document-1"],
    closureDocumentIds: ["document-1"],
    lastSubmitUserId: "user-pm",
  };

  it("shows people, approvals, paths and final status for a parallel sign-off", () => {
    const routing = createRoutingFromTemplate("parallel-sign-off", options);
    const result = simulateWorkflow({
      routing,
      statuses: options.statuses,
      people: options.people,
      matter,
    });
    expect(result.blockers).toEqual([]);
    expect(result.events.some((event) => event.kind === "approval")).toBe(true);
    expect(result.events.some((event) => event.kind === "finish")).toBe(true);
    expect(result.finalStatusName).toBe("Verified and Closed");
    expect(result.events.map((event) => event.detail ?? "").join(" ")).toMatch(
      /Hari Officer|Leela Legal/,
    );
  });

  it("shows the chosen branch and a readable wait count", () => {
    const routing = createRoutingFromTemplate(
      "project-document-branch",
      options,
    );
    const result = simulateWorkflow({
      routing,
      statuses: options.statuses,
      people: options.people,
      matter,
    });
    expect(result.blockers).toEqual([]);
    expect(result.events.some((event) => event.kind === "branch")).toBe(true);
    expect(result.events.some((event) => event.kind === "wait")).toBe(true);
  });

  it("blocks a step that needs a clean supporting document when the claim has none", () => {
    const routing = createRoutingFromTemplate("simple-approval", options);
    const result = simulateWorkflow({
      routing,
      statuses: options.statuses,
      people: options.people,
      matter: { ...matter, cleanDocumentIds: [] },
    });
    expect(result.blockers.join(" ")).toMatch(/clean supporting document/i);
  });

  it("matches an entity-scoped allow grant for the claim entity", () => {
    const routing = createRoutingFromTemplate("simple-approval", options);
    const entityPerson = {
      ...options.people[1]!,
      scopeGrants: [
        {
          effect: "ALLOW" as const,
          entityId: "entity-1",
          projectId: null,
          claimTypeId: null,
          actions: ["view", "approve", "verify", "close"] as Action[],
        },
      ],
    };
    const result = simulateWorkflow({
      routing,
      statuses: options.statuses,
      people: [options.people[0]!, entityPerson],
      matter,
    });
    expect(result.blockers).toEqual([]);
  });

  it("walks a reopen path from a closed claim", () => {
    const routing = createRoutingFromTemplate("reopen", options);
    const result = simulateWorkflow({
      routing,
      statuses: options.statuses,
      people: options.people,
      matter: {
        ...matter,
        statusId: "status-closed",
        statusName: "Verified and Closed",
        statusCategory: "CLOSED",
      },
      mode: "reopen",
    });
    expect(result.blockers).toEqual([]);
    expect(result.events.some((event) => event.kind === "start")).toBe(true);
    expect(result.events.some((event) => event.kind === "finish")).toBe(true);
  });

  it("reports a blocker when no eligible person can approve", () => {
    const routing = createRoutingFromTemplate("simple-approval", options);
    const blocked = {
      ...routing,
      stages: routing.stages.map((stage) =>
        stage.kind === "TASK" && stage.actionKey === "approve"
          ? {
              ...stage,
              assignees: [
                {
                  id: "a-missing",
                  kind: "USER" as const,
                  systemRoleId: null,
                  customRoleId: null,
                  departmentId: null,
                  userId: "inactive-user",
                  order: 0,
                  isActive: true,
                },
              ],
            }
          : stage,
      ),
    };
    const result = simulateWorkflow({
      routing: blocked,
      statuses: options.statuses,
      people: options.people,
      matter,
    });
    expect(result.blockers.length).toBeGreaterThan(0);
    expect(result.blockers.join(" ")).toMatch(/no one/i);
  });
});

describe("publish impact", () => {
  it("separates continuing claims from claims that must restart", () => {
    const routing = createRoutingFromTemplate("simple-approval", options);
    const reviewKey = routingStageByKey(routing, "approve")?.key ?? "approve";
    const impact = computePublishImpact(routing, [
      {
        label: "CLM-001",
        activeStageKeys: [reviewKey],
      },
      {
        label: "CLM-002",
        activeStageKeys: ["deleted-step"],
      },
      {
        label: "CLM-003",
        activeStageKeys: [],
      },
    ]);
    expect(impact.continuing).toEqual(["CLM-001", "CLM-003"]);
    expect(impact.restarting).toEqual(["CLM-002"]);
  });
});
