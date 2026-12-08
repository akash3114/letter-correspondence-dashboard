import { ArrowRight, CircleDashed } from "lucide-react";

type SectionPlaceholderProps = {
  description: string;
  nextSteps: readonly string[];
  title: string;
};

export function SectionPlaceholder({
  description,
  nextSteps,
  title,
}: SectionPlaceholderProps) {
  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-8">
        <p className="text-sm font-semibold text-teal-800">Workspace</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">
          {title}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
          {description}
        </p>
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-5 sm:px-8">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-white text-teal-700 shadow-sm ring-1 ring-slate-200">
              <CircleDashed aria-hidden="true" size={19} />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                This area is in the build sequence
              </p>
              <p className="mt-1 text-xs text-slate-500">
                The shared workspace shell is ready; feature behavior will be
                added in its planned phase.
              </p>
            </div>
          </div>
        </div>
        <div className="px-6 py-6 sm:px-8">
          <h2 className="text-xs font-bold tracking-[0.14em] text-slate-400 uppercase">
            Planned capabilities
          </h2>
          <ul className="mt-4 divide-y divide-slate-100">
            {nextSteps.map((step) => (
              <li
                className="flex items-start gap-3 py-3 text-sm text-slate-700 first:pt-0 last:pb-0"
                key={step}
              >
                <ArrowRight
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-teal-700"
                  size={16}
                />
                <span>{step}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
