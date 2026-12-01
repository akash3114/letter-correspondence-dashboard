"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { Filter, X } from "lucide-react";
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
 * Accessible, URL-backed dashboard filter form. Native GET submission works
 * without JavaScript; with JavaScript, navigation is client-side so Back and
 * Forward keep working. Repeated checkbox keys become repeated URL keys, which
 * the server reads with getAll().
 */
export function DashboardFilters({
  idPrefix,
  options,
  compact = false,
}: {
  idPrefix: string;
  options: DashboardFilterOptions;
  compact?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const filters = parseDashboardFilters(searchParams);
  const active = hasActiveDashboardFilters(filters);

  // Keep uncontrolled text inputs in sync with URL state without remounting
  // the form, so keyboard focus survives checkbox/router navigation.
  const qRef = useRef<HTMLInputElement>(null);
  const numberRef = useRef<HTMLInputElement>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const fields = [
      [qRef, filters.q],
      [numberRef, filters.number],
      [fromRef, filters.dateFrom],
      [toRef, filters.dateTo],
    ] as const;
    for (const [ref, value] of fields) {
      if (ref.current && ref.current.value !== value) ref.current.value = value;
    }
  }, [filters.q, filters.number, filters.dateFrom, filters.dateTo]);

  function navigate(next: DashboardFilters) {
    const href = dashboardFiltersHref(next);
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

      {!compact && (
        <p className="text-[10px] leading-4 text-slate-500">
          Filters apply to every chart on this page. They are not carried to the
          register.
        </p>
      )}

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
          {filters.number && (
            <FilterChip
              id="number"
              idPrefix={idPrefix}
              label={`Claim number: ${filters.number}`}
              onRemove={() => navigate(clearDashboardFilter(filters, "number"))}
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

      <div>
        <label className={labelClasses} htmlFor={`${idPrefix}-number`}>
          Claim number
        </label>
        <input
          className={inputClasses}
          defaultValue={filters.number}
          id={`${idPrefix}-number`}
          maxLength={200}
          ref={numberRef}
          name={DASHBOARD_QUERY_KEYS.number}
          placeholder="e.g. NH48/2026"
          type="text"
        />
      </div>

      {DASHBOARD_MULTI_FIELDS.map(({ key }) => {
        const choices = options[optionKeyForField[key]];
        return (
          <fieldset className="min-w-0" key={key}>
            <legend className={labelClasses}>{fieldLabelFor[key]}</legend>
            {filters[key].length > 0 && (
              <div className="flex justify-end">
                <button
                  className={actionClasses}
                  onClick={() => navigate(clearDashboardFilter(filters, key))}
                  type="button"
                >
                  Reset
                </button>
              </div>
            )}
            {choices.length === 0 ? (
              <p className="text-[10px] text-slate-500">No options in scope.</p>
            ) : (
              <ul className="max-h-24 space-y-0.5 overflow-y-auto rounded border border-slate-100 p-1">
                {choices.map((option) => {
                  const id = `${idPrefix}-${key}-${option.id}`;
                  const checked = filters[key].includes(option.id);
                  return (
                    <li key={option.id}>
                      <label
                        className={`flex min-h-6 cursor-pointer items-center gap-1.5 rounded px-1 text-[10px] text-slate-700 hover:bg-slate-50 ${checked ? "bg-teal-50 font-medium text-teal-900" : ""}`}
                        htmlFor={id}
                      >
                        <input
                          checked={checked}
                          className="size-3 shrink-0 accent-teal-700"
                          id={id}
                          name={DASHBOARD_QUERY_KEYS[key]}
                          onChange={(event) =>
                            navigate(
                              toggleDashboardFilter(
                                filters,
                                key,
                                option.id,
                                event.target.checked,
                              ),
                            )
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
          </fieldset>
        );
      })}

      <div className="grid grid-cols-2 gap-1.5">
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
