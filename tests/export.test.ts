import { inflateRawSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildRegisterCsv, escapeCsvCell } from "@/lib/export/csv";
import { buildRegisterXlsx } from "@/lib/export/xlsx";

const REQUIRED_PARTS = [
  "[Content_Types].xml",
  "_rels/.rels",
  "xl/workbook.xml",
  "xl/_rels/workbook.xml.rels",
  "xl/worksheets/sheet1.xml",
  "docProps/app.xml",
];

function centralDirectoryNames(bytes: Uint8Array): string[] {
  const buffer = Buffer.from(bytes);
  const end = buffer.length - 22;
  expect(buffer.readUInt32LE(end)).toBe(0x06054b50);
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let index = 0; index < count; index += 1) {
    expect(buffer.readUInt32LE(offset)).toBe(0x02014b50);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    names.push(buffer.toString("utf8", offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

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

describe("buildRegisterXlsx", () => {
  it("writes a ZIP with the required OOXML parts", () => {
    const bytes = buildRegisterXlsx([], [{ header: "Number", key: "number" }]);
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(centralDirectoryNames(bytes)).toEqual(REQUIRED_PARTS);

    const parts = unzip(bytes);
    expect(parts.get("[Content_Types].xml")).toContain(
      "xl/worksheets/sheet1.xml",
    );
    expect(parts.get("xl/_rels/workbook.xml.rels")).toContain(
      'Target="worksheets/sheet1.xml"',
    );
    expect(parts.get("xl/workbook.xml")).toContain('r:id="rId1"');
  });

  it("escapes XML metacharacters in headers and inline-string cells", () => {
    const value = `A&B <"quoted"> 'single'`;
    const bytes = buildRegisterXlsx(
      [{ number: value }],
      [{ header: "Number & <header>", key: "number" }],
    );
    const sheet = unzip(bytes).get("xl/worksheets/sheet1.xml") ?? "";
    expect(sheet).toContain("Number &amp; &lt;header&gt;");
    expect(sheet).toContain(
      "A&amp;B &lt;&quot;quoted&quot;&gt; &apos;single&apos;",
    );
    expect(sheet).toContain('t="inlineStr"');
    expect(sheet).toContain('<is><t xml:space="preserve">');
  });
});

describe("CSV export", () => {
  it("escapes cells per RFC 4180 and prefixes a UTF-8 BOM", () => {
    expect(escapeCsvCell('He said "hi", again')).toBe(
      '"He said ""hi"", again"',
    );
    const csv = buildRegisterCsv(
      [
        {
          number: "NH48,2026",
          subject: 'Line one\nLine "two"',
        },
      ],
      [
        { header: "Number", key: "number" },
        { header: "Subject", key: "subject" },
      ],
    );
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"NH48,2026"');
    expect(csv).toContain('"Line one\nLine ""two"""');
    expect(csv).toContain("\r\n");
  });

  it("neutralizes spreadsheet formula injection", () => {
    const csv = buildRegisterCsv(
      [
        {
          formula: "=SUM(A1:A2)",
          plus: "+1+1",
          minus: "-CMD",
          at: "@SUM(A1)",
        },
      ],
      [
        { header: "Formula", key: "formula" },
        { header: "Plus", key: "plus" },
        { header: "Minus", key: "minus" },
        { header: "At", key: "at" },
      ],
    );
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'+1+1");
    expect(csv).toContain("'-CMD");
    expect(csv).toContain("'@SUM(A1)");
  });
});

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  can: vi.fn(),
  list: vi.fn(),
  logAudit: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/authz", () => ({ can: mocks.can }));
vi.mock("@/lib/matters", () => ({ listRegisterMatters: mocks.list }));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));

import { GET } from "@/app/api/export/route";

const UUID = "11111111-2222-3333-4444-555555555555";

function request(url: string) {
  return { nextUrl: new URL(url) } as unknown as Parameters<typeof GET>[0];
}

const row = {
  id: "matter-1",
  number: "NH48-2026-0007",
  project: "NH48",
  type: "Toll claim",
  statedAmount: "10000000",
  remarks: "A&B <note>",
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
} as never;

describe("GET /api/export", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireUser.mockResolvedValue({ id: "user-1" });
    mocks.can.mockReturnValue(true);
    mocks.list.mockResolvedValue({
      rows: [row],
      total: 1,
      page: 1,
      pageSize: 200,
      totalPages: 1,
    });
    mocks.transaction.mockImplementation(
      (callback: (tx: unknown) => Promise<unknown>) =>
        callback({ auditEvent: { create: vi.fn() } }),
    );
  });

  it("forwards register filters and returns an audited xlsx attachment", async () => {
    const url = `http://localhost/api/export?q=bridge&entityId=${UUID}&statusId=${UUID}&from=2026-04-01&to=2027-03-31&openOnly=1&statusCategory=OPEN`;
    const response = await GET(request(url));

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain(
      "spreadsheetml.sheet",
    );
    expect(response.headers.get("Content-Disposition")).toContain("attachment");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(centralDirectoryNames(bytes)).toContain("xl/worksheets/sheet1.xml");

    expect(mocks.list).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        q: "bridge",
        entityId: UUID,
        statusId: UUID,
        from: "2026-04-01",
        to: "2027-03-31",
        openOnly: true,
        statusCategory: "OPEN",
        page: 1,
        pageSize: 10000,
      }),
    );
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "register.export",
        entityType: "Matter",
        meta: expect.objectContaining({ rowCount: 1, format: "xlsx" }),
      }),
    );
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it("returns 403 without reading matters when export is not allowed", async () => {
    mocks.can.mockReturnValue(false);
    const response = await GET(request("http://localhost/api/export"));
    expect(response.status).toBe(403);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("supports CSV with the same scoped rows", async () => {
    const response = await GET(
      request("http://localhost/api/export?format=csv"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/csv");
    // UTF-8 decode (Response.text) strips the BOM, so assert the raw bytes.
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const body = await response.text();
    expect(body).toContain("NH48-2026-0007");
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        meta: expect.objectContaining({ format: "csv" }),
      }),
    );
  });
});
