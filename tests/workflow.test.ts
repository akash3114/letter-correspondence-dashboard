import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Action,
  RoleKey,
  StatusCategory,
} from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import { ACTION_VALUES } from "@/lib/workflow-config";

const mocks = vi.hoisted(() => {
  const tx = {
    matter: { findFirst: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    statusTransition: { findFirst: vi.fn(), findMany: vi.fn() },
    document: { findFirst: vi.fn(), findMany: vi.fn() },
    workflowEvent: { create: vi.fn(), findFirst: vi.fn() },
    auditEvent: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    workflowConfigVersion: { findFirst: vi.fn() },
    workflowApproval: {
      upsert: vi.fn(),
      findMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    user: { findMany: vi.fn() },
  };
  return {
    tx,
    transaction: vi.fn(),
    can: vi.fn(),
    scopeWhere: vi.fn(),
  };
});

vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  scopeWhere: mocks.scopeWhere,
}));

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: (fn: (tx: typeof mocks.tx) => unknown) =>
      mocks.transaction(fn),
    ...mocks.tx,
  },
}));

import {
  executeTransition,
  getAvailableActions,
  validateTransitionConfiguration,
} from "@/lib/workflow";

const user = {
  id: "pm-user",
  username: "pm",
  displayName: "Project Manager",
  email: null,
  authSource: "LOCAL",
  mustChangePassword: false,
  role: {
    id: "role-pm",
    key: "PROJECT_MANAGER" as RoleKey,
    name: "Project Manager",
    permissions: [{ action: "edit" as Action }],
  },
  scopeGrants: [],
} satisfies CurrentUser;

const subject = {
  id: "matter-1",
  statusId: "status-open",
  entityId: "entity-1",
  projectId: "project-1",
  claimTypeId: "type-1",
};

function matterRow(
  overrides: Partial<{
    statusId: string;
    status: { name: string; category: StatusCategory };
    version: number;
    createdBy: string;
    closedAt: Date | null;
    workflowEvents: { userId: string }[];
  }> = {},
) {
  return {
    ...subject,
    version: 3,
    ageingStartDate: new Date("2026-01-01T00:00:00.000Z"),
    closedAt: null,
    status: { name: "Active/Open", category: "OPEN" as StatusCategory },
    // The submitter guard reads these inside the scoped matter lookup. No
    // submit events by default, so existing transition tests stay valid.
    createdBy: "creator-user",
    workflowEvents: [] as { userId: string }[],
    ...overrides,
  };
}

function transition(
  overrides: Partial<{
    actionKey: Action;
    label: string;
    fromStatusId: string;
    toStatusId: string;
    fromStatus: { name: string; category: StatusCategory };
    toStatus: { id: string; name: string; category: StatusCategory };
    requiresRemarks: boolean;
    requiresClosureDocument: boolean;
    requiresSupportingDocument: boolean;
    approvalMode: "ALL" | "ANY" | "ONE";
    approvalTargets: {
      kind: "SYSTEM_ROLE" | "CUSTOM_ROLE" | "DEPARTMENT" | "USER";
      systemRoleId: string | null;
      customRoleId: string | null;
      departmentId: string | null;
      userId: string | null;
    }[];
    conditions: { projectId: string | null; documentTypeId: string | null }[];
    allowedRoles: { key: RoleKey }[];
  }> = {},
) {
  return {
    id: "transition-1",
    fromStatusId: "status-open",
    toStatusId: "status-closed",
    actionKey: "close" as Action,
    label: "Verify and close",
    requiresRemarks: true,
    requiresClosureDocument: true,
    requiresSupportingDocument: false,
    approvalMode: "ONE" as const,
    approvalTargets: [] as {
      kind: "SYSTEM_ROLE" | "CUSTOM_ROLE" | "DEPARTMENT" | "USER";
      systemRoleId: string | null;
      customRoleId: string | null;
      departmentId: string | null;
      userId: string | null;
    }[],
    conditions: [] as {
      projectId: string | null;
      documentTypeId: string | null;
    }[],
    isActive: true,
    fromStatus: { name: "Active/Open", category: "OPEN" as StatusCategory },
    toStatus: {
      id: "status-closed",
      name: "Verified and Closed",
      category: "CLOSED" as StatusCategory,
    },
    allowedRoles: [{ key: "PROJECT_MANAGER" as RoleKey }],
    ...overrides,
  };
}

function publishedSnapshot(...configured: ReturnType<typeof transition>[]): {
  id: string;
  snapshot: Record<string, unknown>;
} {
  const transitions = configured.length > 0 ? configured : [transition()];
  return {
    id: "version-1",
    snapshot: {
      statuses: transitions.flatMap((item) => [
        {
          id: item.fromStatusId,
          name: item.fromStatus.name,
          category: item.fromStatus.category,
          isActive: true,
        },
        {
          id: item.toStatusId,
          name: item.toStatus.name,
          category: item.toStatus.category,
          isActive: true,
        },
      ]),
      transitions: transitions.map((item) => ({
        ...item,
        allowedRoles: item.allowedRoles.map((role) => ({
          id: `role-${role.key}`,
          key: role.key,
        })),
      })),
      targets: transitions.flatMap((item) =>
        item.approvalTargets.map((target) => ({
          ...target,
          transitionId: item.id,
          isActive: true,
        })),
      ),
      conditions: transitions.flatMap((item) =>
        item.conditions.map((condition) => ({
          ...condition,
          transitionId: item.id,
          isActive: true,
        })),
      ),
      roles: [
        {
          id: "role-pm",
          permissions: ACTION_VALUES.map((action) => ({ action })),
        },
      ],
      customRoles: [],
    },
  };
}

function mockPublishedActions(...items: ReturnType<typeof transition>[]) {
  mocks.tx.workflowConfigVersion.findFirst.mockResolvedValue(
    publishedSnapshot(...items),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.can.mockReturnValue(true);
  mocks.scopeWhere.mockReturnValue({});
  mocks.transaction.mockImplementation(
    async (fn: (tx: typeof mocks.tx) => unknown) => fn(mocks.tx),
  );
  mocks.tx.matter.findFirst.mockResolvedValue(matterRow());
  mocks.tx.statusTransition.findFirst.mockResolvedValue(transition());
  mocks.tx.document.findFirst.mockResolvedValue({ id: "doc-1" });
  mocks.tx.matter.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.workflowEvent.create.mockResolvedValue({});
  mocks.tx.workflowEvent.findFirst.mockResolvedValue(null);
  mocks.tx.auditEvent.create.mockResolvedValue({});
  mocks.tx.document.findMany.mockResolvedValue([]);
  mocks.tx.workflowConfigVersion.findFirst.mockImplementation(async () =>
    publishedSnapshot(
      (await mocks.tx.statusTransition.findFirst()) ?? transition(),
    ),
  );
  mocks.tx.workflowApproval.upsert.mockResolvedValue({});
  mocks.tx.workflowApproval.findMany.mockResolvedValue([]);
  mocks.tx.workflowApproval.deleteMany.mockResolvedValue({ count: 0 });
  mocks.tx.user.findMany.mockResolvedValue([]);
});

describe("getAvailableActions", () => {
  it("returns only active transitions allowed by role and can(), with the matter scope", async () => {
    mockPublishedActions(
      transition({
        actionKey: "submit",
        label: "Submit completion",
        requiresRemarks: true,
        requiresClosureDocument: false,
        allowedRoles: [{ key: "PROJECT_MANAGER" as RoleKey }],
      }),
      transition({
        actionKey: "verify",
        label: "Start review",
        requiresRemarks: false,
        requiresClosureDocument: false,
        allowedRoles: [{ key: "HO_USER" as RoleKey }],
      }),
    );
    mocks.can.mockImplementation(
      (_user: CurrentUser, action: Action) => action !== "verify",
    );

    const actions = await getAvailableActions(user, subject);

    expect(actions).toEqual([
      {
        actionKey: "submit",
        label: "Submit completion",
        requiresRemarks: true,
        requiresClosureDocument: false,
      },
    ]);
    expect(mocks.tx.workflowConfigVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: "PUBLISHED" },
      }),
    );
    expect(mocks.can).toHaveBeenCalledWith(
      expect.objectContaining({ id: user.id }),
      "submit",
      {
        entityId: "entity-1",
        projectId: "project-1",
        claimTypeId: "type-1",
      },
    );
  });

  it("offers only reopen-style transitions from a closed status", async () => {
    mockPublishedActions(
      ...(["reopen", "reopen_request", "edit"] as Action[]).map((actionKey) =>
        transition({
          actionKey,
          label: actionKey,
          requiresRemarks: true,
          requiresClosureDocument: false,
          allowedRoles: [{ key: "PROJECT_MANAGER" }],
        }),
      ),
    );

    const actions = await getAvailableActions(user, {
      ...subject,
      statusCategory: "CLOSED",
    });

    expect(actions.map((action) => action.actionKey)).toEqual([
      "reopen",
      "reopen_request",
    ]);
  });

  it("uses only published rules and ignores unpublished transition edits", async () => {
    mockPublishedActions(
      transition({
        actionKey: "submit",
        label: "Submit completion",
        allowedRoles: [{ key: "PROJECT_MANAGER" }],
      }),
    );
    mocks.tx.statusTransition.findMany.mockResolvedValue([
      transition({ actionKey: "verify", label: "Unpublished verify" }),
    ]);

    expect(
      (await getAvailableActions(user, subject)).map(
        (action) => action.actionKey,
      ),
    ).toEqual(["submit"]);
    expect(mocks.tx.statusTransition.findMany).not.toHaveBeenCalled();
  });

  it("hides completion review controls from the submitter", async () => {
    mockPublishedActions(
      ...(["submit", "verify", "approve", "close"] as Action[]).map(
        (actionKey) =>
          transition({
            actionKey,
            label: actionKey,
            requiresRemarks: false,
            requiresClosureDocument: false,
            allowedRoles: [{ key: "PROJECT_MANAGER" }],
          }),
      ),
    );
    mocks.tx.workflowEvent.findFirst.mockResolvedValue({ userId: user.id });

    const actions = await getAvailableActions(user, subject);

    expect(actions.map((action) => action.actionKey)).toEqual(["submit"]);
    expect(mocks.tx.workflowEvent.findFirst).toHaveBeenCalledWith({
      where: { matterId: "matter-1", actionKey: "submit" },
      orderBy: [{ at: "desc" }, { id: "desc" }],
      select: { userId: true },
    });
  });

  it("keeps verify and close visible to a different actor or without a submission", async () => {
    mockPublishedActions(
      ...(["verify", "close"] as Action[]).map((actionKey) =>
        transition({
          actionKey,
          label: actionKey,
          requiresRemarks: false,
          requiresClosureDocument: false,
          allowedRoles: [{ key: "PROJECT_MANAGER" }],
        }),
      ),
    );

    mocks.tx.workflowEvent.findFirst.mockResolvedValue({
      userId: "different-user",
    });
    expect(
      (await getAvailableActions(user, subject)).map(
        (action) => action.actionKey,
      ),
    ).toEqual(["close", "verify"]);

    mocks.tx.workflowEvent.findFirst.mockResolvedValue(null);
    expect(
      (await getAvailableActions(user, subject)).map(
        (action) => action.actionKey,
      ),
    ).toEqual(["close", "verify"]);
  });
});

describe("executeTransition", () => {
  it("commits a valid transition with event, snapshots and audit row", async () => {
    const result = await executeTransition(user, "matter-1", "close", {
      remarks: "  all clear  ",
      documentId: "doc-1",
    });

    expect(result).toEqual({
      ok: true,
      toStatusId: "status-closed",
      toStatusName: "Verified and Closed",
    });
    expect(mocks.tx.matter.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: "matter-1" }, {}] },
      }),
    );
    expect(mocks.tx.matter.updateMany).toHaveBeenCalledWith({
      where: { id: "matter-1", version: 3 },
      data: expect.objectContaining({
        statusId: "status-closed",
        version: { increment: 1 },
        updatedBy: "pm-user",
        closedAt: expect.any(Date),
      }),
    });
    expect(mocks.tx.workflowEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatusName: "Active/Open",
        toStatusName: "Verified and Closed",
        remarks: "all clear",
        documentId: "doc-1",
        userId: "pm-user",
      }),
    });
    expect(mocks.tx.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "workflow.transition",
        entityType: "Matter",
        entityId: "matter-1",
        before: { statusId: "status-open" },
        after: {
          statusId: "status-closed",
          statusName: "Verified and Closed",
        },
        meta: {
          actionKey: "close",
          remarks: "all clear",
          supportDocumentId: null,
        },
      }),
    });
  });

  it("requires non-empty remarks when configured", async () => {
    const result = await executeTransition(user, "matter-1", "close", {
      remarks: "   ",
    });

    expect(result).toEqual({
      ok: false,
      message: expect.stringMatching(/remarks/i),
    });
    expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
  });

  it("requires a closure document on this matter", async () => {
    const missing = await executeTransition(user, "matter-1", "close", {
      remarks: "done",
    });
    expect(missing).toEqual({
      ok: false,
      message: expect.stringMatching(/closure document/i),
    });

    mocks.tx.document.findFirst.mockResolvedValue(null);
    const invalid = await executeTransition(user, "matter-1", "close", {
      remarks: "done",
      documentId: "doc-other",
    });
    expect(invalid).toEqual({
      ok: false,
      message: expect.stringMatching(/closure document/i),
    });
    expect(mocks.tx.document.findFirst).toHaveBeenCalledWith({
      where: {
        id: "doc-other",
        correspondence: { matterId: "matter-1" },
        documentType: { isClosureDocument: true },
      },
      select: { id: true },
    });
    expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
  });

  it("denies transitions without permission or role membership", async () => {
    mocks.can.mockReturnValue(false);
    const denied = await executeTransition(user, "matter-1", "close");
    expect(denied).toEqual({
      ok: false,
      message: expect.stringMatching(/permission/i),
    });
    mocks.can.mockReturnValue(true);
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({ allowedRoles: [{ key: "HO_USER" }] }),
    );
    const wrongRole = await executeTransition(user, "matter-1", "close", {
      remarks: "done",
      documentId: "doc-1",
    });
    expect(wrongRole).toEqual({
      ok: false,
      message: expect.stringMatching(/role/i),
    });
    expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
  });

  it("retries a lost optimistic lock and succeeds on the second attempt", async () => {
    mocks.tx.matter.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    const result = await executeTransition(user, "matter-1", "close", {
      remarks: "done",
      documentId: "doc-1",
    });

    expect(result.ok).toBe(true);
    expect(mocks.tx.matter.findFirst).toHaveBeenCalledTimes(2);
    expect(mocks.tx.matter.updateMany).toHaveBeenCalledTimes(2);
  });

  it("gives up after three lost optimistic-lock attempts", async () => {
    mocks.tx.matter.updateMany.mockResolvedValue({ count: 0 });

    const result = await executeTransition(user, "matter-1", "close", {
      remarks: "done",
      documentId: "doc-1",
    });

    expect(result).toEqual({
      ok: false,
      message: expect.stringMatching(/changed|reload/i),
    });
    expect(mocks.tx.matter.findFirst).toHaveBeenCalledTimes(3);
    expect(mocks.tx.workflowEvent.create).not.toHaveBeenCalled();
    expect(mocks.tx.auditEvent.create).not.toHaveBeenCalled();
  });

  it("rejects non-reopen workflow actions on closed matters", async () => {
    mocks.tx.matter.findFirst.mockResolvedValue(
      matterRow({
        statusId: "status-closed",
        status: { name: "Verified and Closed", category: "CLOSED" },
      }),
    );
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        actionKey: "approve",
        fromStatusId: "status-closed",
        toStatusId: "status-reopened",
        fromStatus: { name: "Verified and Closed", category: "CLOSED" },
        toStatus: {
          id: "status-reopened",
          name: "Reopened",
          category: "OPEN",
        },
      }),
    );

    const result = await executeTransition(user, "matter-1", "approve");

    expect(result).toEqual({
      ok: false,
      message: expect.stringMatching(/read-only/i),
    });
    expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
  });

  it("clears closedAt and restarts ageing on reopen", async () => {
    mocks.tx.matter.findFirst.mockResolvedValue(
      matterRow({
        statusId: "status-closed",
        status: { name: "Verified and Closed", category: "CLOSED" },
      }),
    );
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        actionKey: "reopen",
        fromStatusId: "status-closed",
        toStatusId: "status-reopened",
        requiresClosureDocument: false,
        fromStatus: { name: "Verified and Closed", category: "CLOSED" },
        toStatus: { id: "status-reopened", name: "Reopened", category: "OPEN" },
      }),
    );
    const now = new Date();
    const todayUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );

    const result = await executeTransition(user, "matter-1", "reopen", {
      remarks: "approved",
    });

    expect(result).toEqual({
      ok: true,
      toStatusId: "status-reopened",
      toStatusName: "Reopened",
    });
    expect(mocks.tx.matter.updateMany.mock.calls[0][0].data).toEqual(
      expect.objectContaining({
        closedAt: null,
        ageingStartDate: todayUtc,
      }),
    );
  });

  it("returns a failure result when the transaction throws", async () => {
    mocks.transaction.mockRejectedValue(new Error("db down"));

    const result = await executeTransition(user, "matter-1", "close");

    expect(result).toEqual({
      ok: false,
      message: expect.stringMatching(/could not be saved/i),
    });
  });

  describe("submitter / verifier separation", () => {
    it("refuses verify by the last submitter without any write", async () => {
      mocks.tx.matter.findFirst.mockResolvedValue(
        matterRow({ workflowEvents: [{ userId: "pm-user" }] }),
      );
      mocks.tx.statusTransition.findFirst.mockResolvedValue(
        transition({
          actionKey: "verify",
          toStatusId: "status-review",
          requiresClosureDocument: false,
          toStatus: {
            id: "status-review",
            name: "Under review",
            category: "OPEN",
          },
        }),
      );

      const result = await executeTransition(user, "matter-1", "verify", {
        remarks: "all clear",
      });

      expect(result).toEqual({
        ok: false,
        message: expect.stringMatching(/submitter/i),
      });
      expect(mocks.tx.matter.findFirst).toHaveBeenCalledTimes(1);
      expect(mocks.tx.matter.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            status: { select: { name: true, category: true } },
            workflowEvents: expect.objectContaining({
              where: { actionKey: "submit" },
              orderBy: [{ at: "desc" }, { id: "desc" }],
              take: 1,
              select: { userId: true },
            }),
          }),
        }),
      );
      expect(mocks.tx.statusTransition.findFirst).not.toHaveBeenCalled();
      expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
      expect(mocks.tx.workflowEvent.create).not.toHaveBeenCalled();
      expect(mocks.tx.auditEvent.create).not.toHaveBeenCalled();
    });

    it("refuses close by the last submitter without any write", async () => {
      mocks.tx.matter.findFirst.mockResolvedValue(
        matterRow({ workflowEvents: [{ userId: "pm-user" }] }),
      );

      const result = await executeTransition(user, "matter-1", "close", {
        remarks: "done",
        documentId: "doc-1",
      });

      expect(result).toEqual({
        ok: false,
        message: expect.stringMatching(/submitter/i),
      });
      expect(mocks.tx.matter.findFirst).toHaveBeenCalledTimes(1);
      expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
      expect(mocks.tx.workflowEvent.create).not.toHaveBeenCalled();
      expect(mocks.tx.auditEvent.create).not.toHaveBeenCalled();
    });

    it("refuses dynamic approve by the last submitter without any write", async () => {
      mocks.tx.matter.findFirst.mockResolvedValue(
        matterRow({ workflowEvents: [{ userId: "pm-user" }] }),
      );

      const result = await executeTransition(user, "matter-1", "approve", {
        remarks: "approved",
      });

      expect(result).toEqual({
        ok: false,
        message: expect.stringMatching(/submitter/i),
      });
      expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
      expect(mocks.tx.workflowEvent.create).not.toHaveBeenCalled();
    });

    it("lets a different actor verify the same transition", async () => {
      mocks.tx.matter.findFirst.mockResolvedValue(
        matterRow({ workflowEvents: [{ userId: "another-user" }] }),
      );
      mocks.tx.statusTransition.findFirst.mockResolvedValue(
        transition({
          actionKey: "verify",
          toStatusId: "status-review",
          requiresClosureDocument: false,
          toStatus: {
            id: "status-review",
            name: "Under review",
            category: "OPEN",
          },
        }),
      );

      const result = await executeTransition(user, "matter-1", "verify", {
        remarks: "reviewed by someone else",
      });

      expect(result).toEqual({
        ok: true,
        toStatusId: "status-review",
        toStatusName: "Under review",
      });
      expect(mocks.tx.matter.updateMany).toHaveBeenCalledTimes(1);
      expect(mocks.tx.workflowEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actionKey: "verify",
          userId: "pm-user",
        }),
      });
      expect(mocks.tx.auditEvent.create).toHaveBeenCalledTimes(1);
    });

    it("does not block a non-verify/close action done by the submitter", async () => {
      mocks.tx.matter.findFirst.mockResolvedValue(
        matterRow({ workflowEvents: [{ userId: "pm-user" }] }),
      );
      mocks.tx.statusTransition.findFirst.mockResolvedValue(
        transition({
          actionKey: "submit",
          toStatusId: "status-submitted",
          requiresClosureDocument: false,
          toStatus: {
            id: "status-submitted",
            name: "Submitted",
            category: "OPEN",
          },
        }),
      );

      const result = await executeTransition(user, "matter-1", "submit", {
        remarks: "submitted again",
      });

      expect(result).toEqual({
        ok: true,
        toStatusId: "status-submitted",
        toStatusName: "Submitted",
      });
      expect(mocks.tx.matter.updateMany).toHaveBeenCalledTimes(1);
      expect(mocks.tx.workflowEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ actionKey: "submit" }),
      });
      expect(mocks.tx.auditEvent.create).toHaveBeenCalledTimes(1);
    });
  });
});

describe("Phase 3 transition rules", () => {
  it("requires a clean supporting document on the same matter for completion submission", async () => {
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        actionKey: "submit",
        requiresClosureDocument: false,
        requiresSupportingDocument: true,
        toStatus: {
          id: "status-submitted",
          name: "Completion Submitted",
          category: "OPEN",
        },
      }),
    );
    mocks.tx.document.findFirst.mockResolvedValue({
      id: "support-1",
      scanStatus: "CLEAN",
      correspondence: { matterId: "matter-1" },
    });

    const result = await executeTransition(user, "matter-1", "submit", {
      remarks: "completed",
      supportDocumentId: "support-1",
    });
    expect(result.ok).toBe(true);
    expect(mocks.tx.document.findFirst).toHaveBeenCalledWith({
      where: {
        id: "support-1",
        correspondence: { matterId: "matter-1" },
      },
      select: {
        id: true,
        scanStatus: true,
        correspondence: { select: { matterId: true } },
      },
    });
    expect(mocks.tx.workflowEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        documentId: null,
        supportDocumentId: "support-1",
      }),
    });
  });

  it("rejects a missing or unclean supporting document", async () => {
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        actionKey: "submit",
        requiresClosureDocument: false,
        requiresSupportingDocument: true,
      }),
    );
    expect(
      await executeTransition(user, "matter-1", "submit", { remarks: "done" }),
    ).toEqual({
      ok: false,
      message: expect.stringMatching(/supporting document/i),
    });

    mocks.tx.document.findFirst.mockResolvedValue({
      id: "support-1",
      scanStatus: "INFECTED",
      correspondence: { matterId: "matter-1" },
    });
    expect(
      await executeTransition(user, "matter-1", "submit", {
        remarks: "done",
        supportDocumentId: "support-1",
      }),
    ).toEqual({
      ok: false,
      message: expect.stringMatching(/clean document/i),
    });
    expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
  });

  it("keeps a reopen request closed and retains ageing", async () => {
    const closedAt = new Date("2026-01-10T10:00:00.000Z");
    mocks.tx.matter.findFirst.mockResolvedValue(
      matterRow({
        statusId: "status-reopen-requested",
        status: { name: "Reopen Requested", category: "CLOSED" },
        closedAt,
      }),
    );
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        actionKey: "reopen_request",
        requiresClosureDocument: false,
        fromStatusId: "status-reopen-requested",
        fromStatus: { name: "Reopen Requested", category: "CLOSED" },
        toStatus: {
          id: "status-reopen-requested",
          name: "Reopen Requested",
          category: "CLOSED",
        },
      }),
    );

    const result = await executeTransition(user, "matter-1", "reopen_request", {
      remarks: "please reopen",
    });
    expect(result.ok).toBe(true);
    const data = mocks.tx.matter.updateMany.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("closedAt");
    expect(data).not.toHaveProperty("ageingStartDate");
  });

  it("enforces ALL approvals across distinct eligible users before changing status", async () => {
    const targets = [
      {
        kind: "SYSTEM_ROLE" as const,
        systemRoleId: "role-pm",
        customRoleId: null,
        departmentId: null,
        userId: null,
      },
      {
        kind: "USER" as const,
        systemRoleId: null,
        customRoleId: null,
        departmentId: null,
        userId: "ho-user",
      },
    ];
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        actionKey: "verify",
        requiresClosureDocument: false,
        approvalMode: "ALL",
        approvalTargets: targets,
        toStatus: {
          id: "status-review",
          name: "Under Review",
          category: "OPEN",
        },
      }),
    );
    mocks.tx.workflowApproval.findMany
      .mockResolvedValueOnce([{ userId: "pm-user" }])
      .mockResolvedValueOnce([{ userId: "pm-user" }, { userId: "ho-user" }]);
    mocks.tx.user.findMany.mockResolvedValue([
      {
        id: "pm-user",
        roleId: "role-pm",
        role: { key: "PROJECT_MANAGER" },
        departmentId: null,
        customRoleId: null,
        scopeGrants: [],
      },
      {
        id: "ho-user",
        roleId: "role-pm",
        role: { key: "PROJECT_MANAGER" },
        departmentId: null,
        customRoleId: null,
        scopeGrants: [],
      },
    ]);

    const pending = await executeTransition(user, "matter-1", "verify", {
      remarks: "first approval",
    });
    expect(pending).toMatchObject({
      ok: true,
      pending: true,
      approvalsRemaining: 1,
    });
    expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.auditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "workflow.approval" }),
      }),
    );

    const complete = await executeTransition(user, "matter-1", "verify", {
      remarks: "second approval",
    });
    expect(complete.ok).toBe(true);
    expect(complete.ok && complete.pending).toBeUndefined();
    expect(mocks.tx.matter.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.tx.workflowApproval.deleteMany).toHaveBeenCalledWith({
      where: { matterId: "matter-1", transitionId: "transition-1" },
    });
  });

  it("does not complete an ALL approval when no eligible approver exists", async () => {
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        actionKey: "verify",
        requiresRemarks: false,
        requiresClosureDocument: false,
        approvalMode: "ALL",
        approvalTargets: [
          {
            kind: "DEPARTMENT",
            systemRoleId: null,
            customRoleId: null,
            departmentId: "empty-department",
            userId: null,
          },
        ],
      }),
    );
    mocks.tx.user.findMany.mockResolvedValue([]);

    expect(
      await executeTransition(
        { ...user, departmentId: "empty-department" },
        "matter-1",
        "verify",
      ),
    ).toEqual({
      ok: false,
      message: expect.stringMatching(/no eligible approvers/i),
    });
    expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isActive: true,
          OR: [
            expect.objectContaining({
              departmentId: "empty-department",
              department: { isActive: true },
            }),
          ],
        }),
      }),
    );
  });

  it("requires a published version before recording dynamic approvals", async () => {
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        actionKey: "verify",
        requiresRemarks: false,
        requiresClosureDocument: false,
        approvalMode: "ANY",
        approvalTargets: [
          {
            kind: "SYSTEM_ROLE",
            systemRoleId: "role-pm",
            customRoleId: null,
            departmentId: null,
            userId: null,
          },
        ],
      }),
    );
    mocks.tx.workflowConfigVersion.findFirst.mockResolvedValue(null);
    expect(await executeTransition(user, "matter-1", "verify")).toEqual({
      ok: false,
      message: expect.stringMatching(/published workflow configuration/i),
    });
    expect(mocks.tx.workflowApproval.upsert).not.toHaveBeenCalled();
  });

  it("rejects transitions whose project condition does not match the matter", async () => {
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        conditions: [{ projectId: "other-project", documentTypeId: null }],
      }),
    );
    expect(await executeTransition(user, "matter-1", "close")).toEqual({
      ok: false,
      message: expect.stringMatching(/does not apply/i),
    });
    expect(mocks.tx.matter.updateMany).not.toHaveBeenCalled();
  });

  it("offers supporting-document metadata to the UI when configured", async () => {
    mockPublishedActions(
      transition({
        actionKey: "submit",
        label: "Submit completion",
        requiresRemarks: true,
        requiresClosureDocument: false,
        requiresSupportingDocument: true,
        approvalMode: "ALL",
        approvalTargets: [
          {
            kind: "SYSTEM_ROLE",
            systemRoleId: "role-pm",
            customRoleId: null,
            departmentId: null,
            userId: null,
          },
        ],
        conditions: [],
        allowedRoles: [{ key: "PROJECT_MANAGER" }],
      }),
    );
    expect(await getAvailableActions(user, subject)).toEqual([
      {
        actionKey: "submit",
        label: "Submit completion",
        requiresRemarks: true,
        requiresClosureDocument: false,
        requiresSupportingDocument: true,
        approvalMode: "ALL",
      },
    ]);
  });
});

describe("validateTransitionConfiguration", () => {
  const openStatus = (id: string, isInitial = false) => ({
    id,
    isInitial,
    category: "OPEN" as StatusCategory,
    isActive: true,
  });
  const closedStatus = (id: string) => ({
    id,
    isInitial: false,
    category: "CLOSED" as StatusCategory,
    isActive: true,
  });
  const step = (fromStatusId: string, toStatusId: string) => ({
    fromStatusId,
    toStatusId,
    actionKey: "edit" as Action,
    isActive: true,
  });

  it("accepts a coherent matrix", () => {
    expect(
      validateTransitionConfiguration(
        [step("draft", "open"), step("open", "draft")],
        [openStatus("draft", true), openStatus("open")],
      ),
    ).toEqual([]);
  });

  it("reports active open statuses without an outgoing transition", () => {
    const messages = validateTransitionConfiguration(
      [step("draft", "open")],
      [openStatus("draft", true), openStatus("open")],
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/open.*no active outgoing transition/);
  });

  it("requires an active initial status", () => {
    const messages = validateTransitionConfiguration(
      [step("draft", "draft")],
      [openStatus("draft")],
    );
    expect(messages).toContain(
      "At least one active status must be marked as initial.",
    );
  });

  it("warns about used statuses that are inactive or closed dead ends", () => {
    const messages = validateTransitionConfiguration(
      [step("draft", "closed"), step("draft", "retired")],
      [
        openStatus("draft", true),
        closedStatus("closed"),
        { ...openStatus("retired"), isActive: false },
      ],
    );
    expect(
      messages.filter((message) => message.startsWith("Warning:")),
    ).toEqual([
      expect.stringMatching(/closed.*closed.*no active outgoing transition/i),
      expect.stringMatching(/retired.*inactive/i),
    ]);
  });
});
