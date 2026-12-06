import {
  correspondenceHref,
  DEFAULT_CORRESPONDENCE_FILTERS,
  type CorrespondenceFilters as CorrespondenceFiltersState,
  type CorrespondenceOption,
} from "@/lib/correspondence-filters";

const inputClasses =
  "min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus-visible:border-teal-700 focus-visible:ring-2 focus-visible:ring-teal-700/15";
const labelClasses = "mb-1 block text-xs font-medium text-slate-600";

function PartySelect({
  id,
  label,
  name,
  options,
  value,
}: {
  id: string;
  label: string;
  name: string;
  options: readonly CorrespondenceOption[];
  value: string;
}) {
  // A URL may carry an older or out-of-scope party id. Keep it visible instead
  // of showing "All parties" while the server is still filtering on it.
  const choices =
    value && !options.some((option) => option.value === value)
      ? [{ value, label: `${value} (current filter)` }, ...options]
      : options;

  return (
    <div>
      <label className={labelClasses} htmlFor={id}>
        {label}
      </label>
      <select className={inputClasses} defaultValue={value} id={id} name={name}>
        <option value="">All parties</option>
        {choices.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Native GET filter form for the Documents tab. All filtering happens on the
 * server from `cf_*` query keys; the hidden tab input keeps the user on the
 * Documents tab after applying or resetting the controls.
 */
export function CorrespondenceFilters({
  basePath,
  filters,
  fromParties,
  toParties,
}: {
  basePath: string;
  filters: CorrespondenceFiltersState;
  fromParties: readonly CorrespondenceOption[];
  toParties: readonly CorrespondenceOption[];
}) {
  return (
    <form
      action={basePath}
      aria-label="Filter documents"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      method="get"
      role="search"
    >
      <input name="tab" type="hidden" value="correspondence" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label className={labelClasses} htmlFor="correspondence-q">
            Search
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.q}
            id="correspondence-q"
            maxLength={200}
            name="cf_q"
            placeholder="Reference, subject, summary or remarks"
            type="search"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="correspondence-direction">
            Direction
          </label>
          <select
            className={inputClasses}
            defaultValue={filters.direction}
            id="correspondence-direction"
            name="cf_direction"
          >
            <option value="">All directions</option>
            <option value="INCOMING">Incoming</option>
            <option value="OUTGOING">Outgoing</option>
          </select>
        </div>
        <div>
          <label className={labelClasses} htmlFor="correspondence-sort">
            Sort by
          </label>
          <select
            className={inputClasses}
            defaultValue={filters.sort}
            id="correspondence-sort"
            name="cf_sort"
          >
            <option value="letterDate">Letter date</option>
            <option value="referenceNo">Reference</option>
            <option value="statedAmount">Stated amount</option>
          </select>
        </div>
        <PartySelect
          id="correspondence-from-party"
          label="From party"
          name="cf_fromPartyId"
          options={fromParties}
          value={filters.fromPartyId}
        />
        <PartySelect
          id="correspondence-to-party"
          label="To party"
          name="cf_toPartyId"
          options={toParties}
          value={filters.toPartyId}
        />
        <div>
          <label className={labelClasses} htmlFor="correspondence-date-from">
            Letter date from
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.dateFrom}
            id="correspondence-date-from"
            name="cf_dateFrom"
            type="date"
          />
        </div>
        <div>
          <label className={labelClasses} htmlFor="correspondence-date-to">
            Letter date to
          </label>
          <input
            className={inputClasses}
            defaultValue={filters.dateTo}
            id="correspondence-date-to"
            name="cf_dateTo"
            type="date"
          />
        </div>
        <div>
          <label
            className={labelClasses}
            htmlFor="correspondence-direction-order"
          >
            Order
          </label>
          <select
            className={inputClasses}
            defaultValue={filters.dir}
            id="correspondence-direction-order"
            name="cf_dir"
          >
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
        </div>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
          <button
            className="inline-flex h-9 items-center rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
            type="submit"
          >
            Apply filters
          </button>
          <a
            className="px-2 text-sm text-slate-600 hover:underline"
            href={correspondenceHref(basePath, DEFAULT_CORRESPONDENCE_FILTERS)}
          >
            Reset
          </a>
        </div>
      </div>
    </form>
  );
}
