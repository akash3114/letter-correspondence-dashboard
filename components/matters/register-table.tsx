import Link from "next/link";
import {
  REGISTER_COLUMNS,
  registerHref,
  registerPagination,
  type RegisterColumnKey,
  type RegisterFilters,
  type RegisterResult,
  type RegisterRow,
  type RegisterSortKey,
} from "@/lib/matters";
import { StatusBadge } from "@/components/matters/status-badge";
import { ClickableRegisterRow } from "@/components/matters/register-row";
import { balanceClaimed } from "@/lib/financials";
import { formatDate } from "@/lib/format";
import { formatRupeesAsCrore } from "@/lib/money";

const SORT_BY_COLUMN: Partial<Record<RegisterColumnKey, RegisterSortKey>> = {
  number: "number",
  project: "project",
  type: "type",
  subject: "subject",
  letter: "letterDate",
  claimed: "claimed",
  approved: "approved",
  status: "status",
};

export function RegisterTable({
  basePath,
  result,
}: {
  basePath: string;
  result: RegisterResult;
}) {
  const { filters, rows, total, totalPages } = result;
  const { page, pageSize } = registerPagination(filters);
  const visible = (key: RegisterColumnKey) => filters.columns.includes(key);
  const firstRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRow = Math.min(firstRow + pageSize - 1, total);

  return (
    <section className="space-y-3">
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table
          aria-label="Claims register"
          className="w-full min-w-[44rem] text-left text-xs"
        >
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
            <tr>
              {REGISTER_COLUMNS.filter((column) => visible(column.key)).map(
                (column) => (
                  <RegisterHeader
                    basePath={basePath}
                    columnKey={column.key}
                    filters={filters}
                    key={column.key}
                    label={column.label}
                  />
                ),
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <ClickableRegisterRow key={row.id} matterId={row.id}>
                {REGISTER_COLUMNS.filter((column) => visible(column.key)).map(
                  (column) => (
                    <td className={cellClasses(column.key)} key={column.key}>
                      {renderCell(row, column.key)}
                    </td>
                  ),
                )}
              </ClickableRegisterRow>
            ))}
          </tbody>
        </table>
      </div>

      {rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-8 text-center text-sm text-slate-500">
          No claims match these filters.
        </p>
      )}
      {filters.columns.length === 0 && (
        <p className="text-sm text-rose-700" role="alert">
          Choose at least one column to display.
        </p>
      )}

      <div
        aria-label="Register pagination"
        className="flex flex-wrap items-center justify-between gap-3"
        role="group"
      >
        <p className="text-xs text-slate-500" aria-live="polite">
          Showing {firstRow} to {lastRow} of {total}
        </p>
        <div className="flex items-center gap-2">
          {page > 1 ? (
            <Link
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              href={registerHref(basePath, filters, { page: page - 1 })}
            >
              Previous
            </Link>
          ) : (
            <span className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-300">
              Previous
            </span>
          )}
          <span className="text-xs text-slate-500">
            Page {page} of {totalPages}
          </span>
          {page < totalPages ? (
            <Link
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              href={registerHref(basePath, filters, { page: page + 1 })}
            >
              Next
            </Link>
          ) : (
            <span className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-300">
              Next
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

function RegisterHeader({
  basePath,
  columnKey,
  filters,
  label,
}: {
  basePath: string;
  columnKey: RegisterColumnKey;
  filters: RegisterFilters;
  label: string;
}) {
  const sortKey = SORT_BY_COLUMN[columnKey];

  if (!sortKey) {
    return (
      <th className="px-4 py-3 font-semibold whitespace-nowrap" scope="col">
        {label}
      </th>
    );
  }

  const active = filters.sort === sortKey;
  const nextDir = active && filters.dir === "asc" ? "desc" : "asc";
  const href = registerHref(basePath, filters, {
    sort: sortKey,
    dir: nextDir,
    page: 1,
  });

  return (
    <th
      aria-sort={
        active
          ? filters.dir === "asc"
            ? "ascending"
            : "descending"
          : undefined
      }
      className="px-4 py-3 font-semibold whitespace-nowrap"
      scope="col"
    >
      <Link className="hover:text-slate-950" href={href}>
        {label}
        {active ? (filters.dir === "asc" ? " ↑" : " ↓") : ""}
      </Link>
    </th>
  );
}

function cellClasses(key: RegisterColumnKey): string {
  const numeric =
    key === "claimed" ||
    key === "approved" ||
    key === "settled" ||
    key === "balance" ||
    key === "statedAmount";
  const compact = key === "number" || key === "project";
  return `px-3 py-2.5 text-slate-700 ${compact ? "whitespace-nowrap" : ""} ${numeric ? "text-right whitespace-nowrap tabular-nums" : ""}`;
}

function renderCell(row: RegisterRow, key: RegisterColumnKey): React.ReactNode {
  switch (key) {
    case "number":
      return (
        <Link
          className="font-medium text-teal-800 hover:underline"
          href={`/claims/${row.id}`}
        >
          {row.number}
        </Link>
      );
    case "project":
      return row.project;
    case "type":
      return row.type;
    case "statedAmount":
      return row.statedAmount === null
        ? "—"
        : formatRupeesAsCrore(BigInt(row.statedAmount));
    case "remarks":
      return <span className="line-clamp-2">{row.remarks ?? "—"}</span>;
    case "subject":
      return <span className="line-clamp-2">{row.subject}</span>;
    case "upload":
      return (
        <Link
          className="text-teal-800 hover:underline"
          href={`/claims/${row.id}?tab=documents`}
        >
          {row.documentCount} attachment{row.documentCount === 1 ? "" : "s"}
        </Link>
      );
    case "from":
      return row.from ?? "—";
    case "to":
      return row.to ?? "—";
    case "letter":
      return row.letterReference ? (
        <>
          <span className="font-mono text-slate-800">
            {row.letterReference}
          </span>
          {row.letterDate && (
            <span className="block text-xs text-slate-500">
              {formatDate(new Date(`${row.letterDate}T00:00:00.000Z`))}
            </span>
          )}
        </>
      ) : (
        "—"
      );
    case "claimed":
      return formatRupeesAsCrore(BigInt(row.claimedAmount));
    case "approved":
      return formatRupeesAsCrore(BigInt(row.approvedAmount));
    case "settled":
      return formatRupeesAsCrore(BigInt(row.settledAmount));
    case "balance":
      return formatRupeesAsCrore(
        balanceClaimed(
          BigInt(row.currentClaimedAmount),
          BigInt(row.settledAmount),
        ),
      );
    case "status":
      return <StatusBadge category={row.statusCategory} name={row.status} />;
  }
}
