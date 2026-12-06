import { describe, expect, it } from "vitest";
import {
  DEFAULT_REGISTER_COLUMNS,
  EMPTY_MATTER_FILTERS,
  buildRegisterWhere,
  dashboardFiltersToMatterFilters,
  emptyMatterFilters,
  exportHref,
  exportParams,
  matterFilterOrderBy,
  matterFilterWhere,
  matterFiltersToDashboardParams,
  parseExportFilters,
  parseRegisterFilters,
  registerExportParams,
  registerHref,
  registerParams,
} from "@/lib/matter-filters";
import {
  parseDashboardFilters,
  resetDashboardFilters,
} from "@/lib/dashboard-filters";

const UUID = {
  entity: "11111111-1111-4111-8111-111111111111",
  entityTwo: "11111111-1111-4111-8111-222222222222",
  project: "22222222-2222-4222-8222-111111111111",
  projectTwo: "22222222-2222-4222-8222-222222222222",
  claimType: "33333333-3333-4333-8333-111111111111",
  status: "44444444-4444-4444-8444-111111111111",
  raisedBy: "55555555-5555-4555-8555-111111111111",
  raisedAgainst: "66666666-6666-4666-8666-111111111111",
  letterFrom: "77777777-7777-4777-8777-111111111111",
  letterTo: "88888888-8888-4888-8888-111111111111",
  owner: "99999999-9999-4999-8999-111111111111",
  hoHandler: "aaaaaaaa-aaaa-4aaa-8aaa-111111111111",
};

describe("canonical register URL parsing", () => {
  it("keeps legacy register keys and merges repeated canonical ids", () => {
    const filters = parseRegisterFilters({
      q: "  road  ",
      number: "  NH48  ",
      project: ["p1", "p2", "p1"],
      type: "c1",
      status: "s1",
      from: "NHAI",
      to: "SPV",
      entityIds: [UUID.entity, UUID.entity],
      raisedBy: [UUID.raisedBy],
      raisedAgainst: [UUID.raisedAgainst],
      financialYear: "2026-27",
      statusCategory: "closed",
      openOnly: "1",
      approvedOnly: "1",
      settledOnly: "true",
      owner: [UUID.owner],
      hoHandler: [UUID.hoHandler],
      dateFrom: "2026-03-31",
      dateTo: "2026-01-01",
      dateField: "letterDate",
      sort: "claimed",
      dir: "desc",
      page: "2",
      pageSize: "25",
      cols: "number,status,unknown",
    });

    expect(filters.q).toBe("road");
    expect(filters.number).toBe("NH48");
    expect(filters.projectIds).toEqual(["p1", "p2"]);
    expect(filters.claimTypeIds).toEqual(["c1"]);
    expect(filters.statusIds).toEqual(["s1"]);
    expect(filters.letterFrom).toEqual(["NHAI"]);
    expect(filters.letterTo).toEqual(["SPV"]);
    expect(filters.entityIds).toEqual([UUID.entity]);
    expect(filters.raisedBy).toEqual([UUID.raisedBy]);
    expect(filters.raisedAgainst).toEqual([UUID.raisedAgainst]);
    expect(filters.statusCategory).toBe("CLOSED");
    // statusCategory wins over a conflicting openOnly flag.
    expect(filters.openOnly).toBe(false);
    expect(filters.approvedOnly).toBe(true);
    expect(filters.settledOnly).toBe(true);
    expect(filters.financialYear).toBe("FY2026-27");
    expect(filters.dateFrom).toBe("2026-01-01");
    expect(filters.dateTo).toBe("2026-03-31");
    expect(filters.dateField).toBe("letterDate");
    expect(filters.sort).toBe("claimed");
    expect(filters.dir).toBe("desc");
    expect(filters.page).toBe(2);
    expect(filters.pageSize).toBe(25);
    expect(filters.columns).toEqual(["number", "status"]);
  });

  it("accepts URLSearchParams, drops unknown keys, and normalises bad values", () => {
    const params = new URLSearchParams();
    params.append("statusIds", "s1");
    params.append("statusIds", "s1");
    params.append("statusIds", "s2");
    params.set("statusCategory", "sideways");
    params.set("sort", "nonsense");
    params.set("page", "-3");
    params.set("pageSize", "7");
    params.set("dateFrom", "2026-02-30");
    params.set("dateTo", "not-a-date");
    params.set("unexpected", "ignored");

    const filters = parseRegisterFilters(params);

    expect(filters.statusIds).toEqual(["s1", "s2"]);
    expect(filters.statusCategory).toBe("");
    expect(filters.sort).toBe("number");
    expect(filters.page).toBe(1);
    expect(filters.pageSize).toBe(10);
    expect(filters.dateFrom).toBe("");
    expect(filters.dateTo).toBe("");
    expect(filters).not.toHaveProperty("unexpected");
  });

  it("round-trips every active register filter through the register URL", () => {
    const filters = parseRegisterFilters({
      q: "road",
      number: "NH48",
      project: [UUID.project, UUID.projectTwo],
      type: UUID.claimType,
      status: UUID.status,
      from: UUID.letterFrom,
      to: UUID.letterTo,
      entityIds: [UUID.entity],
      raisedBy: [UUID.raisedBy],
      raisedAgainst: [UUID.raisedAgainst],
      financialYear: "FY2026-27",
      statusCategory: "OPEN",
      approvedOnly: "1",
      settledOnly: "1",
      owner: [UUID.owner],
      hoHandler: [UUID.hoHandler],
      dateFrom: "2026-04-01",
      dateTo: "2027-03-31",
      dateField: "letterDate",
      sort: "letterDate",
      dir: "desc",
      page: "3",
      pageSize: "50",
      cols: "number,status",
    });

    const roundTripped = parseRegisterFilters(registerParams(filters));
    expect(roundTripped).toEqual(filters);
    expect(registerHref("/register", filters, { page: 4 })).toContain("page=4");
    paramsNames(registerParams(filters)).forEach((key) => {
      expect([
        "q",
        "number",
        "project",
        "type",
        "status",
        "from",
        "to",
        "entityIds",
        "raisedBy",
        "raisedAgainst",
        "financialYear",
        "statusCategory",
        "approvedOnly",
        "settledOnly",
        "owner",
        "hoHandler",
        "dateFrom",
        "dateTo",
        "dateField",
        "sort",
        "dir",
        "page",
        "pageSize",
        "cols",
      ]).toContain(key);
    });
  });

  it("uses the default register columns when no column selection is supplied", () => {
    expect(parseRegisterFilters({}).columns).toEqual(DEFAULT_REGISTER_COLUMNS);
    expect(emptyMatterFilters().columns).toEqual(DEFAULT_REGISTER_COLUMNS);
    expect(EMPTY_MATTER_FILTERS.columns).toEqual(DEFAULT_REGISTER_COLUMNS);
  });
});

describe("canonical export URL parsing", () => {
  it("maps legacy export singular ids and dates without losing filters", () => {
    const filters = parseExportFilters({
      q: "bridge",
      entityId: UUID.entity,
      projectId: UUID.project,
      claimTypeId: UUID.claimType,
      statusId: UUID.status,
      from: "2026-04-01",
      to: "2027-03-31",
      openOnly: "1",
      statusCategory: "OPEN",
      sort: "approvedAmount",
      dir: "desc",
      cols: "number,status",
    });

    expect(filters.q).toBe("bridge");
    expect(filters.entityIds).toEqual([UUID.entity]);
    expect(filters.projectIds).toEqual([UUID.project]);
    expect(filters.claimTypeIds).toEqual([UUID.claimType]);
    expect(filters.statusIds).toEqual([UUID.status]);
    expect(filters.dateFrom).toBe("2026-04-01");
    expect(filters.dateTo).toBe("2027-03-31");
    // The legacy export from/to pair is a letter-date range.
    expect(filters.dateField).toBe("letterDate");
    expect(filters.statusCategory).toBe("OPEN");
    expect(filters.openOnly).toBe(false);
    expect(filters.sort).toBe("approved");
    expect(filters.dir).toBe("desc");
    expect(filters.columns).toEqual(["number", "status"]);
  });

  it("keeps party roles and date fields distinct in the new export keys", () => {
    const filters = parseExportFilters({
      entityIds: [UUID.entity, UUID.entityTwo],
      raisedBy: [UUID.raisedBy],
      raisedAgainst: [UUID.raisedAgainst],
      letterFrom: [UUID.letterFrom],
      letterTo: [UUID.letterTo],
      dateFrom: "2026-01-01",
      dateTo: "2026-01-31",
      dateField: "createdAt",
    });

    expect(filters.entityIds).toEqual([UUID.entity, UUID.entityTwo]);
    expect(filters.raisedBy).toEqual([UUID.raisedBy]);
    expect(filters.raisedAgainst).toEqual([UUID.raisedAgainst]);
    expect(filters.letterFrom).toEqual([UUID.letterFrom]);
    expect(filters.letterTo).toEqual([UUID.letterTo]);
    expect(filters.dateField).toBe("createdAt");
  });

  it("round-trips the export URL and omits unknown keys", () => {
    const filters = parseExportFilters({
      q: "bridge",
      entityIds: [UUID.entity, UUID.entityTwo],
      projectIds: [UUID.project],
      claimTypeIds: [UUID.claimType],
      statusIds: [UUID.status],
      raisedBy: [UUID.raisedBy],
      raisedAgainst: [UUID.raisedAgainst],
      letterFrom: [UUID.letterFrom],
      letterTo: [UUID.letterTo],
      financialYear: "FY2025-26",
      statusCategory: "CLOSED",
      approvedOnly: "1",
      settledOnly: "1",
      owner: [UUID.owner],
      hoHandler: [UUID.hoHandler],
      dateFrom: "2026-01-01",
      dateTo: "2026-01-31",
      dateField: "createdAt",
      sort: "claimed",
      dir: "desc",
      cols: "number,status",
    });

    const roundTripped = parseExportFilters(exportParams(filters));
    expect(roundTripped).toEqual(filters);
    expect(exportHref(filters)).toBe(`/api/export?${exportParams(filters)}`);
    expect(exportHref("/export.xlsx", filters)).toBe(
      `/export.xlsx?${exportParams(filters)}`,
    );
  });

  it("makes registerExportParams carry every active filter into the export", () => {
    const filters = parseRegisterFilters({
      q: "road",
      number: "NH48",
      project: UUID.project,
      type: UUID.claimType,
      status: UUID.status,
      from: UUID.letterFrom,
      to: UUID.letterTo,
      entityIds: [UUID.entity],
      raisedBy: [UUID.raisedBy],
      raisedAgainst: [UUID.raisedAgainst],
      financialYear: "FY2026-27",
      statusCategory: "OPEN",
      approvedOnly: "1",
      settledOnly: "1",
      owner: [UUID.owner],
      hoHandler: [UUID.hoHandler],
      dateFrom: "2026-04-01",
      dateTo: "2027-03-31",
      dateField: "letterDate",
      sort: "claimed",
      dir: "desc",
      cols: "number,status",
    });

    const exported = parseExportFilters(registerExportParams(filters));

    expect(exported.q).toBe(filters.q);
    expect(exported.number).toBe(filters.number);
    expect(exported.projectIds).toEqual(filters.projectIds);
    expect(exported.claimTypeIds).toEqual(filters.claimTypeIds);
    expect(exported.statusIds).toEqual(filters.statusIds);
    expect(exported.letterFrom).toEqual(filters.letterFrom);
    expect(exported.letterTo).toEqual(filters.letterTo);
    expect(exported.entityIds).toEqual(filters.entityIds);
    expect(exported.raisedBy).toEqual(filters.raisedBy);
    expect(exported.raisedAgainst).toEqual(filters.raisedAgainst);
    expect(exported.financialYear).toBe(filters.financialYear);
    expect(exported.statusCategory).toBe(filters.statusCategory);
    expect(exported.approvedOnly).toBe(filters.approvedOnly);
    expect(exported.settledOnly).toBe(filters.settledOnly);
    expect(exported.owner).toEqual(filters.owner);
    expect(exported.hoHandler).toEqual(filters.hoHandler);
    expect(exported.dateFrom).toBe(filters.dateFrom);
    expect(exported.dateTo).toBe(filters.dateTo);
    expect(exported.dateField).toBe(filters.dateField);
    expect(exported.sort).toBe(filters.sort);
    expect(exported.dir).toBe(filters.dir);
  });
});

describe("canonical Prisma predicate", () => {
  const filters = parseRegisterFilters({
    q: "road",
    number: "NH48",
    entityIds: [UUID.entity],
    projectIds: [UUID.project],
    claimTypeIds: [UUID.claimType],
    statusIds: [UUID.status],
    raisedBy: [UUID.raisedBy],
    raisedAgainst: [UUID.raisedAgainst],
    letterFrom: [UUID.letterFrom],
    letterTo: [UUID.letterTo],
    statusCategory: "CLOSED",
    openOnly: "1",
    approvedOnly: "1",
    settledOnly: "1",
    owner: [UUID.owner],
    hoHandler: [UUID.hoHandler],
    financialYear: "FY2026-27",
    dateFrom: "2026-04-01",
    dateTo: "2027-03-31",
    dateField: "letterDate",
  });

  it("ANDs the canonical filters with the authorization scope", () => {
    const scope = { projectId: "scoped-project" };
    const where = buildRegisterWhere(filters, scope);

    const and = where.AND as unknown[];
    expect(and[0]).toBe(scope);
    const conditions = and.slice(1);
    expect(conditions).toEqual(
      expect.arrayContaining([
        { OR: [{ entityId: UUID.entity }] },
        { OR: [{ projectId: UUID.project }] },
        { OR: [{ claimTypeId: UUID.claimType }] },
        { OR: [{ statusId: UUID.status }] },
        { OR: [{ raisedById: UUID.raisedBy }] },
        { OR: [{ raisedAgainstId: UUID.raisedAgainst }] },
        {
          latestCorrespondence: {
            AND: [
              { OR: [{ fromPartyId: UUID.letterFrom }] },
              { OR: [{ toPartyId: UUID.letterTo }] },
            ],
          },
        },
        { approvedAmount: { gt: 0n } },
        { settledAmount: { gt: 0n } },
        { OR: [{ ownerUserId: UUID.owner }] },
        { OR: [{ hoHandlerUserId: UUID.hoHandler }] },
      ]),
    );
    // statusCategory wins over openOnly.
    expect(conditions).toContainEqual({ status: { category: "CLOSED" } });
    expect(conditions).not.toContainEqual({ status: { category: "OPEN" } });
  });

  it("treats openOnly as the OPEN status category when no category is set", () => {
    const where = matterFilterWhere(
      parseRegisterFilters({ openOnly: "1", statusCategory: "" }),
    );
    expect(where).toEqual({
      AND: [{ status: { category: "OPEN" } }],
    });
  });

  it("filters financial years by the latest letter date with a created-date fallback", () => {
    const where = matterFilterWhere(
      parseRegisterFilters({ financialYear: "FY2026-27" }),
    );
    expect(where).toEqual({
      AND: [
        {
          OR: [
            {
              latestCorrespondence: {
                letterDate: {
                  gte: new Date("2026-04-01T00:00:00.000Z"),
                  lte: new Date("2027-03-31T23:59:59.999Z"),
                },
              },
            },
            {
              latestCorrespondenceId: null,
              createdAt: {
                gte: new Date("2026-04-01T00:00:00.000Z"),
                lte: new Date("2027-03-31T23:59:59.999Z"),
              },
            },
          ],
        },
      ],
    });
  });

  it("falls back to createdAt for a letter-date range when no letter exists", () => {
    const where = matterFilterWhere(
      parseRegisterFilters({
        dateFrom: "2026-01-01",
        dateTo: "2026-01-31",
        dateField: "letterDate",
      }),
    );
    expect(where).toEqual({
      AND: [
        {
          OR: [
            {
              latestCorrespondence: {
                letterDate: {
                  gte: new Date("2026-01-01T00:00:00.000Z"),
                  lte: new Date("2026-01-31T23:59:59.999Z"),
                },
              },
            },
            {
              latestCorrespondenceId: null,
              createdAt: {
                gte: new Date("2026-01-01T00:00:00.000Z"),
                lte: new Date("2026-01-31T23:59:59.999Z"),
              },
            },
          ],
        },
      ],
    });
  });

  it("uses createdAt directly for a created-date range", () => {
    const where = matterFilterWhere(
      parseRegisterFilters({
        dateFrom: "2026-01-01",
        dateTo: "2026-01-31",
        dateField: "createdAt",
      }),
    );
    expect(where).toEqual({
      AND: [
        {
          createdAt: {
            gte: new Date("2026-01-01T00:00:00.000Z"),
            lte: new Date("2026-01-31T23:59:59.999Z"),
          },
        },
      ],
    });
  });

  it("returns an empty predicate when no canonical filter is active", () => {
    expect(matterFilterWhere(emptyMatterFilters())).toEqual({});
  });

  it("maps sort keys to deterministic Prisma order clauses", () => {
    expect(
      matterFilterOrderBy(
        parseRegisterFilters({ sort: "claimed", dir: "desc" }),
      ),
    ).toEqual([{ currentClaimedAmount: "desc" }, { number: "desc" }]);
    expect(
      matterFilterOrderBy(parseRegisterFilters({ sort: "project" })),
    ).toEqual([{ project: { code: "asc" } }, { number: "asc" }]);
    expect(
      matterFilterOrderBy(parseRegisterFilters({ sort: "letterDate" })),
    ).toEqual([
      { latestCorrespondence: { letterDate: "asc" } },
      { number: "asc" },
    ]);
  });
});

describe("dashboard adapters", () => {
  it("maps dashboard filters to canonical filters and back to df_* params", () => {
    const dashboard = {
      ...resetDashboardFilters(),
      q: "road",
      number: "NH48",
      entity: [UUID.entity],
      project: [UUID.project],
      claimType: [UUID.claimType],
      status: [UUID.status],
      party: [UUID.raisedBy],
      dateFrom: "2026-01-01",
      dateTo: "2026-01-31",
      ageDays: 90,
      view: "summary" as const,
    };

    const filters = dashboardFiltersToMatterFilters(dashboard);
    expect(filters.entityIds).toEqual([UUID.entity]);
    expect(filters.projectIds).toEqual([UUID.project]);
    expect(filters.claimTypeIds).toEqual([UUID.claimType]);
    expect(filters.statusIds).toEqual([UUID.status]);
    expect(filters.raisedBy).toEqual([UUID.raisedBy]);
    expect(filters.dateField).toBe("createdAt");

    const roundTripped = parseDashboardFilters(
      matterFiltersToDashboardParams(filters),
    );
    expect(roundTripped).toEqual({
      ...resetDashboardFilters(),
      q: "road",
      number: "NH48",
      entity: [UUID.entity],
      project: [UUID.project],
      claimType: [UUID.claimType],
      status: [UUID.status],
      party: [UUID.raisedBy],
      dateFrom: "2026-01-01",
      dateTo: "2026-01-31",
    });
  });

  it("does not send letter-date ranges to the created-date dashboard contract", () => {
    const filters = parseRegisterFilters({
      dateFrom: "2026-01-01",
      dateTo: "2026-01-31",
      dateField: "letterDate",
    });
    const params = matterFiltersToDashboardParams(filters);
    expect(params.has("df_dateFrom")).toBe(false);
    expect(params.has("df_dateTo")).toBe(false);
  });
});

function paramsNames(params: URLSearchParams): string[] {
  return [...new Set([...params.keys()])];
}
