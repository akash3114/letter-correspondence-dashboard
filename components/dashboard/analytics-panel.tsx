import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const headingClasses = "min-w-0 text-xs font-semibold text-slate-900";

/**
 * One analytics card: heading, optional description, optional action link, the
 * chart and its accessible data table.
 *
 * There is deliberately no per-card density or expand/compact control. The
 * dashboard presents exactly four primary charts, so the card never carries
 * chrome that hides or duplicates data. The exact figures live in a
 * screen-reader-only table below the chart: sighted users read the visual, and
 * assistive technology gets the same numbers without a visible detail table.
 */
export function AnalyticsPanel({
  action,
  children,
  className,
  description,
  id,
  table,
  title,
}: {
  action?: ReactNode;
  children: ReactNode;
  /** Extra grid classes, e.g. to widen a panel. */
  className?: string;
  description?: ReactNode;
  id: string;
  table?: ReactNode;
  title: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 scroll-mt-2", className)} id={id}>
      <section className="min-w-0 rounded-md border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1 border-b border-slate-100 px-2.5 py-1.5">
          <div className="min-w-0">
            <h2
              className={cn(headingClasses, "flex min-w-0 items-center gap-1")}
            >
              {title}
            </h2>
            {description ? (
              <p className="text-[10px] leading-4 text-slate-500">
                {description}
              </p>
            ) : null}
          </div>
          {action ? (
            <div className="flex shrink-0 items-center gap-1.5">{action}</div>
          ) : null}
        </div>
        {children}
        {table ? <div className="sr-only">{table}</div> : null}
      </section>
    </div>
  );
}
