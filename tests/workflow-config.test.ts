import { describe, expect, it } from "vitest";
import {
  ageingBucketSchema,
  closedTransitionEffect,
  customRoleScopeGrantsSchema,
  customRoleSchema,
  evaluateApprovals,
  isEligibleSupportingDocument,
  parseSettingInput,
  parsePublishedWorkflowSnapshot,
  resolveExecutingWorkflowVersion,
  statusSchema,
  targetMatchesUser,
  transitionSchema,
  validateApprovalConfiguration,
  validateStatusHistoryProtection,
} from "@/lib/workflow-config";

describe("approval targets", () => {
  const user = {
    id: "user-1",
    roleId: "role-ho",
    departmentId: "dept-legal",
    customRoleId: "custom-reviewer",
  };

  it("matches system roles, custom roles, departments and named user IDs", () => {
    expect(
      targetMatchesUser(
        {
          kind: "SYSTEM_ROLE",
          systemRoleId: "role-ho",
          customRoleId: null,
          departmentId: null,
          userId: null,
        },
        user,
      ),
    ).toBe(true);
    expect(
      targetMatchesUser(
        {
          kind: "CUSTOM_ROLE",
          systemRoleId: null,
          customRoleId: "custom-reviewer",
          departmentId: null,
          userId: null,
        },
        user,
      ),
    ).toBe(true);
    expect(
      targetMatchesUser(
        {
          kind: "DEPARTMENT",
          systemRoleId: null,
          customRoleId: null,
          departmentId: "dept-legal",
          userId: null,
        },
        user,
      ),
    ).toBe(true);
    expect(
      targetMatchesUser(
        {
          kind: "USER",
          systemRoleId: null,
          customRoleId: null,
          departmentId: null,
          userId: "user-1",
        },
        user,
      ),
    ).toBe(true);
    expect(
      targetMatchesUser(
        {
          kind: "USER",
          systemRoleId: null,
          customRoleId: null,
          departmentId: null,
          userId: "user-2",
        },
        user,
      ),
    ).toBe(false);
  });

  it("requires a distinct approval from each eligible identity for ALL", () => {
    expect(evaluateApprovals("ALL", ["a", "b"], ["a"])).toEqual({
      satisfied: false,
      remaining: 1,
    });
    expect(
      evaluateApprovals("ALL", ["a", "b"], ["b", "a", "outsider"]),
    ).toEqual({
      satisfied: true,
      remaining: 0,
    });
  });

  it("accepts one approval for ANY and ONE", () => {
    expect(evaluateApprovals("ANY", ["a", "b"], ["b"])).toEqual({
      satisfied: true,
      remaining: 0,
    });
    expect(evaluateApprovals("ONE", ["a"], [])).toEqual({
      satisfied: false,
      remaining: 1,
    });
  });

  it("validates configured target counts", () => {
    const target = (kind: "SYSTEM_ROLE" | "USER", id: string) => ({
      kind,
      systemRoleId: kind === "SYSTEM_ROLE" ? id : null,
      customRoleId: null,
      departmentId: null,
      userId: kind === "USER" ? id : null,
    });
    expect(validateApprovalConfiguration("ONE", [target("USER", "a")])).toEqual(
      [],
    );
    expect(
      validateApprovalConfiguration("ONE", [
        target("USER", "a"),
        target("USER", "b"),
      ]),
    ).toEqual(["The ONE approval pattern requires exactly one target."]);
    expect(
      validateApprovalConfiguration("ALL", [
        target("USER", "a"),
        target("USER", "a"),
      ]),
    ).toEqual(["Named approval targets must be distinct users."]);
    expect(validateApprovalConfiguration("ALL", [])).toEqual([
      "An approval pattern needs at least one approval target.",
    ]);
  });
});

describe("closed-state semantics", () => {
  it("keeps a reopen request CLOSED with its closure and ageing intact", () => {
    expect(
      closedTransitionEffect({
        fromCategory: "CLOSED",
        toCategory: "CLOSED",
        actionKey: "reopen_request",
      }),
    ).toEqual({ closedAt: "keep", resetAgeing: false });
  });

  it("only clears closure and restarts ageing on an authorized reopen", () => {
    expect(
      closedTransitionEffect({
        fromCategory: "CLOSED",
        toCategory: "OPEN",
        actionKey: "reopen",
      }),
    ).toEqual({ closedAt: "clear", resetAgeing: true });
    expect(
      closedTransitionEffect({
        fromCategory: "CLOSED",
        toCategory: "OPEN",
        actionKey: "edit",
      }),
    ).toEqual({ closedAt: "keep", resetAgeing: false });
    expect(
      closedTransitionEffect({
        fromCategory: "OPEN",
        toCategory: "CLOSED",
        actionKey: "close",
      }),
    ).toEqual({ closedAt: "set", resetAgeing: false });
  });
});

describe("configuration validation", () => {
  it("preserves presentation layout in an immutable published snapshot", () => {
    const snapshot = parsePublishedWorkflowSnapshot({
      layout: {
        version: 1,
        positions: { "status:draft": { x: 120, y: 80 } },
      },
      statuses: [],
      transitions: [],
      targets: [],
      conditions: [],
      roles: [],
      customRoles: [],
    });
    expect(snapshot?.layout?.positions["status:draft"]).toEqual({
      x: 120,
      y: 80,
    });
  });

  it("prefers the running instance version over the matter pin", () => {
    expect(
      resolveExecutingWorkflowVersion({
        instanceVersionId: "instance-version",
        matterVersionId: "matter-version",
      }),
    ).toBe("instance-version");
    expect(
      resolveExecutingWorkflowVersion({
        instanceVersionId: null,
        matterVersionId: "matter-version",
      }),
    ).toBe("matter-version");
    expect(resolveExecutingWorkflowVersion({})).toBeNull();
  });

  it("retains an optional routing graph in an immutable snapshot", () => {
    const snapshot = parsePublishedWorkflowSnapshot({
      statuses: [],
      transitions: [],
      targets: [],
      conditions: [],
      routing: {
        version: 1,
        entryStageId: "start",
        stages: [],
        routes: [],
      },
    });
    expect(snapshot?.routing?.entryStageId).toBe("start");
  });

  it("accepts only clean same-matter supporting documents", () => {
    expect(
      isEligibleSupportingDocument(
        { matterId: "matter-1", scanStatus: "CLEAN" },
        "matter-1",
      ),
    ).toBe(true);
    expect(
      isEligibleSupportingDocument(
        { matterId: "matter-1", scanStatus: "INFECTED" },
        "matter-1",
      ),
    ).toBe(false);
    expect(
      isEligibleSupportingDocument(
        { matterId: "matter-2", scanStatus: "CLEAN" },
        "matter-1",
      ),
    ).toBe(false);
  });

  it("protects the identity of statuses used by history", () => {
    const previous = {
      name: "Verified and Closed",
      category: "CLOSED" as const,
    };
    expect(
      validateStatusHistoryProtection(
        { name: "Closed", category: "CLOSED" },
        previous,
        { matterCount: 2, workflowEventCount: 3 },
      ),
    ).toEqual([
      "A status used by matters or workflow events cannot be renamed.",
    ]);
    expect(
      validateStatusHistoryProtection(
        { name: previous.name, category: "OPEN" },
        previous,
        { matterCount: 0, workflowEventCount: 1 },
      ),
    ).toEqual([
      "A status used by matters or workflow events cannot change category.",
    ]);
    expect(
      validateStatusHistoryProtection(
        { name: previous.name, category: "CLOSED" },
        previous,
        { matterCount: 0, workflowEventCount: 0 },
      ),
    ).toEqual([]);
  });

  it("validates editor schemas", () => {
    expect(
      statusSchema.safeParse({
        name: "Draft",
        category: "OPEN",
        isInitial: true,
        isActive: true,
        sortOrder: "1",
      }).success,
    ).toBe(true);
    expect(
      transitionSchema.safeParse({
        fromStatusId: "968114a5-2269-5725-81ef-10bd016340be",
        toStatusId: "5056fdc1-e942-58b0-b83a-f00434a199cc",
        actionKey: "submit",
        label: "Submit completion",
        requiresRemarks: true,
        requiresClosureDocument: false,
        requiresSupportingDocument: true,
        approvalMode: "ALL",
        isActive: true,
        roleIds: [],
      }).success,
    ).toBe(true);
    expect(
      ageingBucketSchema.safeParse({
        label: "over 90",
        minDays: "91",
        maxDays: "",
        sortOrder: "5",
      }).success,
    ).toBe(true);
    expect(
      ageingBucketSchema.safeParse({
        label: "bad",
        minDays: "10",
        maxDays: "5",
        sortOrder: "5",
      }).success,
    ).toBe(false);
    expect(
      customRoleSchema.safeParse({
        key: "SUPER_ADMIN",
        name: "Fake admin",
        isActive: true,
        actionKeys: [],
      }).success,
    ).toBe(false);
  });

  it("validates persisted custom-role scope grants and action privileges", () => {
    const valid = {
      effect: "ALLOW",
      entityId: "968114a5-2269-5725-81ef-10bd016340be",
      projectId: null,
      claimTypeId: null,
      actions: ["view", "approve"],
    };
    expect(customRoleScopeGrantsSchema.safeParse([valid]).success).toBe(true);
    expect(
      customRoleScopeGrantsSchema.safeParse([
        { ...valid, effect: "ALLOW", actions: ["configure"] },
      ]).success,
    ).toBe(false);
    expect(
      customRoleScopeGrantsSchema.safeParse([{ ...valid, actions: [] }])
        .success,
    ).toBe(false);
  });

  it("parses setting input with registered limits", () => {
    expect(parseSettingInput("loginFailureThreshold", "5")).toEqual({
      ok: true,
      value: 5,
    });
    expect(parseSettingInput("loginFailureThreshold", "0").ok).toBe(false);
    expect(parseSettingInput("futureDatePolicy", '"block"')).toEqual({
      ok: true,
      value: "block",
    });
    expect(parseSettingInput("maxFileSizeBytes", "{").ok).toBe(false);
  });
});
