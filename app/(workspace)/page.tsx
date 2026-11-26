import Link from "next/link";
import {
  ArrowRight,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardList,
  FileClock,
  FolderKanban,
  Plus,
  ShieldCheck,
  Users,
} from "lucide-react";

const metrics = [
  {
    label: "Open claims",
    value: "—",
    note: "Not connected yet",
    icon: BriefcaseBusiness,
    tone: "teal",
  },
  {
    label: "Awaiting review",
    value: "—",
    note: "Not connected yet",
    icon: FileClock,
    tone: "amber",
  },
  {
    label: "Closed claims",
    value: "—",
    note: "Not connected yet",
    icon: ShieldCheck,
    tone: "blue",
  },
  {
    label: "Outstanding exposure",
    value: "—",
    note: "Not connected yet",
    icon: ChartNoAxesCombined,
    tone: "violet",
  },
] as const;

const setupSteps = [
  {
    title: "Set up master data",
    description: "Entities, projects, parties, claim types.",
    href: "/admin/masters",
    icon: FolderKanban,
  },
  {
    title: "Add your team",
    description: "Create users and assign role-based scope.",
    href: "/admin/users",
    icon: Users,
  },
  {
    title: "Create the first claim",
    description: "Record the claim and its first letter.",
    href: "/claims/new",
    icon: ClipboardList,
  },
] as const;

const metricToneClasses = {
  teal: "bg-teal-50 text-teal-700",
  amber: "bg-amber-50 text-amber-700",
  blue: "bg-blue-50 text-blue-700",
  violet: "bg-violet-50 text-violet-700",
};

export default function DashboardPage() {
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-teal-700 uppercase">
            Super Admin workspace
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">
            Claims overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Every claim, notice and letter in one workspace, scoped to what the
            assigned permissions allow.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-4">
          <Link
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            href="/claims/new"
          >
            <Plus aria-hidden="true" size={16} />
            New claim
          </Link>
          <Link
            className="text-sm font-medium text-teal-800 hover:text-teal-950"
            href="/admin/users"
          >
            Set up users
          </Link>
        </div>
      </header>

      <section
        aria-label="Claims metrics"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        {metrics.map(({ icon: Icon, label, note, tone, value }) => (
          <article
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            key={label}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-medium text-slate-600">{label}</p>
              <span
                className={`flex size-7 items-center justify-center rounded-lg ${metricToneClasses[tone]}`}
              >
                <Icon aria-hidden="true" size={15} strokeWidth={1.8} />
              </span>
            </div>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-950">
              {value}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">{note}</p>
          </article>
        ))}
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm xl:col-span-2">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Recent claims
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Latest updates across your portfolio
              </p>
            </div>
            <Link
              className="inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap text-teal-800 hover:text-teal-950"
              href="/register"
            >
              Claims register
              <ArrowRight aria-hidden="true" size={14} />
            </Link>
          </div>
          <div className="px-5 py-8 text-center">
            <div className="mx-auto flex size-10 items-center justify-center rounded-xl bg-slate-50 text-slate-400 ring-1 ring-slate-200">
              <BriefcaseBusiness aria-hidden="true" size={18} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-slate-900">
              No claims yet
            </h3>
            <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-slate-500">
              Once claims are recorded, the most recent letters and workflow
              changes will show here.
            </p>
            <Link
              className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
              href="/claims/new"
            >
              <Plus aria-hidden="true" size={15} />
              Create the first claim
            </Link>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-3">
            <h2 className="text-sm font-semibold text-slate-900">Get set up</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Three steps before the first letter.
            </p>
          </div>
          <ul className="divide-y divide-slate-100 px-5">
            {setupSteps.map(({ description, href, icon: Icon, title }) => (
              <li className="py-3" key={title}>
                <Link
                  className="group flex items-center gap-3 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-700"
                  href={href}
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 group-hover:bg-teal-50 group-hover:text-teal-700">
                    <Icon aria-hidden="true" size={14} strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-800 group-hover:text-teal-800">
                      {title}
                    </span>
                    <span className="block truncate text-xs text-slate-500">
                      {description}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="shrink-0 text-slate-400 group-hover:text-teal-700"
                    size={15}
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
        <span>One app for every role</span>
        <span aria-hidden="true" className="text-slate-300">
          ·
        </span>
        <span>
          users share the same workspace, and their assigned permissions decide
          which claims and letters they see.
        </span>
        <Link
          className="font-semibold text-teal-800 hover:text-teal-950"
          href="/admin/users"
        >
          Review access
        </Link>
      </p>
    </div>
  );
}