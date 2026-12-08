"use client";

import {
  createColumnHelper,
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  tableFeatures,
  useTable,
  type ColumnDef,
  type PaginationState,
  type RowData,
  type SortingState,
} from "@tanstack/react-table";
import {
  ArrowDownUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
} from "lucide-react";
import { useState } from "react";

const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric },
});

export function createDataTableColumnHelper<TData extends RowData>() {
  return createColumnHelper<typeof dataTableFeatures, TData>();
}

type DataTableProps<TData extends RowData> = {
  ariaLabel: string;
  columns: ColumnDef<typeof dataTableFeatures, TData>[];
  data: TData[];
  emptyMessage?: string;
  pageSize?: number;
};

export function DataTable<TData extends RowData>({
  ariaLabel,
  columns,
  data,
  emptyMessage = "No records to display.",
  pageSize = 10,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize,
  });
  const table = useTable({
    columns,
    data,
    features: dataTableFeatures,
    onPaginationChange: setPagination,
    onSortingChange: setSorting,
    state: { pagination, sorting },
  });
  const totalRows = table.getRowCount();
  const firstRow =
    totalRows === 0 ? 0 : pagination.pageIndex * pagination.pageSize + 1;
  const lastRow = Math.min(firstRow + pagination.pageSize - 1, totalRows);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table
          aria-label={ariaLabel}
          className="w-full border-collapse text-left text-sm"
        >
          <thead className="bg-slate-50 text-xs font-semibold tracking-wide text-slate-600">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr className="border-b border-slate-200" key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const sorted = header.column.getIsSorted();

                  return (
                    <th
                      aria-sort={
                        sorted === "asc"
                          ? "ascending"
                          : sorted === "desc"
                            ? "descending"
                            : undefined
                      }
                      className="h-11 px-4 font-semibold whitespace-nowrap"
                      key={header.id}
                      scope="col"
                    >
                      {header.isPlaceholder ? null : header.column.getCanSort() ? (
                        <button
                          className="inline-flex items-center gap-2 rounded-sm text-left outline-none hover:text-slate-950 focus-visible:ring-2 focus-visible:ring-teal-700"
                          onClick={header.column.getToggleSortingHandler()}
                          type="button"
                        >
                          <table.FlexRender header={header} />
                          {sorted === "asc" ? (
                            <ChevronUp aria-hidden="true" size={14} />
                          ) : sorted === "desc" ? (
                            <ChevronDown aria-hidden="true" size={14} />
                          ) : (
                            <ArrowDownUp
                              aria-hidden="true"
                              className="text-slate-400"
                              size={13}
                            />
                          )}
                        </button>
                      ) : (
                        <table.FlexRender header={header} />
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-slate-100">
            {table.getRowModel().rows.length > 0 ? (
              table.getRowModel().rows.map((row) => (
                <tr
                  className="transition-colors hover:bg-slate-50/80"
                  key={row.id}
                >
                  {row.getAllCells().map((cell) => (
                    <td className="px-4 py-3.5 text-slate-700" key={cell.id}>
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td
                  className="px-4 py-12 text-center text-sm text-slate-500"
                  colSpan={table.getAllLeafColumns().length}
                >
                  {emptyMessage}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div
        aria-label="Table pagination"
        className="flex items-center justify-between gap-4 border-t border-slate-200 px-4 py-3"
        role="group"
      >
        <p aria-live="polite" className="text-xs text-slate-500">
          Showing {firstRow} to {lastRow} of {totalRows}
        </p>
        <div className="flex items-center gap-1">
          <button
            aria-label="Previous page"
            className="flex size-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300"
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
            type="button"
          >
            <ChevronLeft aria-hidden="true" size={16} />
          </button>
          <span className="min-w-16 text-center text-xs text-slate-500">
            Page {pagination.pageIndex + 1} of{" "}
            {Math.max(table.getPageCount(), 1)}
          </span>
          <button
            aria-label="Next page"
            className="flex size-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300"
            disabled={!table.getCanNextPage()}
            onClick={() => table.nextPage()}
            type="button"
          >
            <ChevronRight aria-hidden="true" size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
