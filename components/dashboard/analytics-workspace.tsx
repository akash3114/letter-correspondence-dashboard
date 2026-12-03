"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Focus = "all" | "distribution" | "ageing" | "project";

export type AnalyticsPanelSpec = {
  id: Exclude<Focus, "all">;
  content: ReactNode;
};

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

const OPTIONS: { key: Focus; label: string }[] = [
  { key: "all", label: "All" },
  { key: "distribution", label: "Entity & type" },
  { key: "ageing", label: "Ageing" },
  { key: "project", label: "Projects" },
];

/**
 * Compact chart selector for the three analytical surfaces. Every panel stays
 * mounted, so its screen-reader fallback table remains in the document; focus
 * mode only hides the panels the user did not choose. "All" is the default.
 */
export function AnalyticsWorkspace({
  panels,
}: {
  panels: AnalyticsPanelSpec[];
}) {
  const [focus, setFocus] = useState<Focus>("all");
  const showingAll = focus === "all";

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex min-w-0 justify-end">
        <div
          aria-label="Chart focus"
          className="border-line bg-canvas inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-full border p-0.5"
          role="group"
        >
          {OPTIONS.map((option) => {
            const active = focus === option.key;
            return (
              <button
                aria-pressed={active}
                className={`inline-flex min-h-7 items-center rounded-full px-2 text-[10px] font-semibold whitespace-nowrap transition ${focusClasses} ${
                  active
                    ? "bg-surface text-ink shadow-sm ring-1 ring-stone-200"
                    : "text-muted-ink hover:text-ink"
                }`}
                key={option.key}
                onClick={() => setFocus(option.key)}
                type="button"
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={cn(
          "grid min-w-0 grid-cols-1 items-start gap-3",
          showingAll && "xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]",
        )}
      >
        {panels.map((panel) => (
          <div
            className={cn(
              "min-w-0",
              showingAll && panel.id === "ageing" && "xl:col-span-2",
              !showingAll && focus !== panel.id && "hidden",
            )}
            key={panel.id}
          >
            {panel.content}
          </div>
        ))}
      </div>
    </div>
  );
}
