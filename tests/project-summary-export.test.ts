import { inflateRawSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  canViewDashboard: vi.fn(),
  getProjectSummary: vi.fn(),
  getProjectSummaryClaims: vi.fn(),
  logAudit: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/authz", () => ({
  canViewDashboard: mocks.canViewDashboard,
}));
vi.mock("@/lib/analytics", () => ({
  getProjectSummary: mocks.getProjectSummary,
  getProjectSummaryClaims: mocks.getProjectSummaryClaims,
}));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));

import { GET } from "@/app/api/export/project-summary/route";

const ITEM = {
  id: "p1",
  code: "NH48",
  label: "NH48 — Delhi – Mumbai",
  claims: 4,
  claimed: "100",
  approved: "60",
  rejected: "10",
  received: "20",
  balance: "40",
};

const CLAIM = {
  id: "m1",
  projectId: "p1",
  projectCode: "NH48",
  project: "NH48 — Delhi – Mumbai",
  number: "NH48/001",
  description: "Bridge repair",
  claimed: "100",
  approved: "60",
  rejected: "10",
  received: "20",
  balance: "40",
};

function request(url: string) {
  return { nextUrl: new URL(url) } as unknown as Parameters<typeof GET>[0];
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

describe("GET /api/export/project-summary", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireUser.mockResolvedValue({ id: "user-1" });
    mocks.canViewDashboard.mockReturnValue(true);
    mocks.getProjectSummary.mockResolvedValue([ITEM]);
    mocks.getProjectSummaryClaims.mockResolvedValue([CLAIM]);
    mocks.transaction.mockImplementation(
      (callback: (tx: unknown) => Promise<unknown>) =>
        callback({ auditEvent: { create: vi.fn() } }),
    );
  });

  it("returns a filtered, audited XLSX attachment", async () => {
    const response = await GET(
      request(
        "http://localhost/api/export/project-summary?df_q=bridge&df_number=NH48&df_entity=e1&df_project=p1&df_claimType=c1&df_status=s1&df_party=party1&df_dateFrom=2026-01-01&df_dateTo=2026-01-31&df_ageDays=45&df_view=summary",
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain(
      "spreadsheetml.sheet",
    );
    expect(response.headers.get("Content-Disposition")).toContain(
      "project-summary-",
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const parts = unzip(bytes);
    expect(parts.get("xl/workbook.xml")).toContain('name="Project summary"');
    expect(parts.get("xl/workbook.xml")).toContain('name="Claim detail"');
    const sheet = parts.get("xl/worksheets/sheet1.xml") ?? "";
    for (const header of [
      "Project",
      "Claims",
      "Claimed",
      "Approved",
      "Rejected",
      "Received",
      "Balance",
    ]) {
      expect(sheet).toContain(`>${header}<`);
    }
    expect(sheet).toContain("NH48 — Delhi – Mumbai");
    const detail = parts.get("xl/worksheets/sheet2.xml") ?? "";
    for (const header of [
      "Project",
      "Claim number",
      "Description",
      "Claimed",
      "Approved",
      "Rejected",
      "Received",
      "Balance",
    ]) {
      expect(detail).toContain(`>${header}<`);
    }
    expect(detail).toContain("NH48/001");
    expect(detail).toContain("Bridge repair");

    expect(mocks.canViewDashboard).toHaveBeenCalledWith({ id: "user-1" });
    expect(mocks.getProjectSummary).toHaveBeenCalledWith(
      { id: "user-1" },
      expect.objectContaining({
        q: "bridge",
        number: "NH48",
        entity: ["e1"],
        project: ["p1"],
        claimType: ["c1"],
        status: ["s1"],
        party: ["party1"],
        dateFrom: "2026-01-01",
        dateTo: "2026-01-31",
        ageDays: 45,
        view: "summary",
      }),
    );
    expect(mocks.getProjectSummaryClaims).toHaveBeenCalledWith(
      { id: "user-1" },
      expect.objectContaining({
        q: "bridge",
        project: ["p1"],
        status: ["s1"],
        dateFrom: "2026-01-01",
        dateTo: "2026-01-31",
      }),
    );
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "dashboard.project_summary.export",
        meta: expect.objectContaining({
          rowCount: 1,
          claimCount: 1,
          format: "xlsx",
        }),
      }),
    );
  });

  it("returns 403 without querying analytics when the role cannot view the dashboard", async () => {
    mocks.canViewDashboard.mockReturnValue(false);
    const response = await GET(
      request("http://localhost/api/export/project-summary"),
    );

    expect(response.status).toBe(403);
    expect(mocks.getProjectSummary).not.toHaveBeenCalled();
    expect(mocks.getProjectSummaryClaims).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("returns 500 without leaking data when aggregation fails", async () => {
    mocks.getProjectSummary.mockRejectedValue(new Error("database down"));
    const response = await GET(
      request("http://localhost/api/export/project-summary"),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "The project summary could not be exported. Please try again.",
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
