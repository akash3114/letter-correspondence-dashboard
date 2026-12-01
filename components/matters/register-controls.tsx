"use client";

import { useRouter, useSearchParams } from "next/navigation";
import type { RegisterColumnKey, RegisterFilters } from "@/lib/matters";

const COLUMNS: readonly { key: RegisterColumnKey; label: string }[] = [
  { key: "number", label: "Number" },
  { key: "project", label: "Project" },
  { key: "type", label: "Type" },
  { key: "statedAmount", label: "Amount from description" },
  { key: "remarks", label: "Remarks" },
  { key: "subject", label: "Subject" },
  { key: "upload", label: "Upload" },
  { key: "from", label: "From" },
  { key: "to", label: "To" },
  { key: "letter", label: "Document reference" },
  { key: "claimed", label: "Claimed Amount" },
  { key: "approved", label: "Approved Amount" },
  { key: "status", label: "Status" },
] as const;

const inputClasses =
  "min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus-visible:border-teal-700 focus-visible:ring-2 focus-visible:ring-teal-700/15";
const labelClasses = "block text-xs font-medium text-slate-600";

/**
 * URL-backed filter form and column chooser. The server owns the query and the
 * scope check; this component only edits the shared URL state.
 */
export function RegisterControls({
  basePath,
  filters,
}: {
  basePath: string;
  filters: RegisterFilters;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  function toggleColumn(key: RegisterColumnKey, checked: boolean) {
    const selected = new Set(filters.columns);
    if (checked) selected.add(key);
    else selected.delete(key);
    const params = new URLSearchParams(searchParams.toString());
    params.set("cols", [...selected].join(","));
    params.delete("page");
    const query = params.toString();
    router.push(query ? `${basePath}?${query}` : basePath, { scroll: false });
  }

  function showAllColumns() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("cols");
    params.delete("columns");
    params.delete("page");
    const query = params.toString();
    router.push(query ? `${basePath}?${query}` : basePath, { scroll: false });
  }

  return (
    <form action={basePath} className="space-y-3" method="get">
      <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3 lg:grid-cols-6">
        <div>
          <label className={labelClasses} htmlFor="register-q">
            Search
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.q}
            id="register-q"
            maxLength={200}
            name="q"
            placeholder="Number, subject or reference"
            type="search"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="register-number">
            Number
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.number}
            id="register-number"
            maxLength={200}
            name="number"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="register-project">
            Project
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.project}
            id="register-project"
            maxLength={200}
            name="project"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="register-type">
            Claim type
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.type}
            id="register-type"
            maxLength={200}
            name="type"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="register-status">
            Status
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.status}
            id="register-status"
            maxLength={200}
            name="status"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="register-from-party">
            From party
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.from}
            id="register-from-party"
            maxLength={200}
            name="from"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="register-to-party">
            To party
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.to}
            id="register-to-party"
            maxLength={200}
            name="to"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="register-date-from">
            Document from
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.dateFrom}
            id="register-date-from"
            name="dateFrom"
            type="date"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="register-date-to">
            Document to
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.dateTo}
            id="register-date-to"
            name="dateTo"
            type="date"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="register-page-size">
            Rows per page
          </label>
          <select
            className={inputClasses}
            defaultValue={String(filters.pageSize)}
            id="register-page-size"
            name="pageSize"
          >
            {[10, 25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </div>
        <input name="sort" type="hidden" value={filters.sort} />
        <input name="dir" type="hidden" value={filters.dir} />
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
          <button
            className="inline-flex h-9 items-center rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
            type="submit"
          >
            Apply filters
          </button>
          <a
            className="px-2 text-sm text-slate-600 hover:underline"
            href={basePath}
          >
            Reset
          </a>
        </div>
      </div>

      <details className="inline-block">
        <summary className="inline-flex h-9 cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
          Columns ({filters.columns.length})
        </summary>
        <fieldset className="mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
          <legend className="sr-only">Visible register columns</legend>
          <ul className="max-h-80 space-y-1 overflow-y-auto">
            {COLUMNS.map((column) => (
              <li key={column.key}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm text-slate-700 hover:bg-slate-50">
                  <input
                    checked={filters.columns.includes(column.key)}
                    className="size-4 accent-teal-700"
                    onChange={(event) =>
                      toggleColumn(column.key, event.target.checked)
                    }
                    type="checkbox"
                  />
                  {column.label}
                </label>
              </li>
            ))}
          </ul>
          <button
            className="mt-2 text-xs font-medium text-teal-800 hover:underline"
            onClick={showAllColumns}
            type="button"
          >
            Show all columns
          </button>
        </fieldset>
      </details>
    </form>
  );
}
