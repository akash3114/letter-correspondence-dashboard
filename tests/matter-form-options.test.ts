import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  canAny: vi.fn(),
  scopeWhere: vi.fn(),
  projectScopeWhere: vi.fn(),
  claimTypeScopeWhere: vi.fn(),
  projectFindMany: vi.fn(),
  claimTypeFindMany: vi.fn(),
  partyFindMany: vi.fn(),
  documentTypeFindMany: vi.fn(),
}));

vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  canAny: mocks.canAny,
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
  },
}));

import { getMatterFormOptions } from "@/lib/matters";

const user = { id: "creator" } as never;
const activeProjects = { isActive: true, entity: { isActive: true } };

describe("getMatterFormOptions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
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
