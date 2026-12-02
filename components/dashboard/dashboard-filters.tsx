"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Filter, X } from "lucide-react";
import {
  clearDashboardFilter,
  dashboardFiltersHref,
  DASHBOARD_MULTI_FIELDS,
  DASHBOARD_QUERY_KEYS,
  hasActiveDashboardFilters,
  parseDashboardFilters,
  toggleDashboardFilter,
  type DashboardFilters,
  type DashboardMultiKey,
} from "@/lib/dashboard-filters";

type FilterOption = { id: string; label: string };

export type DashboardFilterOptions = {
  entity: FilterOption[];
  project: FilterOption[];
  claimType: FilterOption[];
  status: FilterOption[];
  party: FilterOption[];
  owner: FilterOption[];
  hoHandler: FilterOption[];
};

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";
const inputClasses =
  "min-h-8 w-full min-w-0 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-900 outline-none focus-visible:border-teal-700 focus-visible:ring-2 focus-visible:ring-teal-700/15";
const labelClasses = "mb-0.5 block text-[10px] font-medium text-slate-600";
const actionClasses = `inline-flex min-h-6 items-center rounded px-1 text-[10px] font-medium text-teal-800 hover:underline ${focusClasses}`;

const optionKeyForField: Record<
  DashboardMultiKey,
  keyof DashboardFilterOptions
> = {
  entity: "entity",
  project: "project",
  claimType: "claimType",
  status: "status",
  party: "party",
  owner: "owner",
  handler: "hoHandler",
};

const fieldLabelFor = Object.fromEntries(
  DASHBOARD_MULTI_FIELDS.map(({ key, label }) => [key, label]),
) as Record<DashboardMultiKey, string>;

/**
 * A line-item multi-select dropdown. The closed control shows the field name and
 * a count; the panel holds the checkbox choices. Native checkbox inputs keep the
 * form's GET fallback intact, while JavaScript selection navigates in place so
 * Back and Forward continue to work.
 */
function MultiSelect({
  idPrefix,
  fieldKey,
  label,
  options,
  selected,
  onClear,
  onToggle,
}: {
  idPrefix: string;
  fieldKey: DashboardMultiKey;
  label: string;
  options: FilterOption[];
  selected: string[];
  onClear: () => void;
  onToggle: (value: string, checked: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const active = selected.length;

  return (
    <details
      className="relative min-w-0"
      onToggle={(event) => setOpen(event.currentTarget.open)}
      open={open}
    >
      <summary
        aria-label={`${label}, ${active} selected`}
        className={`flex min-h-8 cursor-pointer list-none items-center gap-1 rounded border bg-white px-1.5 text-[11px] transition hover:bg-slate-50 [&::-webkit-details-marker]:hidden ${
          active > 0
            ? "border-teal-300 text-teal-900"
            : "border-slate-200 text-slate-700"
        } ${focusClasses}`}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {active > 0 && (
          <span className="shrink-0 rounded bg-teal-50 px-1 text-[10px] font-semibold text-teal-800 tabular-nums">
            {active}
          </span>
        )}
        <ChevronDown
          aria-hidden="true"
          className={`shrink-0 text-slate-400 transition ${open ? "rotate-180" : ""}`}
          size={12}
        />
      </summary>
      <div
        aria-label={`${label} options`}
        className="absolute inset-x-0 z-20 mt-1 min-w-0 rounded border border-slate-200 bg-white p-1 shadow-lg"
        role="group"
      >
        <div className="flex items-center justify-between gap-1 border-b border-slate-100 pb-1">
          <span className="text-[10px] font-semibold text-slate-600">
            {label}
          </span>
          {active > 0 && (
            <button className={actionClasses} onClick={onClear} type="button">
              Reset
            </button>
          )}
        </div>
        {options.length === 0 ? (
          <p className="px-1 py-2 text-[10px] text-slate-500">
            No options in scope.
          </p>
        ) : (
          <ul className="max-h-52 space-y-0.5 overflow-y-auto p-1">
            {options.map((option) => {
              const id = `${idPrefix}-${fieldKey}-${option.id}`;
              const checked = selected.includes(option.id);
              return (
                <li key={option.id}>
                  <label
                    className={`flex min-h-6 cursor-pointer items-center gap-1.5 rounded px-1 text-[10px] ${
                      checked
                        ? "bg-teal-50 font-medium text-teal-900"
                        : "text-slate-700 hover:bg-slate-50"
                    }`}
                    htmlFor={id}
                  >
                    <input
                      checked={checked}
                      className="size-3 shrink-0 accent-teal-700"
                      id={id}
                      name={DASHBOARD_QUERY_KEYS[fieldKey]}
                      onChange={(event) =>
                        onToggle(option.id, event.target.checked)
                      }
                      type="checkbox"
                      value={option.id}
                    />
                    <span className="min-w-0 truncate">{option.label}</span>
                    {checked && <span className="sr-only">selected</span>}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}

/**
 * Accessible, URL-backed dashboard filter form. Every allowed filter is a
 * directly visible line item — nothing is hidden behind a disclosure.
 * Native GET submission works without JavaScript; with JavaScript, navigation
 * is client-side so Back and Forward keep working. Repeated checkbox keys become
 * repeated URL keys, which the server reads with getAll().
 */
export function DashboardFilters({
  idPrefix,
  options,
}: {
  idPrefix: string;
  options: DashboardFilterOptions;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const filters = parseDashboardFilters(searchParams);
  const active = hasActiveDashboardFilters(filters);

  // Keep uncontrolled text inputs in sync with URL state without remounting the
  // form, so keyboard focus survives checkbox/router navigation.
  const qRef = useRef<HTMLInputElement>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const fields = [
      [qRef, filters.q],
      [fromRef, filters.dateFrom],
      [toRef, filters.dateTo],
    ] as const;
    for (const [ref, value] of fields) {
      if (ref.current && ref.current.value !== value) ref.current.value = value;
    }
  }, [filters.q, filters.dateFrom, filters.dateTo]);

  /** Keep unsaved text/date edits when a dropdown or chip triggers navigation. */
  function withLiveInputs(next: DashboardFilters): DashboardFilters {
    return {
      ...next,
      q: (qRef.current?.value ?? next.q).trim(),
      dateFrom: fromRef.current?.value ?? next.dateFrom,
      dateTo: toRef.current?.value ?? next.dateTo,
    };
  }

  function navigate(next: DashboardFilters) {
    const href = dashboardFiltersHref(withLiveInputs(next));
    router.push(href, { scroll: false });
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string") params.append(key, value);
    }
    navigate(parseDashboardFilters(params));
  }

  return (
    <form
      action="/dashboard"
      className="min-w-0 space-y-2"
      method="get"
      onSubmit={onSubmit}
    >
      <div className="flex items-center justify-between gap-1 border-b border-slate-100 pb-1.5">
        <h2 className="flex items-center gap-1 text-[11px] font-semibold text-slate-900">
          <Filter aria-hidden="true" className="text-teal-700" size={13} />
          Dashboard filters
        </h2>
        {active && (
          <Link className={actionClasses} href="/dashboard">
            Clear all
          </Link>
        )}
      </div>

      <p className="text-[10px] leading-4 text-slate-500">
        Filters apply to every chart on this page and are never carried to the
        register.
      </p>

      {active && (
        <ul
          aria-label="Active dashboard filters"
          className="flex flex-wrap gap-1"
        >
          {filters.q && (
            <FilterChip
              id="q"
              idPrefix={idPrefix}
              label={`Search: ${filters.q}`}
              onRemove={() => navigate(clearDashboardFilter(filters, "q"))}
            />
          )}
          {DASHBOARD_MULTI_FIELDS.flatMap(({ key }) =>
            filters[key].map((value) => {
              const match = options[optionKeyForField[key]].find(
                (option) => option.id === value,
              );
              return (
                <FilterChip
                  id={`${key}-${value}`}
                  idPrefix={idPrefix}
                  key={`${key}:${value}`}
                  label={`${fieldLabelFor[key]}: ${match?.label ?? value}`}
                  onRemove={() =>
                    navigate(clearDashboardFilter(filters, key, value))
                  }
                />
              );
            }),
          )}
          {filters.dateFrom && (
            <FilterChip
              id="date-from"
              idPrefix={idPrefix}
              label={`Created from: ${filters.dateFrom}`}
              onRemove={() =>
                navigate(clearDashboardFilter(filters, "dateFrom"))
              }
            />
          )}
          {filters.dateTo && (
            <FilterChip
              id="date-to"
              idPrefix={idPrefix}
              label={`Created to: ${filters.dateTo}`}
              onRemove={() => navigate(clearDashboardFilter(filters, "dateTo"))}
            />
          )}
        </ul>
      )}

      <div>
        <label className={labelClasses} htmlFor={`${idPrefix}-q`}>
          Search claims
        </label>
        <input
          className={inputClasses}
          defaultValue={filters.q}
          id={`${idPrefix}-q`}
          maxLength={200}
          ref={qRef}
          name={DASHBOARD_QUERY_KEYS.q}
          placeholder="Number, subject, remark or reference"
          type="search"
        />
      </div>

      {DASHBOARD_MULTI_FIELDS.map(({ key }) => (
        <MultiSelect
          fieldKey={key}
          idPrefix={idPrefix}
          key={key}
          label={fieldLabelFor[key]}
          onClear={() => navigate(clearDashboardFilter(filters, key))}
          onToggle={(value, checked) =>
            navigate(toggleDashboardFilter(filters, key, value, checked))
          }
          options={options[optionKeyForField[key]]}
          selected={filters[key]}
        />
      ))}

      <div className="grid grid-cols-1 gap-1.5">
        <div className="min-w-0">
          <label className={labelClasses} htmlFor={`${idPrefix}-date-from`}>
            Created from
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.dateFrom}
            id={`${idPrefix}-date-from`}
            name={DASHBOARD_QUERY_KEYS.dateFrom}
            ref={fromRef}
            type="date"
          />
        </div>
        <div className="min-w-0">
          <label className={labelClasses} htmlFor={`${idPrefix}-date-to`}>
            Created to
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.dateTo}
            id={`${idPrefix}-date-to`}
            name={DASHBOARD_QUERY_KEYS.dateTo}
            ref={toRef}
            type="date"
          />
        </div>
      </div>

      <button
        className={`inline-flex min-h-8 w-full items-center justify-center rounded border border-teal-700 bg-teal-700 text-[11px] font-semibold text-white transition hover:bg-teal-800 ${focusClasses}`}
        type="submit"
      >
        Apply filters
      </button>
    </form>
  );
}

function FilterChip({
  id,
  idPrefix,
  label,
  onRemove,
}: {
  id: string;
  idPrefix: string;
  label: string;
  onRemove: () => void;
}) {
  return (
    <li>
      <button
        aria-label={`Remove filter: ${label}`}
        className={`inline-flex min-h-6 items-center gap-1 rounded border border-teal-200 bg-teal-50 px-1.5 text-[10px] font-medium text-teal-800 hover:bg-teal-100 ${focusClasses}`}
        id={`${idPrefix}-chip-${id}`}
        onClick={onRemove}
        type="button"
      >
        <span className="max-w-36 truncate">{label}</span>
        <X aria-hidden="true" size={11} />
      </button>
    </li>
  );
}
