import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  canAny: vi.fn(),
  mergeEffectiveAccess: vi.fn(),
  scopeWhere: vi.fn(),
  projectScopeWhere: vi.fn(),
  claimTypeScopeWhere: vi.fn(),
  projectFindMany: vi.fn(),
  claimTypeFindMany: vi.fn(),
  partyFindMany: vi.fn(),
  documentTypeFindMany: vi.fn(),
  userFindMany: vi.fn(),
}));

vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  canAny: mocks.canAny,
  mergeEffectiveAccess: mocks.mergeEffectiveAccess,
  scopeWhere: mocks.scopeWhere,
  projectScopeWhere: mocks.projectScopeWhere,
  claimTypeScopeWhere: mocks.claimTypeScopeWhere,
}));
vi.mock("@/lib/db", () => ({
  db: {
    project: { findMany: mocks.projectFindMany },
    claimType: { findMany: mocks.claimTypeFindMany },
    party: { findMany: mocks.partyFindMany },
    documentType: { findMany: mocks.documentTypeFindMany },
    user: { findMany: mocks.userFindMany },
  },
}));

import { getMatterFormOptions } from "@/lib/matters";

const user = { id: "creator" } as never;
const activeProjects = { isActive: true, entity: { isActive: true } };

describe("getMatterFormOptions", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    const authz =
      await vi.importActual<typeof import("@/lib/authz")>("@/lib/authz");
    mocks.canAny.mockImplementation(authz.canAny);
    mocks.mergeEffectiveAccess.mockImplementation(authz.mergeEffectiveAccess);
    mocks.claimTypeScopeWhere.mockReturnValue({ id: { in: [] } });
    mocks.projectFindMany.mockResolvedValue([
      {
        id: "project-a",
        code: "NH48",
        name: "Package 1",
        entity: { code: "SPV" },
      },
    ]);
    mocks.claimTypeFindMany.mockResolvedValue([]);
    mocks.partyFindMany.mockResolvedValue([]);
    mocks.documentTypeFindMany.mockResolvedValue([]);
    mocks.userFindMany.mockResolvedValue([]);
  });

  it("passes the create-scope filter into the project picker query", async () => {
    const scope = { OR: [{ id: "project-a" }] };
    mocks.projectScopeWhere.mockReturnValue(scope);

    const options = await getMatterFormOptions(user);

    expect(mocks.projectScopeWhere).toHaveBeenCalledWith(user, "create");
    expect(mocks.projectFindMany).toHaveBeenCalledWith({
      where: { AND: [activeProjects, scope] },
      orderBy: { code: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        entity: { select: { code: true } },
      },
    });
    expect(options.projects).toEqual([
      { value: "project-a", label: "NH48 — Package 1 (SPV)" },
    ]);
  });

  it("passes the create-scope filter into the claim-type picker query", async () => {
    const scope = { OR: [{ id: "type-a" }] };
    mocks.claimTypeScopeWhere.mockReturnValue(scope);
    mocks.claimTypeFindMany.mockResolvedValue([
      { id: "type-a", name: "Compensation" },
    ]);

    const options = await getMatterFormOptions(user);

    expect(mocks.claimTypeScopeWhere).toHaveBeenCalledWith(user, "create");
    expect(mocks.claimTypeFindMany).toHaveBeenCalledWith({
      where: { AND: [{ isActive: true }, scope] },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
    expect(options.claimTypes).toEqual([
      { value: "type-a", label: "Compensation" },
    ]);
  });

  it("offers active owners and only verify-capable HO handlers", async () => {
    mocks.projectScopeWhere.mockReturnValue({});
    mocks.userFindMany.mockResolvedValue([
      {
        id: "owner-a",
        displayName: "Asha",
        username: "asha",
        role: {
          key: "PROJECT_MANAGER",
          permissions: [{ action: "view" }],
        },
        scopeGrants: [
          {
            effect: "ALLOW",
            entityId: null,
            projectId: "project-a",
            claimTypeId: null,
            actions: ["view"],
          },
        ],
        customRole: null,
      },
      {
        id: "ho-a",
        displayName: "Hari",
        username: "hari",
        role: {
          key: "HO_USER",
          permissions: [{ action: "verify" }],
        },
        scopeGrants: [
          {
            effect: "ALLOW",
            entityId: null,
            projectId: null,
            claimTypeId: null,
            actions: ["verify"],
          },
        ],
        customRole: null,
      },
    ]);

    const options = await getMatterFormOptions(user);

    expect(mocks.userFindMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: [{ displayName: "asc" }, { username: "asc" }],
      select: {
        id: true,
        displayName: true,
        username: true,
        role: {
          select: {
            key: true,
            permissions: { select: { action: true } },
          },
        },
        customRole: {
          select: {
            id: true,
            isActive: true,
            permissions: { select: { action: true } },
            scopeGrants: {
              select: {
                effect: true,
                entityId: true,
                projectId: true,
                claimTypeId: true,
                actions: true,
              },
            },
          },
        },
        scopeGrants: {
          select: {
            effect: true,
            entityId: true,
            projectId: true,
            claimTypeId: true,
            actions: true,
          },
        },
      },
    });
    expect(options.owners).toEqual([
      { value: "owner-a", label: "Asha" },
      { value: "ho-a", label: "Hari" },
    ]);
    expect(options.hoHandlers).toEqual([{ value: "ho-a", label: "Hari" }]);
  });

  it("keeps the unfiltered picker when no user is supplied", async () => {
    mocks.projectScopeWhere.mockReturnValue({ id: { in: [] } });

    await getMatterFormOptions();

    expect(mocks.projectScopeWhere).not.toHaveBeenCalled();
    expect(mocks.claimTypeScopeWhere).not.toHaveBeenCalled();
    expect(mocks.projectFindMany).toHaveBeenCalledWith({
      where: activeProjects,
      orderBy: { code: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        entity: { select: { code: true } },
      },
    });
    expect(mocks.claimTypeFindMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
  });
});
