"use client";

import { useRef, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type {
  RegisterColumnKey,
  RegisterFilterOptions,
  RegisterFilters,
} from "@/lib/matters";
import {
  changeRegisterControl,
  registerControlValues,
  registerFilterHref,
} from "@/lib/register-filter-state";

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
  { key: "settled", label: "Received Amount" },
  { key: "balance", label: "Balance Claim" },
  { key: "status", label: "Status" },
] as const;

const inputClasses =
  "min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus-visible:border-teal-700 focus-visible:ring-2 focus-visible:ring-teal-700/15";
const labelClasses = "block text-xs font-medium text-slate-600";

function FilterSelect({
  id,
  label,
  name,
  options,
  value,
  onChange,
}: {
  id: string;
  label: string;
  name: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onChange?: (value: string) => void;
}) {
  // Keep a legacy, partial or out-of-scope URL value selectable: hiding it
  // would show "All" while the server is still filtering on the hidden value.
  const allOptions =
    value && !options.some((option) => option.value === value)
      ? [{ value, label: `${value} (current filter)` }, ...options]
      : options;

  return (
    <div>
      <label className={labelClasses} htmlFor={id}>
        {label}
      </label>
      <select
        className={inputClasses}
        defaultValue={value}
        id={id}
        name={name}
        onChange={
          onChange ? (event) => onChange(event.target.value) : undefined
        }
      >
        <option value="">All</option>
        {allOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * URL-backed filter form and column chooser. The server owns the query and the
 * scope check; this component only edits the shared URL state. Dropdown choices
 * are a convenience: they narrow the form, never authorize the server query.
 */
export function RegisterControls({
  basePath,
  filters,
  options,
}: {
  basePath: string;
  filters: RegisterFilters;
  options?: RegisterFilterOptions;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const choices = options ?? {
    projects: [],
    claimTypes: [],
    statuses: [],
    fromParties: [],
    toParties: [],
  };
  const formRef = useRef<HTMLFormElement>(null);
  const controls = registerControlValues(filters);
  // Filters without a visible control (or values beyond the first in a
  // single-select) are carried as hidden inputs so applying the form cannot
  // silently drop an active URL filter.
  const hiddenFilters: [string, string][] = [
    ...filters.entityIds.map(
      (value) => ["entityIds", value] as [string, string],
    ),
    ...filters.projectIds
      .slice(1)
      .map((value) => ["project", value] as [string, string]),
    ...filters.claimTypeIds
      .slice(1)
      .map((value) => ["type", value] as [string, string]),
    ...filters.statusIds
      .slice(1)
      .map((value) => ["status", value] as [string, string]),
    ...filters.letterFrom
      .slice(1)
      .map((value) => ["from", value] as [string, string]),
    ...filters.letterTo
      .slice(1)
      .map((value) => ["to", value] as [string, string]),
    ...filters.raisedBy.map((value) => ["raisedBy", value] as [string, string]),
    ...filters.raisedAgainst.map(
      (value) => ["raisedAgainst", value] as [string, string],
    ),
    ...(filters.financialYear
      ? [["financialYear", filters.financialYear] as [string, string]]
      : []),
    ...(filters.statusCategory
      ? [["statusCategory", filters.statusCategory] as [string, string]]
      : []),
    ...(!filters.statusCategory && filters.openOnly
      ? [["openOnly", "1"] as [string, string]]
      : []),
    ...(filters.approvedOnly
      ? [["approvedOnly", "1"] as [string, string]]
      : []),
    ...(filters.settledOnly ? [["settledOnly", "1"] as [string, string]] : []),
    ...filters.owner.map((value) => ["owner", value] as [string, string]),
    ...filters.hoHandler.map(
      (value) => ["hoHandler", value] as [string, string],
    ),
    ...(filters.dateFrom
      ? [["dateFrom", filters.dateFrom] as [string, string]]
      : []),
    ...(filters.dateTo ? [["dateTo", filters.dateTo] as [string, string]] : []),
    ...(filters.dateField !== "createdAt"
      ? [["dateField", filters.dateField] as [string, string]]
      : []),
  ];

  function setDependentSelect(name: string, value: string) {
    const control = formRef.current?.elements.namedItem(name);
    if (control instanceof HTMLSelectElement) control.value = value;
  }

  // The server renders party options for the applied project. Clear both party
  // selects as soon as the project changes so a stale value cannot be submitted
  // with the new project when the form is applied.
  function changeProject(value: string) {
    const next = changeRegisterControl(
      registerControlValues(filters),
      "project",
      value,
    );
    setDependentSelect("from", next.from);
    setDependentSelect("to", next.to);
  }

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

  // Apply filters in place: serialize the live form (not the URL from the last
  // render) and let the router fetch the new server view without a full reload.
  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const href = registerFilterHref(
      basePath,
      new FormData(event.currentTarget),
      filters.columns,
    );
    router.replace(href, { scroll: false });
  }

  return (
    <form
      action={basePath}
      className="space-y-3"
      method="get"
      onSubmit={applyFilters}
      ref={formRef}
    >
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
        <FilterSelect
          id="register-project"
          label="Project"
          name="project"
          onChange={changeProject}
          options={choices.projects}
          value={controls.project}
        />
        <FilterSelect
          id="register-type"
          label="Claim type"
          name="type"
          options={choices.claimTypes}
          value={controls.type}
        />
        <FilterSelect
          id="register-status"
          label="Status"
          name="status"
          options={choices.statuses}
          value={controls.status}
        />
        <FilterSelect
          id="register-from-party"
          label="From party"
          name="from"
          options={choices.fromParties}
          value={controls.from}
        />
        <FilterSelect
          id="register-to-party"
          label="To party"
          name="to"
          options={choices.toParties}
          value={controls.to}
        />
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
        <input name="cols" type="hidden" value={filters.columns.join(",")} />
        {hiddenFilters.map(([name, value], index) => (
          <input
            key={`${name}-${index}`}
            name={name}
            type="hidden"
            value={value}
          />
        ))}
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
