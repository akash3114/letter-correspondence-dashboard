import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  scopeWhere: vi.fn(),
  projectScopeWhere: vi.fn(),
  projectFindMany: vi.fn(),
  projectFindFirst: vi.fn(),
  matterFindMany: vi.fn(),
  partyFindMany: vi.fn(),
}));

vi.mock("@/lib/authz", () => ({
  scopeWhere: mocks.scopeWhere,
  projectScopeWhere: mocks.projectScopeWhere,
  canAny: vi.fn(),
  claimTypeScopeWhere: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: {
    project: {
      findMany: mocks.projectFindMany,
      findFirst: mocks.projectFindFirst,
    },
    matter: { findMany: mocks.matterFindMany },
    party: { findMany: mocks.partyFindMany },
  },
}));

import { getRegisterFilterOptions } from "@/lib/matters";
import {
  changeRegisterControl,
  registerControlValues,
  registerFilterHref,
  registerFilterParams,
} from "@/lib/register-filter-state";

const user = { id: "viewer" } as never;
const scope = { projectId: "scoped-project" };
const projectScope = { OR: [{ id: "project-1" }] };

const inScopeMatters = [
  {
    claimType: { id: "type-1", name: "Change of scope" },
    status: { id: "status-open", name: "Open" },
  },
  {
    claimType: { id: "type-1", name: "Change of scope" },
    status: { id: "status-closed", name: "Closed" },
  },
];

// These stand in for every correspondence in scope. "Old letter party" only
// appears on an earlier letter, so deriving choices from latestCorrespondence
// would incorrectly omit it.
const fromPartyRows = [
  { id: "party-nhai", name: "NHAI" },
  { id: "party-contractor", name: "Contractor" },
  { id: "party-old", name: "Old letter party" },
];
const toPartyRows = [
  { id: "party-nhai", name: "NHAI" },
  { id: "party-spv", name: "SPV" },
];

function isSentLettersQuery(where: Record<string, unknown>) {
  return "sentLetters" in where;
}

describe("getRegisterFilterOptions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scopeWhere.mockReturnValue(scope);
    mocks.projectScopeWhere.mockReturnValue(projectScope);
    mocks.projectFindMany.mockResolvedValue([
      {
        id: "project-1",
        code: "NH48",
        name: "Package 1",
        entity: { code: "SPV" },
      },
    ]);
    mocks.projectFindFirst.mockResolvedValue({ id: "project-1" });
    mocks.matterFindMany.mockResolvedValue(inScopeMatters);
    mocks.partyFindMany.mockImplementation(
      (args: { where: Record<string, unknown> }) =>
        Promise.resolve(
          isSentLettersQuery(args.where) ? fromPartyRows : toPartyRows,
        ),
    );
  });

  it("scopes project choices to the current user's project access", async () => {
    const options = await getRegisterFilterOptions(user);

    expect(mocks.projectScopeWhere).toHaveBeenCalledWith(user, "view");
    expect(mocks.projectFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([projectScope]),
        }),
      }),
    );
    expect(options.projects).toEqual([
      { value: "project-1", label: "NH48 — Package 1 (SPV)" },
    ]);
  });

  it("builds dependent choices from every in-scope correspondence", async () => {
    const options = await getRegisterFilterOptions(user);

    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view");
    expect(mocks.matterFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([scope]),
        }),
      }),
    );
    expect(options.claimTypes).toEqual([
      { value: "type-1", label: "Change of scope" },
    ]);
    expect(
      options.statuses.map((option: { value: string }) => option.value),
    ).toEqual(["status-closed", "status-open"]);
    // From and To are separate lists based on the actual relations.
    expect(
      options.fromParties.map((option: { value: string }) => option.value),
    ).toEqual(["party-contractor", "party-nhai", "party-old"]);
    expect(
      options.toParties.map((option: { value: string }) => option.value),
    ).toEqual(["party-nhai", "party-spv"]);

    const fromQuery = mocks.partyFindMany.mock.calls.find(([args]) =>
      isSentLettersQuery(args.where),
    )?.[0] as { where: { sentLetters: { some: { matter: unknown } } } };
    expect(fromQuery.where.sentLetters.some.matter).toEqual(
      expect.objectContaining({ AND: expect.arrayContaining([scope]) }),
    );
    const toQuery = mocks.partyFindMany.mock.calls.find(
      ([args]) => !isSentLettersQuery(args.where),
    )?.[0] as { where: { receivedLetters: { some: { matter: unknown } } } };
    expect(toQuery.where.receivedLetters.some.matter).toEqual(
      expect.objectContaining({ AND: expect.arrayContaining([scope]) }),
    );
  });

  it("narrows dependent choices to the selected project", async () => {
    await getRegisterFilterOptions(user, "NH48");

    expect(mocks.projectFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            { OR: [{ code: "NH48" }, { name: "NH48" }] },
            projectScope,
          ]),
        }),
      }),
    );
    expect(mocks.matterFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ projectId: "project-1" }]),
        }),
      }),
    );
    for (const call of mocks.partyFindMany.mock.calls) {
      const args = call[0] as {
        where: Record<string, { some: { matter: unknown } }>;
      };
      const relation = isSentLettersQuery(args.where)
        ? args.where.sentLetters
        : args.where.receivedLetters;
      expect(relation.some.matter).toEqual(
        expect.objectContaining({
          AND: expect.arrayContaining([scope, { projectId: "project-1" }]),
        }),
      );
    }
  });

  it("returns no dependent choices for a project outside the user's scope", async () => {
    mocks.projectFindFirst.mockResolvedValue(null);

    const options = await getRegisterFilterOptions(user, "HIDDEN");

    expect(options.projects).toHaveLength(1);
    expect(options.claimTypes).toEqual([]);
    expect(options.statuses).toEqual([]);
    expect(options.fromParties).toEqual([]);
    expect(options.toParties).toEqual([]);
    expect(mocks.matterFindMany).not.toHaveBeenCalled();
    expect(mocks.partyFindMany).not.toHaveBeenCalled();
  });
});

describe("register filter state", () => {
  const filters = {
    number: "",
    project: "project-1",
    type: "type-1",
    status: "status-1",
    from: "party-nhai",
    to: "party-spv",
    q: "",
    sort: "number" as const,
    dir: "asc" as const,
    page: 1,
    pageSize: 10,
    columns: [],
  };

  it("tracks only the select-backed filters", () => {
    expect(registerControlValues(filters)).toEqual({
      project: "project-1",
      type: "type-1",
      status: "status-1",
      from: "party-nhai",
      to: "party-spv",
    });
  });

  it("clears both party selections when the project changes", () => {
    const changed = changeRegisterControl(
      registerControlValues(filters),
      "project",
      "project-2",
    );

    expect(changed).toEqual({
      project: "project-2",
      type: "type-1",
      status: "status-1",
      from: "",
      to: "",
    });
  });

  it("keeps party selections when a non-project filter changes", () => {
    const changed = changeRegisterControl(
      registerControlValues(filters),
      "from",
      "party-contractor",
    );

    expect(changed.project).toBe("project-1");
    expect(changed.from).toBe("party-contractor");
    expect(changed.to).toBe("party-spv");
  });
});

describe("register filter controls", () => {
  const source = readFileSync(
    new URL("../components/matters/register-controls.tsx", import.meta.url),
    "utf8",
  );

  it("omits the document date range controls", () => {
    expect(source).not.toContain("Document from");
    expect(source).not.toContain("Document to");
    expect(source).not.toContain('name="dateFrom"');
    expect(source).not.toContain('name="dateTo"');
  });

  it("renders practical filters as selects backed by the server filter names", () => {
    for (const name of ["project", "type", "status", "from", "to"]) {
      expect(source).toContain(`name="${name}"`);
    }
    expect(source.match(/<FilterSelect/g)?.length).toBeGreaterThanOrEqual(5);
    expect(source).toContain("<select");
    expect(source).toContain("onChange={changeProject}");
  });

  it("applies filters in place while keeping the native GET fallback", () => {
    expect(source).toContain("action={basePath}");
    expect(source).toContain('method="get"');
    expect(source).toContain("onSubmit={applyFilters}");
    expect(source).toContain("event.preventDefault()");
    expect(source).toContain("new FormData(event.currentTarget)");
    expect(source).toContain("router.replace(href, { scroll: false })");
    expect(source).not.toContain("window.location");
  });

  it("preserves the live column selection across an apply", () => {
    expect(source).toContain('name="cols"');
    expect(source).toContain('value={filters.columns.join(",")}');
  });
});

describe("register filter apply serialization", () => {
  it("drops blank filters and the current page and trims free text", () => {
    const form = new FormData();
    form.set("q", "  NH48  ");
    form.set("number", "   ");
    form.set("project", "project-1");
    form.set("type", "");
    form.set("status", "status-1");
    form.set("from", "");
    form.set("to", "party-2");
    form.set("pageSize", "50");
    form.set("sort", "number");
    form.set("dir", "desc");
    form.set("cols", "number,status");
    form.set("page", "4");

    const params = registerFilterParams(form);

    expect(params.toString()).toBe(
      "q=NH48&project=project-1&status=status-1&to=party-2&pageSize=50&sort=number&dir=desc&cols=number%2Cstatus",
    );
    expect(params.has("number")).toBe(false);
    expect(params.has("type")).toBe(false);
    expect(params.has("from")).toBe(false);
    expect(params.has("page")).toBe(false);
  });

  it("keeps duplicate keys instead of silently merging them", () => {
    const form = new FormData();
    form.append("q", " first ");
    form.append("q", " second ");

    expect(registerFilterParams(form).getAll("q")).toEqual(["first", "second"]);
  });

  it("builds the in-place href with the applied columns", () => {
    const form = new FormData();
    form.set("q", "NH48");
    form.set("page", "3");

    expect(registerFilterHref("/register", form, ["number", "status"])).toBe(
      "/register?q=NH48&cols=number%2Cstatus",
    );
  });

  it("keeps an empty column selection meaningful", () => {
    const form = new FormData();
    form.set("q", "   ");
    form.set("page", "2");

    expect(registerFilterHref("/register", form, [])).toBe("/register?cols=");
  });

  it("falls back to the bare path when the form is empty", () => {
    const form = new FormData();
    form.set("page", "2");

    expect(registerFilterParams(form).toString()).toBe("");
    expect(registerFilterHref("/register", form, ["number"])).toBe(
      "/register?cols=number",
    );
  });
});
