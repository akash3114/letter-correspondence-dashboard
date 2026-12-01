import type { NextRequest } from "next/server";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { canAny } from "@/lib/authz";
import { buildRegisterCsv } from "@/lib/export/csv";
import { buildRegisterXlsx, type XlsxColumn } from "@/lib/export/xlsx";
import type { RegisterQuery, RegisterRow } from "@/lib/matters";
import { listRegisterMatters } from "@/lib/matters";
import { formatRupeesAsCrore } from "@/lib/money";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_EXPORT_PAGES = 500;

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
    value: (row) =>
      (
        BigInt(row.approvedAmount || "0") - BigInt(row.settledAmount || "0")
      ).toString(),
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
    value: (row) =>
      formatRupeesAsCrore(
        BigInt(row.approvedAmount || "0") - BigInt(row.settledAmount || "0"),
      ),
  },
  {
    key: "createdAt",
    header: "Created at",
    optional: true,
    value: (row) => text(row.createdAt),
  },
  { key: "id", header: "Claim id", optional: true, value: (row) => row.id },
];

function uuid(value: string | null): string | undefined {
  return value && UUID_PATTERN.test(value) ? value : undefined;
}

function date(value: string | null): string | undefined {
  return value && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(value))
    ? value
    : undefined;
}

function selectedColumns(params: URLSearchParams): ColumnSpec[] {
  const requested = new Set(
    (params.get("columns") ?? params.get("cols") ?? "")
      .split(",")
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
    const query: RegisterQuery = {
      ...(params.get("q")?.trim()
        ? { q: params.get("q")!.trim().slice(0, 200) }
        : {}),
      ...(uuid(params.get("entityId"))
        ? { entityId: uuid(params.get("entityId"))! }
        : {}),
      ...(uuid(params.get("projectId"))
        ? { projectId: uuid(params.get("projectId"))! }
        : {}),
      ...(uuid(params.get("claimTypeId"))
        ? { claimTypeId: uuid(params.get("claimTypeId"))! }
        : {}),
      ...(uuid(params.get("statusId"))
        ? { statusId: uuid(params.get("statusId"))! }
        : {}),
      ...(date(params.get("from")) ? { from: date(params.get("from"))! } : {}),
      ...(date(params.get("to")) ? { to: date(params.get("to"))! } : {}),
      ...(params.get("sort") ? { sort: params.get("sort")!.slice(0, 64) } : {}),
      ...(params.get("dir") === "asc" || params.get("dir") === "desc"
        ? { dir: params.get("dir") as "asc" | "desc" }
        : {}),
      ...(params.get("columns") || params.get("cols")
        ? {
            columns: (params.get("columns") ?? params.get("cols") ?? "")
              .split(",")
              .map((key) => key.trim())
              .filter(Boolean),
          }
        : {}),
    };
    // Forward optional drill-down flags used by dashboard tiles; harmless when
    // the register does not implement them yet.
    const extendedQuery = {
      ...query,
      ...(params.has("openOnly")
        ? { openOnly: params.get("openOnly") !== "0" }
        : {}),
      ...(params.get("statusCategory")
        ? { statusCategory: params.get("statusCategory")!.slice(0, 16) }
        : {}),
    };

    const first = await listRegisterMatters(
      user,
      {
        ...extendedQuery,
        page: 1,
        pageSize: 10000,
      },
      "export",
    );
    const rows = [...first.rows];
    const pageSize = first.pageSize > 0 ? first.pageSize : 200;
    const totalPages =
      first.totalPages ?? Math.ceil(first.total / Math.max(1, pageSize));
    for (
      let page = 2;
      page <= totalPages && page <= MAX_EXPORT_PAGES;
      page += 1
    ) {
      const next = await listRegisterMatters(
        user,
        {
          ...extendedQuery,
          page,
          pageSize,
        },
        "export",
      );
      rows.push(...next.rows);
    }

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
        ? new TextEncoder().encode(buildRegisterCsv(normalized, xlsxColumns))
        : buildRegisterXlsx(normalized, xlsxColumns);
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
          filters: { ...query, format },
          rowCount: rows.length,
          format,
        },
      });
    });

    return new Response(body as BodyInit, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json(
      { error: "The register could not be exported. Please try again." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
