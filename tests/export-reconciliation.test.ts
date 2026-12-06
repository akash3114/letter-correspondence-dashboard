import { beforeEach, describe, expect, it, vi } from "vitest";
import { financialYearForMatter } from "@/lib/financial-year";
import {
  emptyMatterFilters,
  exportParams,
  parseExportFilters,
  type MatterFilterState,
} from "@/lib/matter-filters";
import type { RegisterRow } from "@/lib/matters";

/**
 * The database reconciliation suite proves the register query itself. This
 * suite proves the next boundary: the export route must emit exactly the rows
 * and exact rupee amounts the register returned for the same canonical filter
 * state. It stays runnable without PostgreSQL.
 */

type FixtureRow = RegisterRow & {
  entityId: string;
  projectId: string;
  claimTypeId: string;
};

function row(
  overrides: Partial<FixtureRow> & Pick<FixtureRow, "id">,
): FixtureRow {
  const base: FixtureRow = {
    id: overrides.id,
    number: overrides.id,
    project: "A1",
    type: "Type A",
    statedAmount: null,
    remarks: null,
    subject: "Fixture claim",
    documentCount: 0,
    latestFrom: null,
    latestTo: null,
    referenceNo: null,
    letterDate: null,
    currentClaimedAmount: "0",
    approvedAmount: "0",
    rejectedAmount: "0",
    settledAmount: "0",
    status: "Open",
    statusCategory: "OPEN",
    entityCode: "ENTITY-A",
    priority: "Medium",
    dueDate: null,
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    version: 1,
    from: null,
    to: null,
    letterReference: null,
    claimedAmount: "0",
    entityId: ENTITY_A,
    projectId: "project-a1",
    claimTypeId: "type-a",
  };
  return { ...base, ...overrides };
}

const ENTITY_A = "11111111-1111-4111-8111-111111111111";
const ENTITY_B = "22222222-2222-4222-8222-222222222222";

const MATTER_1 = row({
  id: "matter-1",
  number: "FIN-A1-001",
  subject: "Matter one",
  entityId: ENTITY_A,
  entityCode: "ENTITY-A",
  projectId: "project-a1",
  project: "A1",
  claimTypeId: "type-a",
  type: "Type A",
  currentClaimedAmount: "100",
  claimedAmount: "100",
  approvedAmount: "60",
  rejectedAmount: "10",
  settledAmount: "20",
  status: "Open A",
  statusCategory: "OPEN",
  createdAt: "2026-05-01T00:00:00.000Z",
  letterDate: "2025-12-15",
  referenceNo: "L-1",
});

const MATTER_2 = row({
  id: "matter-2",
  number: "FIN-B1-001",
  subject: "Matter two",
  entityId: ENTITY_B,
  entityCode: "ENTITY-B",
  projectId: "project-b1",
  project: "B1",
  claimTypeId: "type-b",
  type: "Type B",
  currentClaimedAmount: "50",
  claimedAmount: "50",
  status: "Closed B",
  statusCategory: "CLOSED",
  createdAt: "2026-04-10T00:00:00.000Z",
  letterDate: null,
});

const MATTER_3 = row({
  id: "matter-3",
  number: "FIN-A1-002",
  subject: "Matter three",
  entityId: ENTITY_A,
  entityCode: "ENTITY-A",
  projectId: "project-a1",
  project: "A1",
  claimTypeId: "type-a",
  type: "Type A",
  currentClaimedAmount: "25",
  claimedAmount: "25",
  settledAmount: "5",
  status: "Open A",
  statusCategory: "OPEN",
  createdAt: "2026-03-01T00:00:00.000Z",
  letterDate: "2026-04-02",
  referenceNo: "L-3",
});

const FIXTURE = [MATTER_1, MATTER_2, MATTER_3] as const;

/**
 * Independent register oracle for the fixture. It uses the production
 * financial-year helper only to select fixture rows, so a helper regression
 * changes the selected set and fails the explicit expected ids below. The
 * database suite, not this unit boundary, owns proof of the SQL FY predicate.
 */
function registerRows(filters: MatterFilterState): FixtureRow[] {
  let rows = [...FIXTURE];
  if (filters.entityIds.length > 0) {
    rows = rows.filter((item) => filters.entityIds.includes(item.entityId));
  }
  if (filters.projectIds.length > 0) {
    rows = rows.filter((item) => filters.projectIds.includes(item.projectId));
  }
  if (filters.claimTypeIds.length > 0) {
    rows = rows.filter((item) =>
      filters.claimTypeIds.includes(item.claimTypeId),
    );
  }
  if (filters.approvedOnly) {
    rows = rows.filter((item) => BigInt(item.approvedAmount) > 0n);
  }
  if (filters.settledOnly) {
    rows = rows.filter((item) => BigInt(item.settledAmount) > 0n);
  }
  const category = filters.statusCategory || (filters.openOnly ? "OPEN" : "");
  if (category) {
    rows = rows.filter((item) => item.statusCategory === category);
  }
  if (filters.financialYear) {
    rows = rows.filter(
      (item) =>
        financialYearForMatter({
          latestLetterDate: item.letterDate,
          createdAt: item.createdAt,
        }) === filters.financialYear,
    );
  }
  return rows;
}

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  list: vi.fn(),
  logAudit: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/matters", () => ({ listRegisterMatters: mocks.list }));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));

import { GET } from "@/app/api/export/route";

function exportHref(filters: MatterFilterState): string {
  return `/api/export?${exportParams(filters).toString()}`;
}

function csvUrl(href: string): URL {
  const url = new URL(href, "http://localhost");
  url.searchParams.set("format", "csv");
  url.searchParams.set("raw", "1");
  return url;
}

function request(url: URL) {
  return { nextUrl: url } as unknown as Parameters<typeof GET>[0];
}

/** CSV values in this fixture never contain commas, quotes or newlines. */
function parseCsv(text: string): Record<string, string>[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  const headers = lines[0].split(",");
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(
      headers.map((header, index) => [header, cells[index] ?? ""]),
    );
  });
}

function rupees(value: string | undefined): bigint {
  return BigInt((value ?? "").replace(/^'/, "") || "0");
}

function sum(records: Record<string, string>[], column: string): bigint {
  return records.reduce((total, record) => total + rupees(record[column]), 0n);
}

async function exportCsv(href: string) {
  const response = await GET(request(csvUrl(href)));
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).not.toContain("EXPORT TRUNCATED");
  return { response, records: parseCsv(text) };
}

const cases: {
  name: string;
  patch: Partial<MatterFilterState>;
  ids: string[];
}[] = [
  { name: "no filter", patch: {}, ids: ["matter-1", "matter-2", "matter-3"] },
  {
    name: "approved only",
    patch: { approvedOnly: true },
    ids: ["matter-1"],
  },
  {
    name: "settled only",
    patch: { settledOnly: true },
    ids: ["matter-1", "matter-3"],
  },
  {
    name: "open only",
    patch: { openOnly: true },
    ids: ["matter-1", "matter-3"],
  },
  {
    name: "closed status category",
    patch: { statusCategory: "CLOSED" },
    ids: ["matter-2"],
  },
  {
    name: "entity",
    patch: { entityIds: [ENTITY_A] },
    ids: ["matter-1", "matter-3"],
  },
  {
    name: "project",
    patch: { projectIds: ["project-a1"] },
    ids: ["matter-1", "matter-3"],
  },
  {
    name: "claim type",
    patch: { claimTypeIds: ["type-a"] },
    ids: ["matter-1", "matter-3"],
  },
  {
    name: "latest-letter financial year",
    patch: { financialYear: "FY2025-26" },
    ids: ["matter-1"],
  },
  {
    name: "fallback financial year",
    patch: { financialYear: "FY2026-27" },
    ids: ["matter-2", "matter-3"],
  },
];

describe("export reconciliation without a database", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireUser.mockResolvedValue({
      id: "fixture-user",
      role: {
        key: "HO_USER",
        permissions: [{ action: "view" }, { action: "export" }],
      },
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["view", "export"],
        },
      ],
    });
    mocks.transaction.mockImplementation(
      (callback: (tx: unknown) => Promise<unknown>) =>
        callback({ auditEvent: { create: vi.fn() } }),
    );
    mocks.list.mockImplementation(
      async (_user: unknown, filters: MatterFilterState, action: string) => {
        expect(action).toBe("export");
        const rows = registerRows(filters);
        return {
          rows,
          total: rows.length,
          page: filters.page,
          pageSize: filters.pageSize,
          totalPages: 1,
          filters,
        };
      },
    );
  });

  it.each(cases)(
    "exports the register's exact rows and rupee amounts for $name",
    async ({ patch, ids }) => {
      const filters: MatterFilterState = { ...emptyMatterFilters(), ...patch };
      const expected = registerRows(filters);
      expect(expected.map((item) => item.id)).toEqual(ids);

      const href = exportHref(filters);
      const parsed = parseExportFilters(
        new URL(href, "http://localhost").searchParams,
      );
      expect(parsed).toMatchObject(patch);

      const { response, records } = await exportCsv(href);

      expect(response.headers.get("X-Export-Truncated")).toBe("false");
      expect(response.headers.get("X-Export-Row-Count")).toBe(
        String(ids.length),
      );
      expect(response.headers.get("X-Export-Total-Rows")).toBe(
        String(ids.length),
      );
      expect(records.map((record) => record["Claim id"])).toEqual(ids);

      expect(sum(records, "Claimed (INR)")).toBe(
        expected.reduce(
          (total, item) => total + BigInt(item.currentClaimedAmount),
          0n,
        ),
      );
      expect(sum(records, "Approved (INR)")).toBe(
        expected.reduce(
          (total, item) => total + BigInt(item.approvedAmount),
          0n,
        ),
      );
      expect(sum(records, "Settled (INR)")).toBe(
        expected.reduce(
          (total, item) => total + BigInt(item.settledAmount),
          0n,
        ),
      );
      expect(sum(records, "Outstanding (INR)")).toBe(
        expected.reduce(
          (total, item) =>
            total + BigInt(item.approvedAmount) - BigInt(item.settledAmount),
          0n,
        ),
      );
      expect(sum(records, "Rejected (INR)")).toBe(
        expected.reduce(
          (total, item) => total + BigInt(item.rejectedAmount),
          0n,
        ),
      );

      for (const item of expected) {
        const record = records.find(
          (candidate) => candidate["Claim id"] === item.id,
        );
        expect(record, item.id).toBeDefined();
        expect(rupees(record?.["Claimed (INR)"]), item.id).toBe(
          BigInt(item.currentClaimedAmount),
        );
        expect(rupees(record?.["Approved (INR)"]), item.id).toBe(
          BigInt(item.approvedAmount),
        );
        expect(rupees(record?.["Rejected (INR)"]), item.id).toBe(
          BigInt(item.rejectedAmount),
        );
        expect(rupees(record?.["Settled (INR)"]), item.id).toBe(
          BigInt(item.settledAmount),
        );
        expect(rupees(record?.["Outstanding (INR)"]), item.id).toBe(
          BigInt(item.approvedAmount) - BigInt(item.settledAmount),
        );
      }

      expect(mocks.list).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ...patch, page: 1, pageSize: 1000 }),
        "export",
      );
    },
  );

  it("keeps a negative outstanding amount exact instead of clamping it", async () => {
    const filters: MatterFilterState = { ...emptyMatterFilters() };
    const { records } = await exportCsv(exportHref(filters));

    expect(
      rupees(
        records.find((item) => item["Claim id"] === "matter-1")?.[
          "Outstanding (INR)"
        ],
      ),
    ).toBe(40n);
    expect(
      rupees(
        records.find((item) => item["Claim id"] === "matter-2")?.[
          "Outstanding (INR)"
        ],
      ),
    ).toBe(0n);
    expect(
      rupees(
        records.find((item) => item["Claim id"] === "matter-3")?.[
          "Outstanding (INR)"
        ],
      ),
    ).toBe(-5n);
  });
});
