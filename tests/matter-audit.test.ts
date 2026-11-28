import { beforeEach, describe, expect, it, vi } from "vitest";

const MATTER_ID = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  canAny: vi.fn(),
  scopeWhere: vi.fn(),
  projectScopeWhere: vi.fn(),
  matterFindFirst: vi.fn(),
  auditFindMany: vi.fn(),
}));

vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  canAny: mocks.canAny,
  scopeWhere: mocks.scopeWhere,
  projectScopeWhere: mocks.projectScopeWhere,
}));
vi.mock("@/lib/db", () => ({
  db: {
    matter: { findFirst: mocks.matterFindFirst },
    auditEvent: { findMany: mocks.auditFindMany },
  },
}));

import { listMatterAudit } from "@/lib/matters";

const user = { id: "auditor" } as never;

describe("listMatterAudit", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.can.mockReturnValue(true);
    mocks.canAny.mockReturnValue(true);
    mocks.scopeWhere.mockImplementation((_user: unknown, action: string) =>
      action === "view_audit"
        ? { claimTypeId: "scoped-type" }
        : { projectId: "scoped-project" },
    );
    mocks.matterFindFirst.mockResolvedValue({ id: MATTER_ID });
    mocks.auditFindMany.mockResolvedValue([
      {
        id: "event-1",
        at: new Date("2026-03-02T10:00:00.000Z"),
        action: "workflow.transition",
        entityType: "Matter",
        user: { displayName: "Auditor" },
      },
      {
        id: "event-2",
        at: new Date("2026-03-01T10:00:00.000Z"),
        action: "correspondence.create",
        entityType: "Correspondence",
        user: null,
      },
    ]);
  });

  it("returns [] and makes no DB calls without view_audit in any scope", async () => {
    mocks.canAny.mockReturnValue(false);

    const result = await listMatterAudit(user, MATTER_ID);

    expect(result).toEqual([]);
    expect(mocks.canAny).toHaveBeenCalledWith(user, "view_audit");
    expect(mocks.matterFindFirst).not.toHaveBeenCalled();
    expect(mocks.auditFindMany).not.toHaveBeenCalled();
  });

  it("performs the scoped matter lookup and the audit query when allowed", async () => {
    const result = await listMatterAudit(user, MATTER_ID);

    expect(mocks.matterFindFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: MATTER_ID },
          { projectId: "scoped-project" },
          { claimTypeId: "scoped-type" },
        ],
      },
      select: { id: true },
    });
    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view");
    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view_audit");
    expect(mocks.auditFindMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { entityType: "Matter", entityId: MATTER_ID },
          {
            entityType: "Correspondence",
            meta: { path: ["matterId"], equals: MATTER_ID },
          },
          {
            entityType: "AmountRevision",
            meta: { path: ["matterId"], equals: MATTER_ID },
          },
        ],
      },
      orderBy: { at: "desc" },
      take: 200,
      select: {
        id: true,
        at: true,
        action: true,
        entityType: true,
        user: { select: { displayName: true } },
      },
    });
    expect(result).toEqual([
      {
        id: "event-1",
        at: "2026-03-02T10:00:00.000Z",
        action: "workflow.transition",
        entityType: "Matter",
        actor: "Auditor",
      },
      {
        id: "event-2",
        at: "2026-03-01T10:00:00.000Z",
        action: "correspondence.create",
        entityType: "Correspondence",
        actor: "System",
      },
    ]);
  });

  it("returns [] without an audit query when the matter is out of scope", async () => {
    mocks.matterFindFirst.mockResolvedValue(null);

    const result = await listMatterAudit(user, MATTER_ID);

    expect(result).toEqual([]);
    expect(mocks.matterFindFirst).toHaveBeenCalledTimes(1);
    expect(mocks.auditFindMany).not.toHaveBeenCalled();
  });
});
