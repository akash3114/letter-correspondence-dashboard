import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Action,
  RoleKey,
  StatusCategory,
} from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";

const mocks = vi.hoisted(() => {
  const tx = {
    matter: { findFirst: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    statusTransition: { findFirst: vi.fn(), findMany: vi.fn() },
    document: { findFirst: vi.fn() },
    workflowEvent: { create: vi.fn(), findFirst: vi.fn() },
    auditEvent: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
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
    fromStatusId: string;
    toStatusId: string;
    fromStatus: { name: string; category: StatusCategory };
    toStatus: { id: string; name: string; category: StatusCategory };
    requiresRemarks: boolean;
    requiresClosureDocument: boolean;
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
});

describe("getAvailableActions", () => {
  it("returns only active transitions allowed by role and can(), with the matter scope", async () => {
    mocks.tx.statusTransition.findMany.mockResolvedValue([
      {
        actionKey: "submit",
        label: "Submit completion",
        requiresRemarks: true,
        requiresClosureDocument: false,
        allowedRoles: [{ key: "PROJECT_MANAGER" }],
      },
      {
        actionKey: "verify",
        label: "Start review",
        requiresRemarks: false,
        requiresClosureDocument: false,
        allowedRoles: [{ key: "HO_USER" }],
      },
    ]);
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
    expect(mocks.tx.statusTransition.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { fromStatusId: "status-open", isActive: true },
      }),
    );
    expect(mocks.can).toHaveBeenCalledWith(user, "submit", {
      entityId: "entity-1",
      projectId: "project-1",
      claimTypeId: "type-1",
    });
  });

  it("offers only reopen-style transitions from a closed status", async () => {
    mocks.tx.statusTransition.findMany.mockResolvedValue(
      ["reopen", "reopen_request", "edit"].map((actionKey) => ({
        actionKey,
        label: actionKey,
        requiresRemarks: true,
        requiresClosureDocument: false,
        allowedRoles: [{ key: "PROJECT_MANAGER" }],
      })),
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

  it("hides verify and close controls from the completion submitter", async () => {
    mocks.tx.statusTransition.findMany.mockResolvedValue(
      ["submit", "verify", "close"].map((actionKey) => ({
        actionKey,
        label: actionKey,
        requiresRemarks: false,
        requiresClosureDocument: false,
        allowedRoles: [{ key: "PROJECT_MANAGER" }],
      })),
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
    mocks.tx.statusTransition.findMany.mockResolvedValue(
      ["verify", "close"].map((actionKey) => ({
        actionKey,
        label: actionKey,
        requiresRemarks: false,
        requiresClosureDocument: false,
        allowedRoles: [{ key: "PROJECT_MANAGER" }],
      })),
    );

    mocks.tx.workflowEvent.findFirst.mockResolvedValue({
      userId: "different-user",
    });
    expect(
      (await getAvailableActions(user, subject)).map(
        (action) => action.actionKey,
      ),
    ).toEqual(["verify", "close"]);

    mocks.tx.workflowEvent.findFirst.mockResolvedValue(null);
    expect(
      (await getAvailableActions(user, subject)).map(
        (action) => action.actionKey,
      ),
    ).toEqual(["verify", "close"]);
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
        meta: { actionKey: "close", remarks: "all clear" },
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
    expect(mocks.tx.statusTransition.findFirst).not.toHaveBeenCalled();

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

  it("rejects content actions on closed matters", async () => {
    mocks.tx.matter.findFirst.mockResolvedValue(
      matterRow({
        statusId: "status-closed",
        status: { name: "Verified and Closed", category: "CLOSED" },
      }),
    );
    mocks.tx.statusTransition.findFirst.mockResolvedValue(
      transition({
        actionKey: "edit",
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

    const result = await executeTransition(user, "matter-1", "edit");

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

    it("lets a different actor verify the same transition", async () => {
      mocks.tx.matter.findFirst.mockResolvedValue(
        matterRow({ workflowEvents: [{ userId: "another-user" }] }),
      );
      mocks.tx.statusTransition.findFirst.mockResolvedValue(
        transition({
          actionKey: "verify",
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
