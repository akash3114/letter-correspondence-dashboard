import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildRegisterCsv } from "@/lib/export/csv";
import {
  buildExportPlan,
  EXPORT_MAX_PAGES,
  EXPORT_PAGE_SIZE,
  EXPORT_ROW_CAP,
  exportTruncationWarning,
} from "@/lib/export/limits";
import { buildRegisterXlsx } from "@/lib/export/xlsx";

function unzip(bytes: Uint8Array): Map<string, string> {
  const buffer = Buffer.from(bytes);
  const entries = new Map<string, string>();
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const compressedLength = buffer.readUInt32LE(offset + 18);
    const name = buffer.toString("utf8", offset + 30, offset + 30 + nameLength);
    const start = offset + 30 + nameLength + extraLength;
    entries.set(
      name,
      inflateRawSync(buffer.subarray(start, start + compressedLength)).toString(
        "utf8",
      ),
    );
    offset = start + compressedLength;
  }
  return entries;
}

const notice = {
  truncated: true,
  exportedRows: 500_000,
  totalRows: 500_001,
  rowCap: 500_000,
  filters: "q=bridge&projectId=NH48",
};

const row = {
  number: "NH48-2026-0007",
  subject: "Pending toll",
};
const columns = [
  { header: "Number", key: "number" },
  { header: "Subject", key: "subject" },
];

describe("export limits", () => {
  it("publishes the retained page, page-count and row caps", () => {
    expect(EXPORT_PAGE_SIZE).toBe(1_000);
    expect(EXPORT_MAX_PAGES).toBe(500);
    expect(EXPORT_ROW_CAP).toBe(500_000);
  });

  it("plans exact pages and only truncates beyond the retained cap", () => {
    expect(
      buildExportPlan({ totalRows: 0, pageSize: 1_000, maxPages: 500 }),
    ).toEqual({ pages: 0, truncated: false, rowCap: 500_000 });
    expect(
      buildExportPlan({ totalRows: 1_000, pageSize: 1_000, maxPages: 500 }),
    ).toEqual({ pages: 1, truncated: false, rowCap: 500_000 });
    expect(
      buildExportPlan({ totalRows: 1_001, pageSize: 1_000, maxPages: 500 }),
    ).toEqual({ pages: 2, truncated: false, rowCap: 500_000 });
    expect(
      buildExportPlan({ totalRows: 500_000, pageSize: 1_000, maxPages: 500 }),
    ).toEqual({ pages: 500, truncated: false, rowCap: 500_000 });
    expect(
      buildExportPlan({ totalRows: 500_001, pageSize: 1_000, maxPages: 500 }),
    ).toEqual({ pages: 500, truncated: true, rowCap: 500_000 });
    expect(
      buildExportPlan({ totalRows: 3_000, pageSize: 1_000, maxPages: 2 }),
    ).toEqual({ pages: 2, truncated: true, rowCap: 2_000 });
  });

  it("never lets a caller raise the published page or row cap", () => {
    expect(
      buildExportPlan({
        totalRows: 10_000_000,
        pageSize: 5_000,
        maxPages: 1_000,
      }),
    ).toEqual({ pages: 500, truncated: true, rowCap: 500_000 });
  });

  it("warns the register only above the retained row cap", () => {
    expect(exportTruncationWarning(EXPORT_ROW_CAP)).toBeNull();
    expect(exportTruncationWarning(EXPORT_ROW_CAP + 1)).toContain("5,00,000");
    expect(exportTruncationWarning(EXPORT_ROW_CAP + 1)).toContain("5,00,001");
  });

  it("renders the register warning as visible status text", () => {
    const registerView = readFileSync(
      fileURLToPath(
        new URL("../components/matters/register-view.tsx", import.meta.url),
      ),
      "utf8",
    ).replaceAll("\r\n", "\n");

    expect(registerView).toContain("exportTruncationWarning(result.total)");
    expect(registerView).toContain('role="status"');
  });
});

describe("export file markers", () => {
  it("adds an Export notice worksheet with every truncation field", () => {
    const parts = unzip(buildRegisterXlsx([row], columns, { notice }));
    const workbook = parts.get("xl/workbook.xml") ?? "";
    const sheet = parts.get("xl/worksheets/sheet2.xml") ?? "";

    expect(workbook).toContain('name="Export notice"');
    for (const label of [
      "EXPORT TRUNCATED",
      "Truncated",
      "Exported rows",
      "Total matching rows",
      "Row cap",
      "Filters",
    ]) {
      expect(sheet).toContain(label);
    }
    expect(sheet).toContain("500001");
    expect(sheet).toContain("q=bridge&amp;projectId=NH48");
  });

  it("marks a partial notice even when its truncated flag is stale", () => {
    const stale = { ...notice, truncated: false };

    const parts = unzip(buildRegisterXlsx([row], columns, { notice: stale }));
    expect(parts.get("xl/workbook.xml")).toContain('name="Export notice"');
    expect(parts.get("xl/worksheets/sheet2.xml")).toContain(">Yes<");

    const csv = buildRegisterCsv([row], columns, { notice: stale });
    expect(csv).toContain("EXPORT TRUNCATED");
  });

  it("omits the notice worksheet when the export is not truncated", () => {
    const parts = unzip(buildRegisterXlsx([row], columns));
    expect(parts.get("xl/workbook.xml")).not.toContain("Export notice");
    expect(parts.size).toBe(6);
  });

  it("appends an explicit EXPORT TRUNCATED final CSV row", () => {
    const csv = buildRegisterCsv([row], columns, { notice });
    const lines = csv.split("\r\n").filter(Boolean);
    const last = lines.at(-1) ?? "";

    expect(last.startsWith("EXPORT TRUNCATED")).toBe(true);
    expect(last).toContain("Exported rows: 500000");
    expect(last).toContain("Total matching rows: 500001");
    expect(last).toContain("Row cap: 500000");
    expect(last).toContain("Filters: q=bridge&projectId=NH48");
  });

  it("keeps a non-truncated CSV free of the marker", () => {
    const csv = buildRegisterCsv([row], columns);
    expect(csv).not.toContain("EXPORT TRUNCATED");
  });
});

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  canAny: vi.fn(),
  list: vi.fn(),
  logAudit: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/authz", () => ({ canAny: mocks.canAny }));
vi.mock("@/lib/matters", () => ({ listRegisterMatters: mocks.list }));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));

import { GET } from "@/app/api/export/route";

const exportRow = {
  id: "matter-1",
  number: "NH48-2026-0007",
  project: "NH48",
  type: "Toll claim",
  statedAmount: "10000000",
  remarks: "note",
  subject: "Pending toll",
  documentCount: 2,
  from: "Contractor A",
  to: "NHAI",
  letterReference: "REF/1",
  letterDate: "2026-04-01",
  currentClaimedAmount: "100000000",
  approvedAmount: "60000000",
  rejectedAmount: "1000000",
  settledAmount: "20000000",
  status: "Under review",
  statusCategory: "OPEN",
  entityCode: "NHAI",
  createdAt: "2026-04-01T00:00:00.000Z",
};

function request(url: string) {
  return { nextUrl: new URL(url) } as unknown as Parameters<typeof GET>[0];
}

function page(query: { page?: number }, rows: unknown[], total: number) {
  return {
    rows,
    total,
    page: query.page ?? 1,
    pageSize: 1_000,
    totalPages: Math.max(1, Math.ceil(total / 1_000)),
  };
}

describe("GET /api/export truncation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireUser.mockResolvedValue({ id: "user-1" });
    mocks.canAny.mockReturnValue(true);
    mocks.list.mockResolvedValue(page({}, [exportRow], 1));
    mocks.transaction.mockImplementation(
      (callback: (tx: unknown) => Promise<unknown>) =>
        callback({ auditEvent: { create: vi.fn() } }),
    );
  });

  it("reports complete exports in headers, audit and CSV without markers", async () => {
    const response = await GET(
      request("http://localhost/api/export?format=csv&q=bridge"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Export-Truncated")).toBe("false");
    expect(response.headers.get("X-Export-Row-Count")).toBe("1");
    expect(response.headers.get("X-Export-Total-Rows")).toBe("1");
    expect(response.headers.get("X-Export-Row-Cap")).toBe("500000");

    const csv = await response.text();
    expect(csv).toContain("NH48-2026-0007");
    expect(csv).not.toContain("EXPORT TRUNCATED");
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        meta: expect.objectContaining({
          truncated: false,
          exportedRowCount: 1,
          totalMatchingRows: 1,
          rowCap: 500_000,
          filters: expect.objectContaining({ q: "bridge", format: "csv" }),
        }),
      }),
    );
  });

  it("marks a capped XLSX export in the file, headers and audit", async () => {
    mocks.list.mockImplementation(
      async (_user: unknown, query: { page?: number }) =>
        page(query, query.page === 1 ? [exportRow] : [], 500_001),
    );

    const response = await GET(
      request("http://localhost/api/export?format=xlsx&q=bridge"),
    );

    expect(response.status).toBe(200);
    expect(mocks.list).toHaveBeenCalledTimes(500);
    expect(response.headers.get("X-Export-Truncated")).toBe("true");
    expect(response.headers.get("X-Export-Row-Count")).toBe("1");
    expect(response.headers.get("X-Export-Total-Rows")).toBe("500001");
    expect(response.headers.get("X-Export-Row-Cap")).toBe("500000");

    const parts = unzip(new Uint8Array(await response.arrayBuffer()));
    expect(parts.get("xl/workbook.xml")).toContain('name="Export notice"');
    const noticeSheet = parts.get("xl/worksheets/sheet2.xml") ?? "";
    expect(noticeSheet).toContain("EXPORT TRUNCATED");
    expect(noticeSheet).toContain("500001");
    expect(noticeSheet).toContain("Filters");
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        meta: expect.objectContaining({
          truncated: true,
          exportedRowCount: 1,
          totalMatchingRows: 500_001,
          rowCap: 500_000,
          filters: expect.objectContaining({ q: "bridge", format: "xlsx" }),
        }),
      }),
    );
  });

  it("never reports false when fewer rows were fetched than matched", async () => {
    mocks.list
      .mockResolvedValueOnce(page({ page: 1 }, [exportRow], 1_500))
      .mockResolvedValueOnce(page({ page: 2 }, [], 1_500));

    const response = await GET(
      request("http://localhost/api/export?format=csv&q=bridge"),
    );

    expect(response.headers.get("X-Export-Truncated")).toBe("true");
    expect(response.headers.get("X-Export-Row-Count")).toBe("1");
    expect(response.headers.get("X-Export-Total-Rows")).toBe("1500");
    expect(response.headers.get("X-Export-Row-Cap")).toBe("500000");

    const csv = await response.text();
    const last = csv.split("\r\n").filter(Boolean).at(-1) ?? "";
    expect(last.startsWith("EXPORT TRUNCATED")).toBe(true);
    expect(last).toContain("Total matching rows: 1500");
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        meta: expect.objectContaining({
          truncated: true,
          exportedRowCount: 1,
          totalMatchingRows: 1_500,
          rowCap: 500_000,
        }),
      }),
    );
  });

  it("keeps the retained row cap when a reader reports a smaller page size", async () => {
    mocks.list.mockResolvedValue({
      rows: [exportRow],
      total: 2,
      page: 1,
      pageSize: 2,
      totalPages: 1,
    });

    const response = await GET(
      request("http://localhost/api/export?format=csv&q=bridge"),
    );

    expect(response.headers.get("X-Export-Truncated")).toBe("true");
    expect(response.headers.get("X-Export-Row-Count")).toBe("1");
    expect(response.headers.get("X-Export-Total-Rows")).toBe("2");
    expect(response.headers.get("X-Export-Row-Cap")).toBe("500000");
  });
});
