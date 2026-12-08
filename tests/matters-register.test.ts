import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  scopeWhere: vi.fn(),
  count: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock("@/lib/authz", () => ({ scopeWhere: mocks.scopeWhere }));
vi.mock("@/lib/db", () => ({
  db: { matter: { count: mocks.count, findMany: mocks.findMany } },
}));

import {
  buildRegisterWhere,
  listRegisterMatters,
  parseRegisterFilters,
  registerExportParams,
  registerHref,
  registerPagination,
  registerParams,
  registerTotalPages,
} from "@/lib/matters";

describe("register filter helpers", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scopeWhere.mockReturnValue({ projectId: "scoped-project" });
  });

  it("normalises untrusted search params", () => {
    const filters = parseRegisterFilters({
      page: "-3",
      pageSize: "7",
      sort: "nonsense",
      dir: "sideways",
      cols: "number,unknown,status",
      dateFrom: "2026-02-30",
      dateTo: "2026-03-01",
      q: "  road  ",
    });

    expect(filters.page).toBe(1);
    expect(filters.pageSize).toBe(10);
    expect(filters.sort).toBe("number");
    expect(filters.dir).toBe("asc");
    expect(filters.columns).toEqual(["number", "status"]);
    expect(filters.dateFrom).toBe("");
    expect(filters.dateTo).toBe("2026-03-01");
    expect(filters.q).toBe("road");
  });

  it("defaults to the compact matter summary columns", () => {
    expect(parseRegisterFilters({}).columns).toEqual([
      "number",
      "project",
      "subject",
      "type",
      "claimed",
      "remarks",
    ]);
  });

  it("builds a scoped where clause without dropping filters", () => {
    const scope = { projectId: "scoped-project" };
    const filters = parseRegisterFilters({
      number: "NH48",
      project: "NH48",
      from: "NHAI",
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
      q: "service road",
    });
    const where = buildRegisterWhere(filters, scope);

    expect((where.AND as unknown[])[0]).toBe(scope);
    expect(where).toEqual(
      expect.objectContaining({
        AND: expect.arrayContaining([
          { number: { contains: "NH48", mode: "insensitive" } },
        ]),
      }),
    );
    const serialized = JSON.stringify(where);
    expect(serialized).toContain("service road");
    // Canonical date fields default to the created-date dimension.
    expect(serialized).toContain("2026-01-01T00:00:00.000Z");
    expect(serialized).toContain("2026-12-31T23:59:59.999Z");
    expect(serialized).not.toContain("letterDate");
  });

  it("clamps pagination and computes page counts", () => {
    expect(registerPagination({ page: 0, pageSize: 25 })).toEqual({
      page: 1,
      pageSize: 25,
      skip: 0,
      take: 25,
    });
    expect(registerPagination({ page: 3, pageSize: 10 })).toEqual({
      page: 3,
      pageSize: 10,
      skip: 20,
      take: 10,
    });
    expect(registerTotalPages(42, 10)).toBe(5);
    expect(registerTotalPages(0, 10)).toBe(1);
  });

  it("keeps the full filter state in URLs for pagination and export", () => {
    const filters = parseRegisterFilters({
      number: "NH48",
      sort: "claimed",
      dir: "desc",
      page: "2",
      cols: "number,status",
    });

    expect(registerHref("/register", filters, { page: 3 })).toBe(
      "/register?number=NH48&sort=claimed&dir=desc&page=3&cols=number%2Cstatus",
    );
    expect(registerParams(filters).get("number")).toBe("NH48");
    expect(registerParams(filters).get("cols")).toBe("number,status");
  });

  it("exports the remaining view filters without a document date range", () => {
    const filters = parseRegisterFilters({
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
      q: "road",
      sort: "claimed",
      dir: "desc",
      cols: "number,status",
    });
    const params = registerExportParams(filters);

    expect(params.get("from")).toBeNull();
    expect(params.get("to")).toBeNull();
    expect(params.get("q")).toBe("road");
    expect(params.get("sort")).toBe("claimed");
    expect(params.get("dir")).toBe("desc");
    expect(params.get("cols")).toBe("number,status");
  });
});

describe("listRegisterMatters", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scopeWhere.mockReturnValue({ projectId: "scoped-project" });
  });

  it("keeps a flat legacy party value instead of silently treating it as a date", async () => {
    const user = { id: "user" } as never;
    mocks.count.mockResolvedValue(0);
    mocks.findMany.mockResolvedValue([]);

    await listRegisterMatters(user, { from: "NHAI" });

    const serialized = JSON.stringify(mocks.count.mock.calls[0][0].where);
    expect(serialized).toContain("fromParty");
    expect(serialized).toContain("NHAI");
  });

  it("keeps a flat legacy ISO value as a letter-date filter", async () => {
    const user = { id: "user" } as never;
    mocks.count.mockResolvedValue(0);
    mocks.findMany.mockResolvedValue([]);

    await listRegisterMatters(user, { from: "2026-01-01" });

    const serialized = JSON.stringify(mocks.count.mock.calls[0][0].where);
    expect(serialized).toContain("letterDate");
    expect(serialized).toContain("2026-01-01T00:00:00.000Z");
  });

  it("uses scopeWhere(view) for both count and rows", async () => {
    const user = { id: "user" } as never;
    const filters = parseRegisterFilters({ page: "2", number: "NH48" });
    mocks.count.mockResolvedValue(42);
    mocks.findMany.mockResolvedValue([
      {
        id: "matter-id",
        number: "NH48-2026-0001",
        subject: "Service road",
        description: null,
        remarks: "first letter",
        priority: null,
        dueDate: null,
        initialClaimedAmount: BigInt("125000000"),
        currentClaimedAmount: BigInt("125000000"),
        approvedAmount: BigInt("100000000"),
        rejectedAmount: BigInt("0"),
        settledAmount: BigInt("0"),
        version: 1,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-02T00:00:00.000Z"),
        entity: { id: "entity", code: "SPV", name: "SPV" },
        project: { code: "NH48", name: "Package 1" },
        claimType: { name: "Change of scope" },
        status: { name: "Open", category: "OPEN" },
        latestCorrespondence: {
          referenceNo: "REF-1",
          letterDate: new Date("2026-01-01T00:00:00.000Z"),
          statedAmount: BigInt("120000000"),
          fromParty: { name: "NHAI" },
          toParty: { name: "SPV" },
          _count: { documents: 2 },
        },
      },
    ]);

    const result = await listRegisterMatters(user, filters);

    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view");
    expect(mocks.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        AND: expect.arrayContaining([{ projectId: "scoped-project" }]),
      }),
    });
    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ projectId: "scoped-project" }]),
        }),
        orderBy: [{ number: "asc" }],
        skip: 10,
        take: 10,
      }),
    );
    expect(result.total).toBe(42);
    expect(result.totalPages).toBe(5);
    expect(result.rows[0]).toMatchObject({
      number: "NH48-2026-0001",
      claimedAmount: "125000000",
      approvedAmount: "100000000",
      statedAmount: "120000000",
      letterReference: "REF-1",
      letterDate: "2026-01-01",
      documentCount: 2,
      from: "NHAI",
      to: "SPV",
    });
  });
});
