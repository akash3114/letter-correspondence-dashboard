import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  logAudit: vi.fn(),
  revalidatePath: vi.fn(),
  dbRead: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/db", () => ({
  db: {
    status: { findMany: mocks.dbRead },
    role: { findMany: mocks.dbRead },
    customRole: { findMany: mocks.dbRead },
    department: { findMany: mocks.dbRead },
    user: { findMany: mocks.dbRead },
    project: { findMany: mocks.dbRead },
    documentType: { findMany: mocks.dbRead },
    matter: { findFirst: mocks.dbRead },
    document: { findMany: mocks.dbRead },
    workflowEvent: { findFirst: mocks.dbRead },
    workflowConfigVersion: { findFirst: mocks.dbRead },
    $transaction: mocks.dbRead,
  },
}));

const { runWorkflowTestAction, previewWorkflowPublishAction } =
  await import("@/app/(workspace)/admin/workflow/usability-actions");
const { publishGuidedWorkflow } =
  await import("@/app/(workspace)/admin/workflow/actions");

const routing = {
  version: 1,
  entryStageId: "start",
  stages: [],
  routes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("guided workflow Server Action authorization", () => {
  test("rejects unauthenticated direct calls before reading or writing", async () => {
    mocks.requireUser.mockResolvedValue(null);
    const testResult = await runWorkflowTestAction({ routing, matterId: "m1" });
    expect(testResult.ok).toBe(false);
    expect((await previewWorkflowPublishAction({ routing })).ok).toBe(false);
    const publishResult = await publishGuidedWorkflow({ routing });
    expect(publishResult.message).toMatch(/permission/i);
    expect(mocks.dbRead).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  test("rejects a non-Super-Admin even with configure permission", async () => {
    mocks.requireUser.mockResolvedValue({
      id: "pm",
      username: "pm",
      displayName: "Project Manager",
      email: null,
      mustChangePassword: false,
      role: {
        id: "pm-role",
        key: "PROJECT_MANAGER",
        name: "Project Manager",
        permissions: [{ action: "configure" }],
      },
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["configure", "view"],
        },
      ],
    });
    expect((await runWorkflowTestAction({ routing, matterId: "m1" })).ok).toBe(
      false,
    );
    expect((await previewWorkflowPublishAction({ routing })).ok).toBe(false);
    const publishResult = await publishGuidedWorkflow({ routing });
    expect(publishResult.message).toMatch(/permission/i);
    expect(mocks.dbRead).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
