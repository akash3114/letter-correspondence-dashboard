import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { Action, Prisma, RoleKey } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import type { WorkflowRouting } from "@/lib/workflow-routing";
import { db } from "./support/test-db";

const actor = vi.hoisted(() => ({ user: null as CurrentUser | null }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => actor.user,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const suffix = randomUUID();
const matterIds: string[] = [];
const configIds: string[] = [];
let roleId: string;
let pmId: string;
let hoId: string;
let entityId: string;
let projectId: string;
let claimTypeId: string;
let raisedById: string;
let statusOpenId: string;
let statusReviewId: string;
let statusClosedId: string;

function userObject(id: string, name: string): CurrentUser {
  return {
    id,
    username: name,
    displayName: name,
    email: null,
    authSource: "LOCAL",
    mustChangePassword: false,
    role: {
      id: roleId,
      key: "SUPER_ADMIN" as RoleKey,
      name: "Super Admin",
      permissions: [],
    },
    departmentId: null,
    customRoleId: null,
    scopeGrants: [],
  } satisfies CurrentUser;
}

function snapshot(statuses: Prisma.InputJsonValue[], routing: WorkflowRouting) {
  return {
    statuses,
    transitions: [],
    targets: [],
    conditions: [],
    roles: [],
    customRoles: [],
    routing,
  };
}

function routingGraph(options: {
  reviewName?: string;
  assigneeMode?: "SEQUENTIAL" | "PARALLEL";
  requiredApprovals: number;
  assignees: { id: string; userId: string; order: number }[];
  split?: boolean;
  splitKind?: "PARALLEL" | "SEQUENTIAL";
  splitEnds?: boolean;
}): WorkflowRouting {
  const reviewId = "stage-review";
  const endId = "stage-end";
  const taskA = "stage-a";
  const taskB = "stage-b";
  const joinId = "stage-join";
  const startStage = {
    id: "stage-start",
    key: "start",
    kind: "START" as const,
    name: "Start",
    statusId: statusOpenId,
    sortOrder: 0,
    isActive: true,
    actionKey: null,
    assigneeMode: "PARALLEL" as const,
    requiredApprovals: null,
    joinMode: null,
    quorum: null,
    requiresRemarks: false,
    requiresClosureDocument: false,
    requiresSupportingDocument: false,
    assignees: [],
  };
  const endStage = {
    id: endId,
    key: "end",
    kind: "END" as const,
    name: "Closed",
    statusId: statusClosedId,
    sortOrder: 9,
    isActive: true,
    actionKey: null,
    assigneeMode: "PARALLEL" as const,
    requiredApprovals: null,
    joinMode: null,
    quorum: null,
    requiresRemarks: false,
    requiresClosureDocument: false,
    requiresSupportingDocument: false,
    assignees: [],
  };
  const assignees = options.assignees.map((assignee) => ({
    id: assignee.id,
    kind: "USER" as const,
    systemRoleId: null,
    customRoleId: null,
    departmentId: null,
    userId: assignee.userId,
    order: assignee.order,
    isActive: true,
  }));
  const task = (id: string, key: string, sortOrder: number) => ({
    id,
    key,
    kind: "TASK" as const,
    name: options.reviewName ?? "Review",
    statusId: statusReviewId,
    sortOrder,
    isActive: true,
    actionKey: "approve" as Action,
    assigneeMode: options.assigneeMode ?? ("PARALLEL" as const),
    requiredApprovals: options.requiredApprovals,
    joinMode: null,
    quorum: null,
    requiresRemarks: false,
    requiresClosureDocument: false,
    requiresSupportingDocument: false,
    assignees,
  });
  const baseRoute = (
    id: string,
    fromStageId: string,
    toStageId: string,
    kind: "SEQUENTIAL" | "PARALLEL" | "EXCLUSIVE" = "SEQUENTIAL",
    order = 0,
  ) => ({
    id,
    fromStageId,
    toStageId,
    kind,
    order,
    isDefault: true,
    isActive: true,
    condition: null,
  });
  if (!options.split) {
    return {
      version: 1,
      entryStageId: startStage.id,
      stages: [startStage, task(reviewId, "review", 1), endStage],
      routes: [
        baseRoute("route-start", startStage.id, reviewId),
        baseRoute("route-end", reviewId, endId),
      ],
    };
  }
  return {
    version: 1,
    entryStageId: startStage.id,
    stages: [
      startStage,
      {
        ...startStage,
        id: "stage-split",
        key: "split",
        kind: "SPLIT",
        name: "Split",
        statusId: null,
        sortOrder: 1,
      },
      task(taskA, "task-a", 2),
      { ...task(taskB, "task-b", 3), name: "Review B" },
      {
        ...startStage,
        id: joinId,
        key: "join",
        kind: "JOIN",
        name: "Join",
        statusId: null,
        sortOrder: 4,
        joinMode: "ALL",
        quorum: 1,
      },
      endStage,
    ],
    routes: [
      baseRoute("route-start-split", startStage.id, "stage-split"),
      baseRoute(
        "route-split-a",
        "stage-split",
        taskA,
        options.splitKind ?? "PARALLEL",
        0,
      ),
      baseRoute(
        "route-split-b",
        "stage-split",
        taskB,
        options.splitKind ?? "PARALLEL",
        1,
      ),
      baseRoute("route-a-join", taskA, options.splitEnds ? endId : joinId),
      baseRoute("route-b-join", taskB, options.splitEnds ? endId : joinId),
      baseRoute("route-join-end", joinId, endId),
    ],
  };
}

async function createPublished(routing: WorkflowRouting): Promise<string> {
  const version = await db.workflowConfigVersion.create({
    data: {
      version: 800_000 + Math.floor(Math.random() * 100_000),
      status: "PUBLISHED",
      snapshot: snapshot(
        [
          {
            id: statusOpenId,
            name: "Dynamic Open",
            category: "OPEN",
            isInitial: true,
            isActive: true,
            sortOrder: 0,
          },
          {
            id: statusReviewId,
            name: "Dynamic Review",
            category: "OPEN",
            isInitial: false,
            isActive: true,
            sortOrder: 1,
          },
          {
            id: statusClosedId,
            name: "Dynamic Closed",
            category: "CLOSED",
            isInitial: false,
            isActive: true,
            sortOrder: 2,
          },
        ],
        routing,
      ),
      createdBy: pmId,
      publishedBy: pmId,
      publishedAt: new Date(),
    },
  });
  configIds.push(version.id);
  return version.id;
}

async function createMatter(configId: string | null): Promise<string> {
  const matter = await db.matter.create({
    data: {
      number: `DYN-${suffix}-${matterIds.length}`,
      projectId,
      entityId,
      claimTypeId,
      subject: "Dynamic routing test",
      raisedById,
      raisedAgainstId: raisedById,
      statusId: statusOpenId,
      workflowConfigVersionId: configId,
      ageingStartDate: new Date("2026-01-01T00:00:00.000Z"),
      initialClaimedAmount: 100n,
      currentClaimedAmount: 100n,
      createdBy: pmId,
      updatedBy: pmId,
    },
  });
  matterIds.push(matter.id);
  return matter.id;
}

beforeAll(async () => {
  const existingRole = await db.role.findUnique({
    where: { key: "SUPER_ADMIN" },
  });
  const role =
    existingRole ??
    (await db.role.create({
      data: { key: "SUPER_ADMIN", name: "Super Admin" },
    }));
  roleId = role.id;
  const pm = await db.user.create({
    data: {
      username: `dyn-pm-${suffix}`,
      displayName: "Dynamic PM",
      passwordHash: "test",
      roleId: role.id,
      mustChangePassword: false,
    },
  });
  pmId = pm.id;
  const ho = await db.user.create({
    data: {
      username: `dyn-ho-${suffix}`,
      displayName: "Dynamic HO",
      passwordHash: "test",
      roleId: role.id,
      mustChangePassword: false,
    },
  });
  hoId = ho.id;
  const entity = await db.entity.create({
    data: { code: `DYN-${suffix}`, name: "Dynamic Entity" },
  });
  entityId = entity.id;
  const project = await db.project.create({
    data: {
      entityId,
      code: `DYN-P-${suffix}`,
      name: "Dynamic Project",
    },
  });
  projectId = project.id;
  const claimType = await db.claimType.create({
    data: { code: `DYN-C-${suffix}`, name: "Dynamic Claim" },
  });
  claimTypeId = claimType.id;
  const party = await db.party.create({
    data: { name: `Dynamic Party ${suffix}`, kind: "NHAI" },
  });
  raisedById = party.id;
  const statuses = await Promise.all(
    [
      ["Dynamic Open", "OPEN", true, 0],
      ["Dynamic Review", "OPEN", false, 1],
      ["Dynamic Closed", "CLOSED", false, 2],
    ].map(([name, category, isInitial, sortOrder]) =>
      db.status.create({
        data: {
          name: `${name} ${suffix}`,
          category: category as "OPEN" | "CLOSED",
          isInitial: Boolean(isInitial),
          sortOrder: Number(sortOrder),
        },
      }),
    ),
  );
  [statusOpenId, statusReviewId, statusClosedId] = statuses.map(
    (status) => status.id,
  );
  actor.user = userObject(pmId, "Dynamic PM");
});

afterAll(async () => {
  if (matterIds.length > 0) {
    const instances = await db.workflowInstance.findMany({
      where: { matterId: { in: matterIds } },
      select: { id: true },
    });
    const instanceIds = instances.map((instance) => instance.id);
    await db.workflowStageDecision.deleteMany({
      where: { instanceId: { in: instanceIds } },
    });
    await db.workflowRoutingEvent.deleteMany({
      where: { instanceId: { in: instanceIds } },
    });
    await db.workflowToken.deleteMany({
      where: { instanceId: { in: instanceIds } },
    });
    await db.workflowInstance.deleteMany({
      where: { id: { in: instanceIds } },
    });
    await db.workflowEvent.deleteMany({
      where: { matterId: { in: matterIds } },
    });
    await db.auditEvent.deleteMany({ where: { entityId: { in: matterIds } } });
    await db.matter.deleteMany({ where: { id: { in: matterIds } } });
  }
  if (configIds.length > 0) {
    // Published rows are immutable in production; this isolated test database
    // may disable the guard only while removing this run's own fixtures.
    await db.$executeRawUnsafe(
      'ALTER TABLE "WorkflowConfigVersion" DISABLE TRIGGER "WorkflowConfigVersion_published_immutable"',
    );
    try {
      await db.workflowConfigVersion.deleteMany({
        where: {
          OR: [
            { id: { in: configIds } },
            { createdBy: { in: [pmId, hoId] } },
            { publishedBy: { in: [pmId, hoId] } },
          ],
        },
      });
    } finally {
      await db.$executeRawUnsafe(
        'ALTER TABLE "WorkflowConfigVersion" ENABLE TRIGGER "WorkflowConfigVersion_published_immutable"',
      );
    }
  }
  await db.auditEvent.deleteMany({
    where: { userId: { in: [pmId, hoId] } },
  });
  await db.user.deleteMany({ where: { id: { in: [pmId, hoId] } } });
  await db.status.deleteMany({
    where: { id: { in: [statusOpenId, statusReviewId, statusClosedId] } },
  });
  await db.party.deleteMany({ where: { id: raisedById } });
  await db.claimType.deleteMany({ where: { id: claimTypeId } });
  await db.project.deleteMany({ where: { id: projectId } });
  await db.entity.deleteMany({ where: { id: entityId } });
  await db.$disconnect();
});

describe("dynamic routing runtime", () => {
  test("parallel approvals complete at the configured count and repeat submissions are idempotent", async () => {
    const configId = await createPublished(
      routingGraph({
        requiredApprovals: 2,
        assignees: [
          { id: "a-pm", userId: pmId, order: 0 },
          { id: "a-ho", userId: hoId, order: 1 },
        ],
      }),
    );
    const matterId = await createMatter(configId);
    const pm = userObject(pmId, "Dynamic PM");

    const first = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "stage-review" });
    expect(first).toMatchObject({
      ok: true,
      pending: true,
      approvalsRemaining: 1,
    });

    const instance = await db.workflowInstance.findUniqueOrThrow({
      where: { matterId },
      include: { decisions: true, tokens: true },
    });
    const activeToken = instance.tokens.find(
      (token) => token.stageId === "stage-review" && token.status === "ACTIVE",
    );
    const repeat = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", {
      taskId: activeToken?.id,
      stageId: "stage-review",
    });
    expect(repeat).toMatchObject({
      ok: true,
      pending: true,
      approvalsRemaining: 1,
    });
    expect(
      await db.workflowStageDecision.count({
        where: { instanceId: instance.id },
      }),
    ).toBe(1);
    expect(
      await db.auditEvent.count({
        where: { entityId: matterId, action: "workflow.task_decision" },
      }),
    ).toBe(1);

    const ho = userObject(hoId, "Dynamic HO");
    const second = await (
      await import("@/lib/workflow")
    ).executeTransition(ho, matterId, "approve", { stageId: "stage-review" });
    expect(second.ok).toBe(true);
    expect(second).toMatchObject({ toStatusId: statusClosedId });

    const matter = await db.matter.findUniqueOrThrow({
      where: { id: matterId },
    });
    expect(matter.statusId).toBe(statusClosedId);
    expect(matter.closedAt).not.toBeNull();
    expect(matter.workflowConfigVersionId).toBe(configId);
    expect(await db.workflowEvent.count({ where: { matterId } })).toBe(1);
    expect(
      await db.auditEvent.count({
        where: { entityId: matterId, action: "workflow.transition" },
      }),
    ).toBe(1);
  });

  test("sequential assignees only allow the current ordered step", async () => {
    const configId = await createPublished(
      routingGraph({
        assigneeMode: "SEQUENTIAL",
        requiredApprovals: 2,
        assignees: [
          { id: "a-pm", userId: pmId, order: 0 },
          { id: "a-ho", userId: hoId, order: 1 },
        ],
      }),
    );
    const matterId = await createMatter(configId);
    const pm = userObject(pmId, "Dynamic PM");
    const ho = userObject(hoId, "Dynamic HO");

    const outOfOrder = await (
      await import("@/lib/workflow")
    ).executeTransition(ho, matterId, "approve", { stageId: "stage-review" });
    expect(outOfOrder.ok).toBe(false);

    const first = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "stage-review" });
    expect(first).toMatchObject({ ok: true, pending: true });
    const second = await (
      await import("@/lib/workflow")
    ).executeTransition(ho, matterId, "approve", { stageId: "stage-review" });
    expect(second.ok).toBe(true);
  });

  test("parallel split branches converge on an ALL join", async () => {
    const configId = await createPublished(
      routingGraph({
        requiredApprovals: 1,
        split: true,
        assignees: [{ id: "a-pm", userId: pmId, order: 0 }],
      }),
    );
    const matterId = await createMatter(configId);
    const pm = userObject(pmId, "Dynamic PM");

    const first = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "stage-a" });
    expect(first.ok).toBe(true);

    let instance = await db.workflowInstance.findUniqueOrThrow({
      where: { matterId },
      include: { tokens: true },
    });
    expect(instance.status).toBe("ACTIVE");
    expect(
      instance.tokens.some(
        (token) => token.stageId === "stage-b" && token.status === "ACTIVE",
      ),
    ).toBe(true);

    const second = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "stage-b" });
    expect(second.ok).toBe(true);
    expect(second).toMatchObject({ toStatusId: statusClosedId });

    instance = await db.workflowInstance.findUniqueOrThrow({
      where: { matterId },
      include: { tokens: true },
    });
    expect(instance.status).toBe("COMPLETED");
    expect(
      instance.tokens.filter((token) => token.stageId === "stage-join").length,
    ).toBeGreaterThanOrEqual(2);
  });

  test("a sequential split activates the next branch after the first completes", async () => {
    const configId = await createPublished(
      routingGraph({
        requiredApprovals: 1,
        split: true,
        splitKind: "SEQUENTIAL",
        assignees: [{ id: "a-pm", userId: pmId, order: 0 }],
      }),
    );
    const matterId = await createMatter(configId);
    const pm = userObject(pmId, "Dynamic PM");

    const first = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "stage-a" });
    expect(first.ok).toBe(true);

    let instance = await db.workflowInstance.findUniqueOrThrow({
      where: { matterId },
      include: { tokens: true },
    });
    expect(instance.status).toBe("ACTIVE");
    expect(
      instance.tokens.some(
        (token) => token.stageId === "stage-b" && token.status === "ACTIVE",
      ),
    ).toBe(true);

    const second = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "stage-b" });
    expect(second.ok).toBe(true);
    expect(second).toMatchObject({ toStatusId: statusClosedId });

    instance = await db.workflowInstance.findUniqueOrThrow({
      where: { matterId },
      include: { tokens: true },
    });
    expect(instance.status).toBe("COMPLETED");
  });

  test("a completed routed matter can still run a configured reopen task", async () => {
    const base = routingGraph({
      requiredApprovals: 1,
      assignees: [{ id: "a-pm", userId: pmId, order: 0 }],
    });
    const closeTask = {
      ...base.stages[1]!,
      id: "stage-close",
      key: "close",
      name: "Close",
      actionKey: "close" as Action,
      statusId: statusClosedId,
    };
    const reopenTask = {
      ...closeTask,
      id: "stage-reopen",
      key: "reopen",
      name: "Reopen",
      actionKey: "reopen" as Action,
      statusId: statusClosedId,
    };
    const openTask = {
      ...closeTask,
      id: "stage-open",
      key: "open",
      name: "Continue",
      actionKey: "approve" as Action,
      statusId: statusOpenId,
    };
    const endStage = base.stages[2]!;
    const routing: WorkflowRouting = {
      version: 1,
      entryStageId: "stage-start",
      stages: [base.stages[0]!, closeTask, reopenTask, openTask, endStage],
      routes: [
        {
          id: "r-start-close",
          fromStageId: "stage-start",
          toStageId: "stage-close",
          kind: "SEQUENTIAL",
          order: 0,
          isDefault: true,
          isActive: true,
          condition: null,
        },
        {
          id: "r-close-end",
          fromStageId: "stage-close",
          toStageId: endStage.id,
          kind: "SEQUENTIAL",
          order: 0,
          isDefault: true,
          isActive: true,
          condition: null,
        },
        {
          id: "r-reopen-open",
          fromStageId: "stage-reopen",
          toStageId: "stage-open",
          kind: "SEQUENTIAL",
          order: 0,
          isDefault: true,
          isActive: true,
          condition: null,
        },
        {
          id: "r-open-end",
          fromStageId: "stage-open",
          toStageId: endStage.id,
          kind: "SEQUENTIAL",
          order: 0,
          isDefault: true,
          isActive: true,
          condition: null,
        },
      ],
    };
    const configId = await createPublished(routing);
    const matterId = await createMatter(configId);
    const pm = userObject(pmId, "Dynamic PM");

    const closed = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "close", { stageId: "stage-close" });
    expect(closed.ok).toBe(true);
    expect(
      (await db.matter.findUniqueOrThrow({ where: { id: matterId } })).statusId,
    ).toBe(statusClosedId);

    const actions = await (
      await import("@/lib/workflow")
    ).getAvailableActions(pm, {
      id: matterId,
      statusId: statusClosedId,
      entityId,
      projectId,
      claimTypeId,
      statusCategory: "CLOSED",
      workflowConfigVersionId: configId,
    });
    const reopen = actions.find((action) => action.actionKey === "reopen");
    expect(reopen?.taskId).toBe("reopen:stage-reopen");

    const reopened = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "reopen", {
      taskId: reopen?.taskId,
      stageId: reopen?.stageId,
    });
    expect(reopened.ok).toBe(true);
    const matter = await db.matter.findUniqueOrThrow({
      where: { id: matterId },
    });
    expect(matter.statusId).toBe(statusOpenId);
    expect(matter.closedAt).toBeNull();
  });

  test("a sequential split waits for every branch before closing the matter", async () => {
    const configId = await createPublished(
      routingGraph({
        requiredApprovals: 1,
        split: true,
        splitKind: "SEQUENTIAL",
        splitEnds: true,
        assignees: [{ id: "a-pm", userId: pmId, order: 0 }],
      }),
    );
    const matterId = await createMatter(configId);
    const pm = userObject(pmId, "Dynamic PM");

    const first = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "stage-a" });
    expect(first.ok).toBe(true);
    let matter = await db.matter.findUniqueOrThrow({ where: { id: matterId } });
    expect(matter.closedAt).toBeNull();
    expect(matter.statusId).toBe(statusOpenId);

    const second = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "stage-b" });
    expect(second.ok).toBe(true);
    matter = await db.matter.findUniqueOrThrow({ where: { id: matterId } });
    expect(matter.statusId).toBe(statusClosedId);
    expect(matter.closedAt).not.toBeNull();
  });

  test("a converted chained graph projects each status only when its task runs", async () => {
    const { routingFromTransitionMatrix } =
      await import("@/lib/workflow-routing");
    const converted = routingFromTransitionMatrix({
      statuses: [
        {
          id: statusOpenId,
          name: "Dynamic Open",
          category: "OPEN",
          isInitial: true,
          isActive: true,
          sortOrder: 0,
        },
        {
          id: statusReviewId,
          name: "Dynamic Review",
          category: "OPEN",
          isInitial: false,
          isActive: true,
          sortOrder: 1,
        },
        {
          id: statusClosedId,
          name: "Dynamic Closed",
          category: "CLOSED",
          isInitial: false,
          isActive: true,
          sortOrder: 2,
        },
      ],
      transitions: [
        {
          id: "t-review",
          fromStatusId: statusOpenId,
          toStatusId: statusReviewId,
          actionKey: "approve",
          label: "Move to review",
          isActive: true,
          approvalMode: "ONE",
          requiresRemarks: false,
          requiresClosureDocument: false,
          requiresSupportingDocument: false,
          allowedRoles: [{ id: roleId }],
          conditions: [],
          targets: [],
        },
        {
          id: "t-close",
          fromStatusId: statusReviewId,
          toStatusId: statusClosedId,
          actionKey: "approve",
          label: "Close",
          isActive: true,
          approvalMode: "ONE",
          requiresRemarks: false,
          requiresClosureDocument: false,
          requiresSupportingDocument: false,
          allowedRoles: [{ id: roleId }],
          conditions: [],
          targets: [],
        },
      ],
    });
    const configId = await createPublished(converted);
    const matterId = await createMatter(configId);
    const pm = userObject(pmId, "Dynamic PM");

    const first = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "task:t-review" });
    expect(first.ok).toBe(true);
    expect(
      (await db.matter.findUniqueOrThrow({ where: { id: matterId } })).statusId,
    ).toBe(statusReviewId);

    const second = await (
      await import("@/lib/workflow")
    ).executeTransition(pm, matterId, "approve", { stageId: "task:t-close" });
    expect(second.ok).toBe(true);
    expect(
      (await db.matter.findUniqueOrThrow({ where: { id: matterId } })).statusId,
    ).toBe(statusClosedId);
  });

  test("publishes a routed draft through the Super Admin action", async () => {
    const routing = routingGraph({
      requiredApprovals: 1,
      assignees: [{ id: "a-pm", userId: pmId, order: 0 }],
    });
    await db.workflowConfigVersion.deleteMany({ where: { status: "DRAFT" } });
    const latest = await db.workflowConfigVersion.findFirst({
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const draft = await db.workflowConfigVersion.create({
      data: {
        version: (latest?.version ?? 0) + 1,
        status: "DRAFT",
        snapshot: snapshot(
          [
            {
              id: statusOpenId,
              name: "Dynamic Open",
              category: "OPEN",
              isInitial: true,
              isActive: true,
              sortOrder: 0,
            },
          ],
          routing,
        ),
        createdBy: pmId,
      },
    });
    configIds.push(draft.id);
    const { publishWorkflowConfig } =
      await import("@/app/(workspace)/admin/workflow/actions");
    const result = await publishWorkflowConfig({}, new FormData());
    expect(result).toEqual({ message: "Configuration published." });
    const published = await db.workflowConfigVersion.findUniqueOrThrow({
      where: { id: draft.id },
    });
    expect(published.status).toBe("PUBLISHED");
    expect(
      (published.snapshot as { routing?: { entryStageId: string } }).routing
        ?.entryStageId,
    ).toBe("stage-start");
  });

  test("publishing a new version remaps active tokens by stage key and blocks published downgrades", async () => {
    const v1Routing = routingGraph({
      requiredApprovals: 1,
      assignees: [{ id: "a-pm", userId: pmId, order: 0 }],
    });
    const v1 = await createPublished(v1Routing);
    const matterId = await createMatter(v1);
    await db.workflowInstance.create({
      data: {
        matterId,
        configVersionId: v1,
        entryStageId: "stage-start",
        tokens: {
          create: {
            stageId: "stage-review",
            stageKey: "review",
            branchKey: "start/route-start",
            status: "ACTIVE",
          },
        },
      },
    });

    const v2Routing: WorkflowRouting = {
      ...v1Routing,
      stages: v1Routing.stages.map((stage) =>
        stage.key === "review" ? { ...stage, id: "stage-review-v2" } : stage,
      ),
      routes: v1Routing.routes.map((route) => ({
        ...route,
        fromStageId:
          route.fromStageId === "stage-review"
            ? "stage-review-v2"
            : route.fromStageId,
        toStageId:
          route.toStageId === "stage-review"
            ? "stage-review-v2"
            : route.toStageId,
      })),
    };
    const v2 = await createPublished(v2Routing);

    const { migrateActiveRoutingMatters } =
      await import("@/lib/workflow-routing-engine");
    const result = await migrateActiveRoutingMatters(
      db,
      v1,
      v2,
      v2Routing,
      pmId,
    );
    expect(result).toMatchObject({ migrated: 1, restarted: 0 });

    const matter = await db.matter.findUniqueOrThrow({
      where: { id: matterId },
    });
    expect(matter.workflowConfigVersionId).toBe(v2);
    const token = await db.workflowToken.findFirstOrThrow({
      where: { instance: { matterId } },
    });
    expect(token.stageId).toBe("stage-review-v2");

    await expect(
      db.workflowConfigVersion.update({
        where: { id: v2 },
        data: { status: "DRAFT" },
      }),
    ).rejects.toThrow(/immutable/i);
  });
});
