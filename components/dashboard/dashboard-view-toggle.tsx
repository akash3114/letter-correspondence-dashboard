import Link from "next/link";
import {
  dashboardFiltersHref,
  type DashboardFilters,
  type DashboardView,
} from "@/lib/dashboard-filters";

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

const VIEWS: { key: DashboardView; label: string }[] = [
  { key: "analytics", label: "Analytics" },
  { key: "summary", label: "Project summary" },
];

/**
 * Compact page-view switch. It preserves the active dashboard filters because
 * `view` is carried in the same URL state as the rest of the dashboard.
 */
export function DashboardViewToggle({
  filters,
}: {
  filters: DashboardFilters;
}) {
  return (
    <nav
      aria-label="Dashboard view"
      className="border-line bg-canvas inline-flex shrink-0 items-center gap-0.5 rounded-full border p-0.5"
    >
      {VIEWS.map(({ key, label }) => {
        const active = filters.view === key;
        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-7 items-center rounded-full px-2.5 text-[11px] font-semibold whitespace-nowrap transition ${focusClasses} ${
              active
                ? "bg-brand text-white shadow-sm"
                : "text-muted-ink hover:bg-surface hover:text-ink"
            }`}
            href={dashboardFiltersHref({ ...filters, view: key })}
            key={key}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
