"use client";

import { useState } from "react";

export type MatterTab = {
  id: string;
  label: string;
  content: React.ReactNode;
};

/** Accessible tabset; panel content is rendered on the server and passed in. */
export function MatterTabs({
  initialTab,
  tabs,
}: {
  initialTab?: string;
  tabs: readonly MatterTab[];
}) {
  const [active, setActive] = useState(
    tabs.some((tab) => tab.id === initialTab) ? initialTab! : tabs[0]?.id,
  );

  if (tabs.length === 0) return null;

  return (
    <section className="space-y-4">
      <div aria-label="Claim details" role="tablist">
        <div className="flex flex-wrap gap-1 border-b border-slate-200">
          {tabs.map((tab) => {
            const selected = tab.id === active;
            return (
              <button
                aria-controls={`matter-panel-${tab.id}`}
                aria-selected={selected}
                className={`rounded-t-lg px-3 py-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
                  selected
                    ? "border-b-2 border-teal-700 text-teal-800"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
                id={`matter-tab-${tab.id}`}
                key={tab.id}
                onClick={() => setActive(tab.id)}
                role="tab"
                tabIndex={selected ? 0 : -1}
                type="button"
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>
      {tabs.map((tab) => (
        <div
          aria-labelledby={`matter-tab-${tab.id}`}
          className={tab.id === active ? "block" : "hidden"}
          id={`matter-panel-${tab.id}`}
          key={tab.id}
          role="tabpanel"
        >
          {tab.content}
        </div>
      ))}
    </section>
  );
}
