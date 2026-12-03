"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Filter, X } from "lucide-react";
import {
  clearDashboardFilter,
  countActiveDashboardFilters,
  dashboardFiltersHref,
  DASHBOARD_MULTI_FIELDS,
  DASHBOARD_QUERY_KEYS,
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
};

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const inputClasses =
  "min-h-10 w-full min-w-0 rounded-lg border border-line bg-surface px-2.5 text-sm text-ink shadow-sm outline-none transition placeholder:text-stone-500 focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/15";
const labelClasses = "mb-1 block text-[11px] font-semibold text-ink/80";
const actionClasses = `inline-flex min-h-7 items-center rounded-md px-1.5 text-[11px] font-semibold text-brand transition hover:bg-brand-soft hover:text-brand-strong ${focusClasses}`;

const optionKeyForField: Record<
  DashboardMultiKey,
  keyof DashboardFilterOptions
> = {
  entity: "entity",
  project: "project",
  claimType: "claimType",
  status: "status",
  party: "party",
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
        className={`hover:border-brand/40 hover:bg-brand-soft/30 flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg border px-3 text-sm shadow-sm transition [&::-webkit-details-marker]:hidden ${
          active > 0
            ? "border-brand/40 bg-brand-soft/50 text-brand-strong"
            : "border-line bg-surface text-ink"
        } ${focusClasses}`}
      >
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        {active > 0 && (
          <span className="bg-brand shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
            {active}
          </span>
        )}
        <ChevronDown
          aria-hidden="true"
          className={`shrink-0 text-stone-400 transition ${open ? "rotate-180" : ""}`}
          size={16}
        />
      </summary>
      <div
        aria-label={`${label} options`}
        className="border-line bg-surface absolute inset-x-0 z-30 mt-1.5 min-w-0 rounded-xl border p-1.5 shadow-xl ring-1 shadow-stone-900/10 ring-black/5"
        role="group"
      >
        <div className="border-line/70 flex items-center justify-between gap-2 border-b px-1.5 pb-1.5">
          <span className="text-ink text-xs font-semibold">{label}</span>
          {active > 0 && (
            <button className={actionClasses} onClick={onClear} type="button">
              Reset
            </button>
          )}
        </div>
        {options.length === 0 ? (
          <p className="text-muted-ink px-2 py-3 text-sm">
            No options in scope.
          </p>
        ) : (
          <ul className="mt-1 max-h-56 space-y-0.5 overflow-y-auto p-0.5">
            {options.map((option) => {
              const id = `${idPrefix}-${fieldKey}-${option.id}`;
              const checked = selected.includes(option.id);
              return (
                <li key={option.id}>
                  <label
                    className={`flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm ${
                      checked
                        ? "bg-brand-soft text-brand-strong font-medium"
                        : "text-ink hover:bg-stone-50"
                    }`}
                    htmlFor={id}
                  >
                    <input
                      checked={checked}
                      className={`accent-brand size-4 shrink-0 ${focusClasses}`}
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
 * URL-backed dashboard filtering, reachable on demand from a compact trigger.
 * The closed state is a single inline button, so the dashboard never reserves a
 * filter column; opening it shows a native modal dialog drawer (right side on
 * desktop, bottom sheet on mobile). Native GET submission works without
 * JavaScript; with JavaScript, navigation is client-side so Back and Forward
 * keep working. Repeated checkbox keys become repeated URL keys, which the
 * server reads with getAll().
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
  const activeCount = countActiveDashboardFilters(filters);
  const active = activeCount > 0;
  const filterPanelId = `${idPrefix}-filter-panel`;

  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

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

  // Drive the native dialog so the browser owns focus trapping and Escape.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialogRef.current?.showModal();
    } else {
      dialogRef.current?.close();
    }
  }, [open]);

  // Lock page scrolling only while the modal drawer is open.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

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
    setOpen(false);
  }

  /** Escape: close through React rather than letting the dialog close itself. */
  function onCancel(event: React.SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault();
    setOpen(false);
  }

  /** A click on the dialog itself (the backdrop) closes; inner clicks do not. */
  function onDialogClick(event: React.MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) setOpen(false);
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <button
        aria-controls={filterPanelId}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={active ? `Filters, ${activeCount} active` : "Filters"}
        className={`inline-flex min-h-8 items-center gap-2 rounded-full border px-3 text-xs font-semibold transition ${focusClasses} ${
          active
            ? "border-brand/40 bg-brand-soft text-brand-strong hover:border-brand/60"
            : "border-line bg-surface text-ink hover:border-brand/30 hover:bg-brand-soft/40"
        }`}
        onClick={() => setOpen(true)}
        type="button"
      >
        <Filter aria-hidden="true" size={14} />
        Filters
        {activeCount > 0 && (
          <span className="bg-brand inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold text-white tabular-nums">
            {activeCount}
            <span>active</span>
          </span>
        )}
      </button>

      {active && (
        <Link
          className={actionClasses}
          href="/dashboard"
          onClick={() => setOpen(false)}
        >
          Clear all
        </Link>
      )}

      <dialog
        aria-label="Dashboard filters"
        className="border-line bg-surface backdrop:bg-ink/30 fixed inset-y-0 right-0 mt-0 mr-0 mb-0 ml-auto h-dvh w-full max-w-sm overflow-hidden border-l p-0 shadow-2xl backdrop:backdrop-blur-[2px] open:flex open:flex-col max-sm:inset-x-0 max-sm:top-auto max-sm:right-auto max-sm:bottom-0 max-sm:mt-auto max-sm:mr-0 max-sm:mb-0 max-sm:ml-0 max-sm:h-auto max-sm:max-h-[88dvh] max-sm:max-w-none max-sm:rounded-t-2xl max-sm:border-t max-sm:border-l-0"
        id={filterPanelId}
        onCancel={onCancel}
        onClick={onDialogClick}
        onClose={() => setOpen(false)}
        ref={dialogRef}
      >
        <div className="border-line flex shrink-0 items-start justify-between gap-3 border-b pt-4 pr-4 pb-3 pl-4">
          <div>
            <h2 className="text-ink flex items-center gap-2 text-sm font-semibold">
              <span className="bg-brand-soft text-brand flex size-7 items-center justify-center rounded-lg">
                <Filter aria-hidden="true" size={14} />
              </span>
              Filters
            </h2>
            <p className="text-muted-ink mt-1 text-[11px] leading-4">
              Applies to every chart on this page.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {active && (
              <Link
                className={actionClasses}
                href="/dashboard"
                onClick={() => setOpen(false)}
              >
                Clear all
              </Link>
            )}
            <button
              aria-label="Close filters"
              className={`text-muted-ink hover:text-ink inline-flex size-8 items-center justify-center rounded-lg transition hover:bg-stone-100 ${focusClasses}`}
              onClick={() => setOpen(false)}
              type="button"
            >
              <X aria-hidden="true" size={16} />
            </button>
          </div>
        </div>

        <form
          action="/dashboard"
          className="flex min-h-0 flex-1 flex-col"
          method="get"
          onSubmit={onSubmit}
        >
          <input
            name={DASHBOARD_QUERY_KEYS.view}
            type="hidden"
            value={filters.view}
          />
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
            <p aria-live="polite" className="sr-only">
              {active
                ? "Dashboard filters applied."
                : "No dashboard filters applied."}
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
                    onRemove={() =>
                      navigate(clearDashboardFilter(filters, "q"))
                    }
                  />
                )}
                {filters.number && (
                  <FilterChip
                    id="number"
                    idPrefix={idPrefix}
                    label={`Claim number: ${filters.number}`}
                    onRemove={() =>
                      navigate(clearDashboardFilter(filters, "number"))
                    }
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
                    onRemove={() =>
                      navigate(clearDashboardFilter(filters, "dateTo"))
                    }
                  />
                )}
              </ul>
            )}

            <div>
              <label className={labelClasses} htmlFor={`${idPrefix}-q`}>
                Search claims
              </label>
              <input
                autoComplete="off"
                className={inputClasses}
                defaultValue={filters.q}
                id={`${idPrefix}-q`}
                maxLength={200}
                ref={qRef}
                name={DASHBOARD_QUERY_KEYS.q}
                placeholder="Number, subject, remark or reference…"
                type="search"
              />
            </div>

            <div className="space-y-2.5">
              {DASHBOARD_MULTI_FIELDS.map(({ key }) => (
                <MultiSelect
                  fieldKey={key}
                  idPrefix={idPrefix}
                  key={key}
                  label={fieldLabelFor[key]}
                  onClear={() => navigate(clearDashboardFilter(filters, key))}
                  onToggle={(value, checked) =>
                    navigate(
                      toggleDashboardFilter(filters, key, value, checked),
                    )
                  }
                  options={options[optionKeyForField[key]]}
                  selected={filters[key]}
                />
              ))}
            </div>

            <fieldset className="border-line min-w-0 border-t pt-3">
              <legend className="text-ink/80 mb-1.5 text-[11px] font-semibold">
                Created between
              </legend>
              <div className="grid grid-cols-1 gap-2">
                <div className="min-w-0">
                  <label
                    className={labelClasses}
                    htmlFor={`${idPrefix}-date-from`}
                  >
                    From
                  </label>
                  <input
                    autoComplete="off"
                    className={inputClasses}
                    defaultValue={filters.dateFrom}
                    id={`${idPrefix}-date-from`}
                    name={DASHBOARD_QUERY_KEYS.dateFrom}
                    ref={fromRef}
                    type="date"
                  />
                </div>
                <div className="min-w-0">
                  <label
                    className={labelClasses}
                    htmlFor={`${idPrefix}-date-to`}
                  >
                    To
                  </label>
                  <input
                    autoComplete="off"
                    className={inputClasses}
                    defaultValue={filters.dateTo}
                    id={`${idPrefix}-date-to`}
                    name={DASHBOARD_QUERY_KEYS.dateTo}
                    ref={toRef}
                    type="date"
                  />
                </div>
              </div>
            </fieldset>
          </div>

          <div className="border-line bg-surface shrink-0 border-t px-4 py-3">
            <button
              className={`bg-brand hover:bg-brand-strong inline-flex min-h-10 w-full items-center justify-center rounded-lg text-sm font-semibold text-white shadow-sm transition ${focusClasses}`}
              type="submit"
            >
              Apply filters
            </button>
          </div>
        </form>
      </dialog>
    </div>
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
    <li className="max-w-full min-w-0">
      <button
        aria-label={`Remove filter: ${label}`}
        className={`border-brand/20 bg-brand-soft text-brand-strong hover:border-brand/40 hover:bg-brand/10 inline-flex min-h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium transition ${focusClasses}`}
        id={`${idPrefix}-chip-${id}`}
        onClick={onRemove}
        type="button"
      >
        <span className="max-w-full min-w-0 truncate">{label}</span>
        <X aria-hidden="true" size={12} />
      </button>
    </li>
  );
}
