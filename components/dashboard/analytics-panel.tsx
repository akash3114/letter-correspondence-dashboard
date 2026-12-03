import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const headingClasses = "min-w-0 text-sm font-semibold text-ink";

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
    <div className={cn("min-w-0 scroll-mt-24", className)} id={id}>
      <section
        aria-labelledby={`${id}-title`}
        className="border-line bg-surface min-w-0 overflow-hidden rounded-xl border shadow-sm"
      >
        <div className="border-line/70 flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-b px-4 py-2">
          <div className="min-w-0">
            <h2
              className={cn(headingClasses, "flex min-w-0 items-center gap-2")}
              id={`${id}-title`}
            >
              {title}
            </h2>
            {description ? (
              <p className="text-muted-ink mt-0.5 text-[11px] leading-4">
                {description}
              </p>
            ) : null}
          </div>
          {action ? (
            <div className="flex shrink-0 items-center gap-2">{action}</div>
          ) : null}
        </div>
        {children}
        {table ? <div className="sr-only">{table}</div> : null}
      </section>
    </div>
  );
}
