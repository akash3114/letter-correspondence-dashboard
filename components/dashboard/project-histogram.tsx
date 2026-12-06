"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown } from "lucide-react";

export type RankedProject = {
  id: string;
  code: string;
  label: string;
  approved: number;
  closed: number;
  href: string;
  approvedHref: string;
  closedHref: string;
};

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/** Project names stay on the left; both horizontal bars share the rest. */
const rowGrid =
  "grid grid-cols-[minmax(4.75rem,8.5rem)_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[minmax(7rem,12rem)_minmax(0,1fr)]";

function percent(value: number, max: number): string {
  return `${Math.max(value > 0 ? 2 : 0, (value / max) * 100)}%`;
}

/**
 * Horizontal ranked bars for project claims. Approved and closed get their own
 * bar because one claim can be both approved and closed. Every bar scales to
 * the busiest project, project names stay left and counts stay right, so the
 * chart reads as a ranked list without a horizontal scroller. The full project
 * set stays in the panel's screen-reader table; this component only decides
 * which projects are visible.
 */
export function ProjectHistogram({
  initialCount = 7,
  items,
}: {
  initialCount?: number;
  items: RankedProject[];
}) {
  const [expanded, setExpanded] = useState(false);

  if (items.length === 0) {
    return (
      <p className="text-muted-ink px-4 py-6 text-center text-xs">
        No approved or closed claims for these filters.
      </p>
    );
  }

  const max = Math.max(
    1,
    ...items.flatMap((item) => [item.approved, item.closed]),
  );
  const truncated = items.length > initialCount;
  const visible = expanded ? items : items.slice(0, initialCount);

  return (
    <div className="min-w-0 px-3 py-2.5 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-2">
        <span className="text-muted-ink text-[10px] font-medium">
          Projects by claims
        </span>
        <span className="text-muted-ink flex items-center gap-3 text-[10px]">
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="bg-brand size-2 rounded-[2px]"
            />
            Approved
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="size-2 rounded-[2px] bg-amber-500"
            />
            Closed
          </span>
        </span>
      </div>

      <ol
        aria-label="Project-wise approved and closed claims, ranked horizontal bars"
        className="space-y-1.5"
      >
        {visible.map((item, index) => {
          const name = item.label.startsWith(`${item.code} — `)
            ? item.label.slice(item.code.length + 3)
            : item.label;
          return (
            <li className="min-w-0" key={item.id}>
              <div
                className={`${rowGrid} hover:bg-brand-soft/60 rounded-md px-1 py-1 transition`}
              >
                <Link
                  aria-label={`Rank ${index + 1}: ${item.label}. Filter the register by project.`}
                  className={`${focusClasses} min-w-0 rounded-sm`}
                  href={item.href}
                >
                  <span
                    className="text-ink block truncate text-[11px] leading-4 font-semibold"
                    title={item.label}
                  >
                    {item.code}
                  </span>
                  <span
                    className="text-muted-ink block truncate text-[10px] leading-3"
                    title={item.label}
                  >
                    {name}
                  </span>
                </Link>
                <span className="min-w-0 space-y-1">
                  <Link
                    aria-label={`${item.label}: ${item.approved} approved. Filter the register by approved claims.`}
                    className={`${focusClasses} flex items-center gap-1.5 rounded-sm`}
                    href={item.approvedHref}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-100"
                    >
                      <span
                        className="bg-brand block h-full rounded-full"
                        style={{ width: percent(item.approved, max) }}
                      />
                    </span>
                    <span className="text-brand-strong w-8 shrink-0 text-right text-[10px] font-semibold tabular-nums">
                      {item.approved.toLocaleString("en-IN")}
                    </span>
                  </Link>
                  <Link
                    aria-label={`${item.label}: ${item.closed} closed. Filter the register by closed claims.`}
                    className={`${focusClasses} flex items-center gap-1.5 rounded-sm`}
                    href={item.closedHref}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-100"
                    >
                      <span
                        className="block h-full rounded-full bg-amber-500"
                        style={{ width: percent(item.closed, max) }}
                      />
                    </span>
                    <span className="w-8 shrink-0 text-right text-[10px] font-semibold text-amber-700 tabular-nums">
                      {item.closed.toLocaleString("en-IN")}
                    </span>
                  </Link>
                </span>
              </div>
            </li>
          );
        })}
      </ol>

      {truncated && (
        <button
          aria-expanded={expanded}
          className={`text-brand hover:bg-brand-soft mt-2 inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-[11px] font-semibold transition ${focusClasses}`}
          onClick={() => setExpanded((value) => !value)}
          type="button"
        >
          {expanded
            ? `Show first ${initialCount}`
            : `Show all ${items.length} projects`}
          <ChevronDown
            aria-hidden="true"
            className={`transition-transform ${expanded ? "rotate-180" : ""}`}
            size={13}
          />
        </button>
      )}
    </div>
  );
}
