import type { NextRequest } from "next/server";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { canAny } from "@/lib/authz";
import { buildRegisterCsv } from "@/lib/export/csv";
import {
  buildExportPlan,
  EXPORT_MAX_PAGES,
  EXPORT_PAGE_SIZE,
  type ExportNotice,
} from "@/lib/export/limits";
import { buildRegisterXlsx, type XlsxColumn } from "@/lib/export/xlsx";
import { outstandingAmount } from "@/lib/financials";
import {
  exportParams,
  parseExportFilters,
  type MatterFilterState,
} from "@/lib/matter-filters";
import type { RegisterRow } from "@/lib/matters";
import { listRegisterMatters } from "@/lib/matters";
import { formatRupeesAsCrore } from "@/lib/money";

type ColumnSpec = XlsxColumn & {
  value: (row: RegisterRow) => string;
  optional?: boolean;
};

function text(value: string | null | undefined): string {
  return value ?? "";
}

/** Register amounts are raw INR decimal strings; display them in crore. */
function crore(value: string | null | undefined): string {
  if (!value || !/^-?\d+$/.test(value)) return text(value);
  return formatRupeesAsCrore(BigInt(value));
}

function rupees(row: RegisterRow, key: keyof RegisterRow): string {
  return String(row[key] ?? "");
}

function outstanding(row: RegisterRow): bigint {
  return outstandingAmount(
    BigInt(row.approvedAmount || "0"),
    BigInt(row.settledAmount || "0"),
  );
}

const COLUMNS: ColumnSpec[] = [
  { key: "number", header: "Number", value: (row) => text(row.number) },
  { key: "project", header: "Project", value: (row) => text(row.project) },
  { key: "type", header: "Type", value: (row) => text(row.type) },
  {
    key: "amountFromDescription",
    header: "Amount from description",
    value: (row) => crore(row.statedAmount),
  },
  { key: "remarks", header: "Remarks", value: (row) => text(row.remarks) },
  { key: "subject", header: "Subject", value: (row) => text(row.subject) },
  {
    key: "upload",
    header: "Upload",
    value: (row) => String(row.documentCount ?? 0),
  },
  {
    key: "fromParty",
    header: "From",
    value: (row) => text(row.from ?? row.latestFrom),
  },
  {
    key: "toParty",
    header: "To",
    value: (row) => text(row.to ?? row.latestTo),
  },
  {
    key: "letterReference",
    header: "Document reference",
    value: (row) => {
      const reference = text(row.letterReference ?? row.referenceNo);
      return row.letterDate ? `${reference} · ${row.letterDate}` : reference;
    },
  },
  {
    key: "claimedAmount",
    header: "Claimed Amount",
    value: (row) => crore(row.claimedAmount ?? row.currentClaimedAmount),
  },
  {
    key: "approvedAmount",
    header: "Approved Amount",
    value: (row) => crore(row.approvedAmount),
  },
  { key: "status", header: "Status", value: (row) => text(row.status) },
  // Optional columns, selected with ?columns=... or ?raw=1.
  {
    key: "entityCode",
    header: "Entity",
    optional: true,
    value: (row) => text(row.entityCode),
  },
  {
    key: "priority",
    header: "Priority",
    optional: true,
    value: (row) => text(row.priority),
  },
  {
    key: "dueDate",
    header: "Due date",
    optional: true,
    value: (row) => text(row.dueDate),
  },
  {
    key: "letterDate",
    header: "Document date",
    optional: true,
    value: (row) => text(row.letterDate),
  },
  {
    key: "statusCategory",
    header: "Open / Closed",
    optional: true,
    value: (row) => text(row.statusCategory),
  },
  {
    key: "rawCurrentClaimedAmount",
    header: "Claimed (INR)",
    optional: true,
    value: (row) => rupees(row, "currentClaimedAmount"),
  },
  {
    key: "rawApprovedAmount",
    header: "Approved (INR)",
    optional: true,
    value: (row) => rupees(row, "approvedAmount"),
  },
  {
    key: "rawRejectedAmount",
    header: "Rejected (INR)",
    optional: true,
    value: (row) => rupees(row, "rejectedAmount"),
  },
  {
    key: "rawSettledAmount",
    header: "Settled (INR)",
    optional: true,
    value: (row) => rupees(row, "settledAmount"),
  },
  {
    key: "rawOutstandingAmount",
    header: "Outstanding (INR)",
    optional: true,
    value: (row) => outstanding(row).toString(),
  },
  {
    key: "rejectedAmountCrore",
    header: "Rejected (crore)",
    optional: true,
    value: (row) => crore(row.rejectedAmount),
  },
  {
    key: "settledAmountCrore",
    header: "Settled (crore)",
    optional: true,
    value: (row) => crore(row.settledAmount),
  },
  {
    key: "outstandingAmountCrore",
    header: "Outstanding (crore)",
    optional: true,
    value: (row) => formatRupeesAsCrore(outstanding(row)),
  },
  {
    key: "createdAt",
    header: "Created at",
    optional: true,
    value: (row) => text(row.createdAt),
  },
  { key: "id", header: "Claim id", optional: true, value: (row) => row.id },
];

/** Human-readable canonical filters for the in-file truncation notice. */
function filterSummary(filters: MatterFilterState): string {
  const query = exportParams(filters).toString();
  return query || "None";
}

function selectedColumns(params: URLSearchParams): ColumnSpec[] {
  const requested = new Set(
    [...params.getAll("columns"), ...params.getAll("cols")]
      .flatMap((value) => value.split(","))
      .map((key) => key.trim())
      .filter(Boolean),
  );
  if (params.get("raw") === "1" || params.get("raw") === "true") {
    return COLUMNS;
  }
  return COLUMNS.filter(
    (column) => !column.optional || requested.has(column.key),
  );
}

/** GET /api/export — scoped register rows in .xlsx (default) or .csv. */
export async function GET(request: NextRequest) {
  // Outside the try block: requireUser() signals unauthenticated users via a
  // framework redirect, which must not be swallowed as a 500.
  const user = await requireUser();
  if (!canAny(user, "export")) {
    return Response.json(
      { error: "You do not have permission to export the register." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const params = request.nextUrl.searchParams;
    const format = params.get("format") === "csv" ? "csv" : "xlsx";
    // One canonical parser owns old export keys (`entityId`, `from`/`to`) and
    // the new unambiguous plural/date keys. Nothing is parsed ad hoc here.
    const filters = parseExportFilters(params);

    const first = await listRegisterMatters(
      user,
      {
        ...filters,
        page: 1,
        pageSize: EXPORT_PAGE_SIZE,
      },
      "export",
    );
    const rows = [...first.rows];
    // The retained cap is defined by the requested page contract, not by a
    // reader that might return a smaller page. Fewer fetched rows than matched
    // still forces the truncation marker below.
    const pageSize = EXPORT_PAGE_SIZE;
    const totalRows = first.total;
    const plan = buildExportPlan({
      totalRows,
      pageSize,
      maxPages: EXPORT_MAX_PAGES,
    });
    for (let page = 2; page <= plan.pages; page += 1) {
      const next = await listRegisterMatters(
        user,
        {
          ...filters,
          page,
          pageSize,
        },
        "export",
      );
      rows.push(...next.rows);
    }

    // The plan caps the number of pages, but the fetched rows are the final
    // evidence: if the database returned fewer rows than it matched, the file is
    // still partial and must be marked. This is the only truncation decision the
    // response, file, audit and headers share.
    const truncated = plan.truncated || rows.length < totalRows;
    const notice: ExportNotice | undefined = truncated
      ? {
          truncated,
          exportedRows: rows.length,
          totalRows,
          rowCap: plan.rowCap,
          filters: filterSummary(filters),
        }
      : undefined;

    const columns = selectedColumns(params);
    const normalized = rows.map<Record<string, string>>((row) => {
      const record: Record<string, string> = {};
      for (const column of columns) record[column.key] = column.value(row);
      return record;
    });
    const xlsxColumns: XlsxColumn[] = columns.map(({ key, header }) => ({
      key,
      header,
    }));

    const body =
      format === "csv"
        ? new TextEncoder().encode(
            buildRegisterCsv(normalized, xlsxColumns, { notice }),
          )
        : buildRegisterXlsx(normalized, xlsxColumns, { notice });
    const contentType =
      format === "csv"
        ? "text/csv; charset=utf-8"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const fileName = `register-${new Date().toISOString().slice(0, 10)}.${format}`;

    const { db } = await import("@/lib/db");
    await db.$transaction(async (tx) => {
      await logAudit(tx, {
        userId: user.id,
        action: "register.export",
        entityType: "Matter",
        meta: {
          filters: { ...filters, format },
          rowCount: rows.length,
          format,
          truncated,
          exportedRowCount: rows.length,
          totalMatchingRows: totalRows,
          rowCap: plan.rowCap,
        },
      });
    });

    return new Response(body as BodyInit, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "X-Export-Truncated": String(truncated),
        "X-Export-Row-Count": String(rows.length),
        "X-Export-Total-Rows": String(totalRows),
        "X-Export-Row-Cap": String(plan.rowCap),
      },
    });
  } catch {
    return Response.json(
      { error: "The register could not be exported. Please try again." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
