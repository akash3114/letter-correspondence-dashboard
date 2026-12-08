import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  buildProjectClaims,
  buildProjectSummary,
  claimDescription,
  type ProjectSummaryItem,
} from "@/lib/analytics";
import { resetDashboardFilters } from "@/lib/dashboard-filters";
import { projectSummaryExportHref } from "@/lib/dashboard-view";
import {
  buildProjectSummaryTotals,
  formatProjectSummaryDescription,
} from "@/lib/project-summary-description";
import {
  PROJECT_CLAIM_COLUMNS,
  PROJECT_SUMMARY_COLUMNS,
  buildProjectSummaryXlsx,
  projectClaimRows,
  projectSummaryRows,
} from "@/lib/export/project-summary";

const projects = [
  { id: "p1", code: "NH48", name: "Delhi – Mumbai" },
  { id: "p2", code: "NH44", name: "North corridor" },
];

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

describe("buildProjectSummary", () => {
  it("sums claimed, approved, rejected and received per project", () => {
    const summary = buildProjectSummary(
      [
        {
          projectId: "p1",
          currentClaimedAmount: 100n,
          approvedAmount: 60n,
          rejectedAmount: 10n,
          settledAmount: 20n,
        },
        {
          projectId: "p1",
          currentClaimedAmount: 50n,
          approvedAmount: 10n,
          rejectedAmount: 5n,
          settledAmount: 5n,
        },
        {
          projectId: "p2",
          currentClaimedAmount: 25n,
          approvedAmount: 0n,
          rejectedAmount: 0n,
          settledAmount: 0n,
        },
      ],
      projects,
    );

    expect(summary).toEqual([
      {
        id: "p1",
        code: "NH48",
        label: "NH48 — Delhi – Mumbai",
        claims: 2,
        claimed: "150",
        approved: "70",
        rejected: "15",
        received: "25",
        balance: "45",
      },
      {
        id: "p2",
        code: "NH44",
        label: "NH44 — North corridor",
        claims: 1,
        claimed: "25",
        approved: "0",
        rejected: "0",
        received: "0",
        balance: "0",
      },
    ]);
  });

  it("keeps a negative outstanding exact and preserves bigint precision", () => {
    const summary = buildProjectSummary(
      [
        {
          projectId: "p1",
          currentClaimedAmount: 9_007_199_254_740_993n,
          approvedAmount: 10n,
          rejectedAmount: 0n,
          settledAmount: 99n,
        },
      ],
      projects,
    );

    expect(summary[0]?.claimed).toBe("9007199254740993");
    expect(summary[0]?.balance).toBe("-89");
  });

  it("uses the project id as a label fallback and orders by claim count", () => {
    const summary = buildProjectSummary(
      [
        { projectId: "unknown", currentClaimedAmount: 1n },
        { projectId: "p2", currentClaimedAmount: 2n },
        { projectId: "p2", currentClaimedAmount: 3n },
      ],
      projects,
    );

    expect(summary.map((item) => item.code)).toEqual(["NH44", "unknown"]);
    expect(summary[1]?.label).toBe("unknown");
  });
});

describe("claim description fallback", () => {
  it("prefers the subject, then remarks, then the claim number", () => {
    expect(claimDescription("Bridge repair", "urgent", "NH48/001")).toBe(
      "Bridge repair",
    );
    expect(claimDescription("   ", "Drainage clearing", "NH48/002")).toBe(
      "Drainage clearing",
    );
    expect(claimDescription("", "  ", "NH48/003")).toBe("Claim NH48/003");
    expect(claimDescription(null, null, "NH48/004")).toBe("Claim NH48/004");
  });
});

describe("buildProjectClaims", () => {
  it("maps each filtered claim with project, description and exact amounts", () => {
    const claims = buildProjectClaims(
      [
        {
          id: "m1",
          number: "NH48/002",
          subject: "   ",
          remarks: "Drainage clearing",
          projectId: "p1",
          currentClaimedAmount: 100n,
          approvedAmount: 60n,
          rejectedAmount: 10n,
          settledAmount: 20n,
        },
        {
          id: "m2",
          number: "NH44/001",
          subject: "",
          remarks: null,
          projectId: "p2",
          currentClaimedAmount: 25n,
          approvedAmount: 0n,
          rejectedAmount: 0n,
          settledAmount: 0n,
        },
        {
          id: "m3",
          number: "NH48/001",
          subject: "Bridge repair",
          remarks: "urgent",
          projectId: "p1",
          currentClaimedAmount: 50n,
          approvedAmount: 10n,
          rejectedAmount: 5n,
          settledAmount: 40n,
        },
      ],
      projects,
    );

    expect(claims).toEqual([
      {
        id: "m2",
        projectId: "p2",
        projectCode: "NH44",
        project: "NH44 — North corridor",
        number: "NH44/001",
        description: "Claim NH44/001",
        claimed: "25",
        approved: "0",
        rejected: "0",
        received: "0",
        balance: "0",
      },
      {
        id: "m3",
        projectId: "p1",
        projectCode: "NH48",
        project: "NH48 — Delhi – Mumbai",
        number: "NH48/001",
        description: "Bridge repair",
        claimed: "50",
        approved: "10",
        rejected: "5",
        received: "40",
        balance: "-30",
      },
      {
        id: "m1",
        projectId: "p1",
        projectCode: "NH48",
        project: "NH48 — Delhi – Mumbai",
        number: "NH48/002",
        description: "Drainage clearing",
        claimed: "100",
        approved: "60",
        rejected: "10",
        received: "20",
        balance: "40",
      },
    ]);
  });

  it("keeps the individual negative outstanding exact and preserves bigint precision", () => {
    const [claim] = buildProjectClaims(
      [
        {
          id: "m1",
          number: "NH48/001",
          subject: "Bridge repair",
          projectId: "p1",
          currentClaimedAmount: 9_007_199_254_740_993n,
          approvedAmount: 10n,
          rejectedAmount: 0n,
          settledAmount: 99n,
        },
      ],
      projects,
    );

    expect(claim?.claimed).toBe("9007199254740993");
    expect(claim?.balance).toBe("-89");
  });

  it("falls back to the project id when the project label is missing", () => {
    const [claim] = buildProjectClaims(
      [
        {
          id: "m1",
          number: "X/001",
          subject: "Bridge repair",
          projectId: "unknown",
        },
      ],
      projects,
    );

    expect(claim?.projectCode).toBe("unknown");
    expect(claim?.project).toBe("unknown");
  });
});

describe("project summary aggregate description", () => {
  const filtered: ProjectSummaryItem[] = [
    {
      id: "p1",
      code: "NH48",
      label: "NH48 — Delhi – Mumbai",
      claims: 2,
      claimed: "1500000000",
      approved: "700000000",
      rejected: "150000000",
      received: "250000000",
      balance: "450000000",
    },
    {
      id: "p2",
      code: "NH44",
      label: "NH44 — North corridor",
      claims: 1,
      claimed: "250000000",
      approved: "0",
      rejected: "0",
      received: "0",
      balance: "0",
    },
  ];

  it("totals every displayed column with BigInt-safe arithmetic", () => {
    expect(buildProjectSummaryTotals(filtered)).toEqual({
      projects: 2,
      claims: 3,
      claimed: 1_750_000_000n,
      approved: 700_000_000n,
      rejected: 150_000_000n,
      received: 250_000_000n,
      balance: 450_000_000n,
    });
  });

  it("describes the filtered claim totals in two plain sentences", () => {
    expect(formatProjectSummaryDescription(filtered)).toBe(
      "Across 2 projects and 3 claims, ₹175.00 crore is claimed, ₹70.00 crore is approved, and ₹15.00 crore is rejected. Received amounts total ₹25.00 crore; the outstanding balance is ₹45.00 crore, calculated per project as approved less received.",
    );
  });

  it("uses singular nouns and keeps oversized amounts exact", () => {
    const [item] = buildProjectSummary(
      [
        {
          projectId: "p1",
          currentClaimedAmount: 9_007_199_254_740_993n,
          approvedAmount: 10n,
          rejectedAmount: 1n,
          settledAmount: 0n,
        },
      ],
      projects,
    );
    if (!item) throw new Error("expected a project summary row");
    const totals = buildProjectSummaryTotals([item]);
    expect(totals.claimed).toBe(9_007_199_254_740_993n);
    expect(totals.balance).toBe(10n);

    const description = formatProjectSummaryDescription([item]);
    expect(description).toContain("Across 1 project and 1 claim,");
    expect(description).toContain("₹90,07,19,925.47 crore is claimed");
    expect(description).toContain("the outstanding balance is ₹0.00 crore");
    expect(description).not.toContain("-₹");
  });

  it("keeps a negative balance exact and handles an empty summary", () => {
    const first = filtered[0];
    if (!first) throw new Error("expected a filtered project row");
    const negativeBalance: ProjectSummaryItem = {
      ...first,
      balance: "-50000000",
    };
    expect(buildProjectSummaryTotals([negativeBalance]).balance).toBe(
      -50_000_000n,
    );
    expect(formatProjectSummaryDescription([negativeBalance])).toContain(
      "the outstanding balance is -₹5.00 crore",
    );
    expect(buildProjectSummaryTotals([])).toEqual({
      projects: 0,
      claims: 0,
      claimed: 0n,
      approved: 0n,
      rejected: 0n,
      received: 0n,
      balance: 0n,
    });
    expect(formatProjectSummaryDescription([])).toContain(
      "Across 0 projects and 0 claims",
    );
  });
});

describe("project summary export href", () => {
  it("carries every dashboard filter and omits the navigation view", () => {
    const href = projectSummaryExportHref({
      ...resetDashboardFilters(),
      status: ["s1"],
      dateFrom: "2026-01-01",
      view: "summary",
    });

    expect(href).toContain("/api/export/project-summary?");
    expect(href).toContain("df_status=s1");
    expect(href).toContain("df_dateFrom=2026-01-01");
    expect(href).not.toContain("df_view");
    expect(projectSummaryExportHref(resetDashboardFilters())).toBe(
      "/api/export/project-summary",
    );
  });
});

describe("project summary XLSX", () => {
  it("uses the exact financial columns and a named worksheet", () => {
    const summary = buildProjectSummary(
      [
        {
          projectId: "p1",
          currentClaimedAmount: 100n,
          approvedAmount: 60n,
          rejectedAmount: 10n,
          settledAmount: 20n,
        },
      ],
      projects,
    );
    const rows = projectSummaryRows(summary);
    expect(Object.keys(rows[0] ?? {})).toEqual(
      PROJECT_SUMMARY_COLUMNS.map((column) => column.key),
    );
    expect(rows[0]).toMatchObject({
      project: "NH48 — Delhi – Mumbai",
      claims: "1",
      claimed: "100",
      approved: "60",
      rejected: "10",
      received: "20",
      balance: "40",
    });

    const parts = unzip(buildProjectSummaryXlsx(summary));
    const workbook = parts.get("xl/workbook.xml") ?? "";
    const sheet = parts.get("xl/worksheets/sheet1.xml") ?? "";
    expect(workbook).toContain('name="Project summary"');
    expect(sheet).toContain(">Claimed<");
    expect(sheet).toContain(">Balance<");
    expect(sheet).toContain("NH48 — Delhi – Mumbai");
    expect(sheet).toContain(">100<");
  });

  it("exports a negative outstanding exactly", () => {
    const summary = buildProjectSummary(
      [
        {
          projectId: "p1",
          currentClaimedAmount: 100n,
          approvedAmount: 10n,
          rejectedAmount: 0n,
          settledAmount: 99n,
        },
      ],
      projects,
    );
    const rows = projectSummaryRows(summary);
    expect(rows[0]?.balance).toBe("-89");

    const sheet = unzip(buildProjectSummaryXlsx(summary)).get(
      "xl/worksheets/sheet1.xml",
    );
    expect(sheet).toContain(">-89<");
  });

  it("keeps the aggregate on sheet 1 and puts individual claims on sheet 2", () => {
    const summary = buildProjectSummary(
      [
        {
          projectId: "p1",
          currentClaimedAmount: 100n,
          approvedAmount: 60n,
          rejectedAmount: 10n,
          settledAmount: 20n,
        },
      ],
      projects,
    );
    const claims = buildProjectClaims(
      [
        {
          id: "m1",
          number: "NH48/001",
          subject: "Bridge repair",
          remarks: "urgent",
          projectId: "p1",
          currentClaimedAmount: 100n,
          approvedAmount: 60n,
          rejectedAmount: 10n,
          settledAmount: 20n,
        },
      ],
      projects,
    );

    const claimRows = projectClaimRows(claims);
    expect(Object.keys(claimRows[0] ?? {})).toEqual(
      PROJECT_CLAIM_COLUMNS.map((column) => column.key),
    );
    expect(claimRows[0]).toMatchObject({
      project: "NH48 — Delhi – Mumbai",
      number: "NH48/001",
      description: "Bridge repair",
      claimed: "100",
      approved: "60",
      rejected: "10",
      received: "20",
      balance: "40",
    });

    const parts = unzip(buildProjectSummaryXlsx(summary, claims));
    const workbook = parts.get("xl/workbook.xml") ?? "";
    const aggregate = parts.get("xl/worksheets/sheet1.xml") ?? "";
    const detail = parts.get("xl/worksheets/sheet2.xml") ?? "";
    expect(workbook).toContain('name="Project summary"');
    expect(workbook).toContain('name="Claim detail"');
    expect(workbook).toContain('r:id="rId2"');
    expect(aggregate).toContain(">Claimed<");
    expect(aggregate).toContain("NH48 — Delhi – Mumbai");
    expect(detail).toContain(">Description<");
    expect(detail).toContain(">Claim number<");
    expect(detail).toContain("NH48/001");
    expect(detail).toContain("Bridge repair");
    expect(detail).toContain(">40<");
    expect(parts.get("[Content_Types].xml")).toContain(
      "xl/worksheets/sheet2.xml",
    );
  });
});
