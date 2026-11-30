import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import {
  ArrowRight,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  ClipboardList,
  Download,
  FileClock,
  Filter,
  Layers3,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  UserRound,
  Users,
} from "lucide-react";
import { PageLoading } from "@/components/page-header";
import { financialYearDateRange, getDashboardData } from "@/lib/analytics";
import type {
  DashboardData,
  DistributionItem,
  WorkloadItem,
} from "@/lib/analytics";
import { requireUser } from "@/lib/auth";
import { formatRupeesAsCrore } from "@/lib/money";

function registerHref(params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return query ? `/claims?${query}` : "/claims";
}

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

const panelLinkClasses = `inline-flex min-h-6 items-center gap-1 text-[10px] font-semibold whitespace-nowrap text-teal-800 hover:text-teal-950 ${focusClasses}`;

const sectionTabs = [
  { id: "overview", label: "Overview" },
  { id: "financials", label: "Financials" },
  { id: "distribution", label: "Distribution" },
  { id: "workload", label: "Workload" },
  { id: "trends", label: "Trends" },
] as const;

export default async function DashboardPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <DashboardContent />
    </Suspense>
  );
}

async function DashboardContent() {
  await connection();
  const user = await requireUser();
  const data = await getDashboardData(user);
  const aged = agedOpenMatters(data);

  const kpis = [
    {
      label: "Total matters",
      value: data.total.toLocaleString("en-IN"),
      note: "In your scope",
      href: registerHref(),
      icon: BriefcaseBusiness,
      tone: "bg-teal-50 text-teal-700 border-teal-100",
    },
    {
      label: "Open matters",
      value: data.openCount.toLocaleString("en-IN"),
      note: "Still in progress",
      href: registerHref({ openOnly: "1", statusCategory: "OPEN" }),
      icon: FileClock,
      tone: "bg-amber-50 text-amber-700 border-amber-100",
    },
    {
      label: "Closed matters",
      value: data.closedCount.toLocaleString("en-IN"),
      note: "Completed and archived",
      href: registerHref({ openOnly: "0", statusCategory: "CLOSED" }),
      icon: ShieldCheck,
      tone: "bg-sky-50 text-sky-700 border-sky-100",
    },
    {
      label: "Outstanding exposure",
      value: formatRupeesAsCrore(BigInt(data.financials.outstanding)),
      note: "Approved less settled",
      href: registerHref({
        columns: "outstandingAmountCrore,rawOutstandingAmount",
      }),
      icon: ChartNoAxesCombined,
      tone: "bg-violet-50 text-violet-700 border-violet-100",
    },
    {
      label: "Aged 61+ days",
      value: aged.count.toLocaleString("en-IN"),
      note: `${formatRupeesAsCrore(aged.amount)} claimed · open`,
      href: "#ageing",
      icon: Layers3,
      tone: "bg-rose-50 text-rose-700 border-rose-100",
    },
  ] as const;

  return (
    // Filter rail sits immediately beside the application icon rail on wide
    // screens; on narrow screens it collapses into a disclosure above the KPIs.
    <div className="xl:grid xl:grid-cols-[212px_minmax(0,1fr)] xl:items-start xl:gap-2">
      <div className="hidden xl:sticky xl:top-12 xl:block">
        <FilterForm idPrefix="rail" data={data} />
      </div>

      <div className="min-w-0 space-y-2">
        <Toolbar />
        <ScopeRow agedCount={aged.count} />
        <details className="rounded-md border border-slate-200 bg-white shadow-sm xl:hidden">
          <summary
            className={`flex min-h-9 cursor-pointer items-center gap-2 px-2.5 text-[11px] font-semibold text-slate-700 ${focusClasses}`}
          >
            <Filter aria-hidden="true" size={14} className="text-teal-700" />
            Filters
            <span className="text-[10px] font-normal text-slate-500">
              Search or filter the claims register
            </span>
          </summary>
          <div className="border-t border-slate-100 p-2">
            <FilterForm idPrefix="mobile" data={data} compact />
          </div>
        </details>

        <section
          aria-label="Claims metrics"
          className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5"
          id="overview"
        >
          {kpis.map(({ href, icon: Icon, label, note, tone, value }) => (
            <Link
              aria-label={`${label}: ${value}. ${note}. ${href === "#ageing" ? "View ageing detail below." : "View in claims register."}`}
              className={`group min-w-0 rounded-md border p-2 transition hover:shadow-sm hover:brightness-[0.98] ${tone} ${focusClasses}`}
              href={href}
              key={label}
            >
              <span className="flex items-start justify-between gap-1">
                <span className="min-w-0 truncate text-[10px] font-semibold tracking-wide uppercase">
                  {label}
                </span>
                <Icon aria-hidden="true" size={13} strokeWidth={2} />
              </span>
              <span className="mt-1 block truncate text-lg font-semibold tracking-tight text-slate-950 tabular-nums">
                {value}
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-600">
                <span className="min-w-0 truncate">{note}</span>
                <ArrowRight
                  aria-hidden="true"
                  className="ml-auto shrink-0 text-slate-400 group-hover:text-teal-700"
                  size={12}
                />
              </span>
            </Link>
          ))}
        </section>

        <div className="grid grid-cols-1 gap-1.5 lg:grid-cols-2">
          <div className="min-w-0 scroll-mt-14" id="financials">
            <FinancialPanel financials={data.financials} />
          </div>

          <div className="min-w-0 scroll-mt-14" id="ageing">
            <BarPanel
              description="Open matters by days since ageing start, with claimed exposure."
              items={data.ageingBuckets.map((bucket) => ({
                id: bucket.label,
                label: bucket.label,
                count: bucket.count,
                detail: formatRupeesAsCrore(BigInt(bucket.amount)),
              }))}
              href={registerHref({ openOnly: "1", statusCategory: "OPEN" })}
              linkLabel="Open matters"
              title="Ageing buckets"
              icon={Layers3}
            />
          </div>

          <div
            className="grid min-w-0 scroll-mt-14 grid-cols-1 gap-1.5 sm:grid-cols-2 lg:col-span-2"
            id="distribution"
          >
            <DistributionPanel
              hrefFor={(item) => registerHref({ entityId: item.id })}
              items={data.distributions.entity}
              title="By entity (SPV)"
            />
            <DistributionPanel
              hrefFor={(item) =>
                registerHref({
                  projectId: item.id,
                  project: item.label.split(" — ")[0] ?? item.label,
                })
              }
              items={data.distributions.project}
              title="By project"
            />
            <DistributionPanel
              hrefFor={(item) =>
                registerHref({ claimTypeId: item.id, type: item.label })
              }
              items={data.distributions.claimType}
              title="By claim type"
            />
            <DistributionPanel
              hrefFor={(item) =>
                registerHref({ statusId: item.id, status: item.label })
              }
              items={data.distributions.status}
              title="By status"
            />
            <DistributionPanel
              hrefFor={(item) => registerHref({ from: item.label })}
              items={data.distributions.party}
              title="By party"
            />
            <DistributionPanel
              hrefFor={(item) => {
                const range = financialYearDateRange(item.label);
                return registerHref({ dateFrom: range.from, dateTo: range.to });
              }}
              items={data.distributions.financialYear}
              title="By financial year"
            />
          </div>

          <div className="min-w-0 scroll-mt-14" id="workload">
            <WorkloadPanel
              href={registerHref()}
              title="Workload by owner"
              items={data.workload.owner}
              icon={UserRound}
            />
          </div>
          <div className="min-w-0 scroll-mt-14" id="workload-handler">
            <WorkloadPanel
              href={registerHref()}
              title="Workload by HO handler"
              items={data.workload.hoHandler}
              icon={Users}
            />
          </div>

          <div className="min-w-0 scroll-mt-14 lg:col-span-2" id="trends">
            <TrendPanel trends={data.monthlyTrends} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Derives the aged KPI only from real ageing buckets already on the page. */
function agedOpenMatters(data: DashboardData): {
  count: number;
  amount: bigint;
} {
  let count = 0;
  let amount = 0n;
  for (const bucket of data.ageingBuckets) {
    const match = /^(?:over\s*)?(\d+)/i.exec(bucket.label);
    if (match && Number(match[1]) >= 61) {
      count += bucket.count;
      amount += BigInt(bucket.amount);
    }
  }
  return { count, amount };
}

function Toolbar() {
  return (
    <div className="sticky top-10 z-10 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-md border border-slate-200 bg-white px-2 py-1.5 shadow-sm sm:px-2.5">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <h1 className="shrink-0 text-xs font-semibold text-slate-900">
          Claims overview
        </h1>
        <nav
          aria-label="Dashboard sections"
          className="flex max-w-full min-w-0 gap-0.5 overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-0.5"
        >
          {sectionTabs.map(({ id, label }, index) => (
            <Link
              aria-current={index === 0 ? "location" : undefined}
              className={`inline-flex min-h-6 shrink-0 items-center rounded px-2 text-[10px] font-medium whitespace-nowrap transition ${focusClasses} ${
                index === 0
                  ? "bg-white text-teal-800 shadow-sm ring-1 ring-slate-200"
                  : "text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
              href={`#${id}`}
              key={id}
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Link
          className={`inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-200 px-1.5 text-[10px] font-medium text-slate-700 transition hover:bg-slate-50 ${focusClasses}`}
          href="/claims"
          title="Open claims register"
        >
          <ClipboardList aria-hidden="true" size={13} />
          <span className="hidden sm:inline">Register</span>
        </Link>
        <Link
          className={`inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-200 px-1.5 text-[10px] font-medium text-slate-700 transition hover:bg-slate-50 ${focusClasses}`}
          href="/dashboard"
          title="Reload dashboard data"
        >
          <RefreshCw aria-hidden="true" size={13} />
          <span className="hidden sm:inline">Refresh</span>
        </Link>
        <Link
          className={`inline-flex min-h-7 items-center gap-1 rounded-md bg-teal-700 px-2 text-[10px] font-semibold text-white transition hover:bg-teal-800 ${focusClasses}`}
          href="/api/export?format=xlsx"
        >
          <Download aria-hidden="true" size={13} />
          Export
        </Link>
      </div>
    </div>
  );
}

function ScopeRow({ agedCount }: { agedCount: number }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] text-slate-600">
      <span className="font-semibold text-slate-500">Active filters</span>
      <Link
        className={`inline-flex min-h-6 items-center gap-1 rounded border border-teal-200 bg-teal-50 px-1.5 font-medium text-teal-800 ${focusClasses}`}
        href={registerHref()}
      >
        Scope: assigned matters
        <ArrowRight aria-hidden="true" size={11} />
      </Link>
      <Link
        className={`inline-flex min-h-6 items-center gap-1 rounded border border-slate-200 px-1.5 font-medium text-slate-700 hover:bg-slate-50 ${focusClasses}`}
        href={registerHref({ openOnly: "1", statusCategory: "OPEN" })}
      >
        Open only
      </Link>
      <Link
        className={`inline-flex min-h-6 items-center gap-1 rounded border border-slate-200 px-1.5 font-medium text-slate-700 hover:bg-slate-50 ${focusClasses}`}
        href={registerHref({ openOnly: "0", statusCategory: "CLOSED" })}
      >
        Closed only
      </Link>
      <span className="rounded border border-slate-200 px-1.5 tabular-nums">
        Aged 61+ days: {agedCount.toLocaleString("en-IN")}
      </span>
      <Link
        className={`ml-auto inline-flex min-h-6 items-center gap-1 font-medium text-teal-800 hover:underline ${focusClasses}`}
        href={registerHref()}
      >
        Open unfiltered register
      </Link>
    </div>
  );
}

const filterInputClasses =
  "min-h-8 w-full min-w-0 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-900 outline-none focus-visible:border-teal-700 focus-visible:ring-2 focus-visible:ring-teal-700/15";
const filterLabelClasses =
  "mb-0.5 block text-[10px] font-medium text-slate-600";

function FilterForm({
  data,
  idPrefix,
  compact = false,
}: {
  data: DashboardData;
  idPrefix: string;
  compact?: boolean;
}) {
  const selectOptions = (items: DistributionItem[]) =>
    items.map((item) => (
      <option key={item.id ?? item.label} value={item.label}>
        {item.label}
      </option>
    ));

  return (
    <form action="/claims" className="min-w-0 space-y-2" method="get">
      <div className="flex items-center justify-between gap-1 border-b border-slate-100 pb-1.5">
        <h2 className="flex items-center gap-1 text-[11px] font-semibold text-slate-900">
          <Filter aria-hidden="true" className="text-teal-700" size={13} />
          Register filters
        </h2>
        <Link
          className={`text-[10px] font-medium text-teal-800 hover:underline ${focusClasses}`}
          href="/claims"
        >
          Reset
        </Link>
      </div>

      {!compact && (
        <p className="text-[10px] leading-4 text-slate-500">
          Filters open the claims register with your selection applied.
        </p>
      )}

      <div>
        <label className={filterLabelClasses} htmlFor={`${idPrefix}-q`}>
          Search
        </label>
        <input
          className={filterInputClasses}
          id={`${idPrefix}-q`}
          maxLength={200}
          name="q"
          placeholder="Number, subject, reference"
          type="search"
        />
      </div>

      <div>
        <label className={filterLabelClasses} htmlFor={`${idPrefix}-number`}>
          Claim number
        </label>
        <input
          className={filterInputClasses}
          id={`${idPrefix}-number`}
          maxLength={200}
          name="number"
          placeholder="e.g. NH48/2026"
          type="text"
        />
      </div>

      <div>
        <label className={filterLabelClasses} htmlFor={`${idPrefix}-project`}>
          Project
        </label>
        <select
          className={filterInputClasses}
          defaultValue=""
          id={`${idPrefix}-project`}
          name="project"
        >
          <option value="">All projects</option>
          {data.distributions.project.map((item) => {
            const code = item.label.split(" — ")[0] ?? item.label;
            return (
              <option key={item.id ?? item.label} value={code}>
                {item.label}
              </option>
            );
          })}
        </select>
      </div>

      <div>
        <label className={filterLabelClasses} htmlFor={`${idPrefix}-type`}>
          Claim type
        </label>
        <select
          className={filterInputClasses}
          defaultValue=""
          id={`${idPrefix}-type`}
          name="type"
        >
          <option value="">All claim types</option>
          {selectOptions(data.distributions.claimType)}
        </select>
      </div>

      <div>
        <label className={filterLabelClasses} htmlFor={`${idPrefix}-status`}>
          Status
        </label>
        <select
          className={filterInputClasses}
          defaultValue=""
          id={`${idPrefix}-status`}
          name="status"
        >
          <option value="">All statuses</option>
          {selectOptions(data.distributions.status)}
        </select>
      </div>

      <div>
        <label className={filterLabelClasses} htmlFor={`${idPrefix}-party`}>
          From party
        </label>
        <select
          className={filterInputClasses}
          defaultValue=""
          id={`${idPrefix}-party`}
          name="from"
        >
          <option value="">All from parties</option>
          {selectOptions(data.distributions.party)}
        </select>
      </div>

      <div>
        <label className={filterLabelClasses} htmlFor={`${idPrefix}-to-party`}>
          To party
        </label>
        <select
          className={filterInputClasses}
          defaultValue=""
          id={`${idPrefix}-to-party`}
          name="to"
        >
          <option value="">All to parties</option>
          {selectOptions(data.distributions.party)}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <div className="min-w-0">
          <label
            className={filterLabelClasses}
            htmlFor={`${idPrefix}-from-date`}
          >
            Letter from
          </label>
          <input
            aria-label="Letter date from"
            className={filterInputClasses}
            id={`${idPrefix}-from-date`}
            name="dateFrom"
            type="date"
          />
        </div>
        <div className="min-w-0">
          <label className={filterLabelClasses} htmlFor={`${idPrefix}-to-date`}>
            Letter to
          </label>
          <input
            aria-label="Letter date to"
            className={filterInputClasses}
            id={`${idPrefix}-to-date`}
            name="dateTo"
            type="date"
          />
        </div>
      </div>

      <button
        className={`inline-flex min-h-8 w-full items-center justify-center rounded border border-teal-700 bg-teal-700 text-[11px] font-semibold text-white transition hover:bg-teal-800 ${focusClasses}`}
        type="submit"
      >
        Apply to register
      </button>
    </form>
  );
}

function FinancialPanel({
  financials,
}: {
  financials: {
    claimed: string;
    approved: string;
    rejected: string;
    settled: string;
    outstanding: string;
  };
}) {
  const entries = [
    { label: "Claimed", value: financials.claimed, tone: "text-teal-700" },
    { label: "Approved", value: financials.approved, tone: "text-blue-700" },
    { label: "Rejected", value: financials.rejected, tone: "text-rose-700" },
    { label: "Settled", value: financials.settled, tone: "text-slate-700" },
    {
      label: "Outstanding",
      value: financials.outstanding,
      tone: "text-violet-700",
    },
  ];
  const inr = new Intl.NumberFormat("en-IN");

  return (
    <section className="min-w-0 rounded-md border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-1.5">
        <div className="min-w-0">
          <h2 className="truncate text-xs font-semibold text-slate-900">
            Financial exposure
          </h2>
          <p className="text-[10px] text-slate-500">
            In crore, with exact rupees
          </p>
        </div>
        <Link className={panelLinkClasses} href="/api/export?format=xlsx&raw=1">
          Raw amounts
          <ArrowRight aria-hidden="true" size={12} />
        </Link>
      </div>
      <dl className="divide-y divide-slate-100 px-2.5">
        {entries.map(({ label, tone, value }) => (
          <div
            className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 py-1"
            key={label}
          >
            <dt className="text-[10px] text-slate-600">{label}</dt>
            <dd className="flex flex-wrap items-baseline justify-end gap-x-2 text-right">
              <span
                className={`text-[11px] font-semibold tabular-nums ${tone}`}
              >
                {formatRupeesAsCrore(BigInt(value))}
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">
                ₹{inr.format(BigInt(value))}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type BarItem = {
  id: string;
  label: string;
  count: number;
  detail?: string;
};

function BarPanel({
  description,
  href,
  icon: Icon,
  items,
  linkLabel,
  title,
}: {
  description: string;
  href: string;
  icon: typeof Layers3;
  items: BarItem[];
  linkLabel: string;
  title: string;
}) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return (
    <section className="min-w-0 rounded-md border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-1.5">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1 truncate text-xs font-semibold text-slate-900">
            <Icon aria-hidden="true" className="text-teal-700" size={13} />
            {title}
          </h2>
          <p className="truncate text-[10px] text-slate-500">{description}</p>
        </div>
        <Link className={panelLinkClasses} href={href}>
          {linkLabel}
          <ArrowRight aria-hidden="true" size={12} />
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="px-2.5 py-4 text-center text-[11px] text-slate-500">
          No data yet.
        </p>
      ) : (
        <ul className="space-y-1 px-2.5 py-1.5">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                aria-label={`${item.label}: ${item.count}${item.detail ? `, ${item.detail}` : ""}. View in claims register.`}
                className={`block rounded py-0.5 ${focusClasses}`}
                href={href}
              >
                <span className="mb-0.5 flex items-baseline justify-between gap-2 text-[10px]">
                  <span className="min-w-0 truncate font-medium text-slate-700">
                    {item.label}
                  </span>
                  <span className="shrink-0 text-slate-600 tabular-nums">
                    <span className="font-semibold text-slate-900">
                      {item.count.toLocaleString("en-IN")}
                    </span>
                    {item.detail && (
                      <span className="ml-1.5 text-[10px] text-slate-500">
                        {item.detail}
                      </span>
                    )}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="block h-1 w-full overflow-hidden rounded-full bg-slate-100"
                >
                  <span
                    className="block h-full rounded-full bg-teal-600"
                    style={{ width: `${(item.count / max) * 100}%` }}
                  />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DistributionPanel({
  hrefFor,
  items,
  title,
}: {
  hrefFor: (item: DistributionItem) => string;
  items: DistributionItem[];
  title: string;
}) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  return (
    <section className="min-w-0 rounded-md border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-1 border-b border-slate-100 px-2.5 py-1.5">
        <h2 className="min-w-0 truncate text-xs font-semibold text-slate-900">
          {title}
        </h2>
        <Link
          aria-label={`Open ${title} in claims register`}
          className={panelLinkClasses}
          href={registerHref()}
        >
          <ArrowRight aria-hidden="true" size={12} />
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="px-2.5 py-4 text-center text-[11px] text-slate-500">
          No data yet.
        </p>
      ) : (
        <ul className="space-y-1 px-2.5 py-1.5">
          {items.map((item) => {
            const share = total === 0 ? 0 : (item.count / total) * 100;
            return (
              <li key={item.id}>
                <Link
                  aria-label={`${title}, ${item.label}: ${item.count} matters, ${share.toFixed(0)} percent. Filter the register.`}
                  className={`block rounded py-0.5 ${focusClasses}`}
                  href={hrefFor(item)}
                >
                  <span className="mb-0.5 flex items-baseline justify-between gap-2 text-[10px]">
                    <span className="min-w-0 truncate text-slate-700">
                      {item.label}
                    </span>
                    <span className="shrink-0 font-medium text-slate-900 tabular-nums">
                      {item.count.toLocaleString("en-IN")}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="block h-1 w-full overflow-hidden rounded-full bg-slate-100"
                  >
                    <span
                      className="block h-full rounded-full bg-teal-600/80"
                      style={{ width: `${share}%` }}
                    />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function WorkloadPanel({
  href,
  icon: Icon,
  items,
  title,
}: {
  href: string;
  icon: typeof UserRound;
  items: WorkloadItem[];
  title: string;
}) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return (
    <section className="min-w-0 rounded-md border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-1.5">
        <h2 className="flex min-w-0 items-center gap-1 truncate text-xs font-semibold text-slate-900">
          <Icon aria-hidden="true" className="text-teal-700" size={13} />
          {title}
        </h2>
        <Link className={panelLinkClasses} href={href}>
          Register
          <ArrowRight aria-hidden="true" size={12} />
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="px-2.5 py-4 text-center text-[11px] text-slate-500">
          No assignments yet.
        </p>
      ) : (
        <ul className="space-y-1 px-2.5 py-1.5">
          {items.map((item) => (
            <li key={item.userId ?? "unassigned"}>
              <Link
                aria-label={`${item.label}: ${item.count} matters. View in claims register.`}
                className={`block rounded py-0.5 ${focusClasses}`}
                href={href}
              >
                <span className="mb-0.5 flex items-baseline justify-between gap-2 text-[10px]">
                  <span className="min-w-0 truncate text-slate-700">
                    {item.label}
                  </span>
                  <span className="shrink-0 font-medium text-slate-900 tabular-nums">
                    {item.count.toLocaleString("en-IN")}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="block h-1 w-full overflow-hidden rounded-full bg-slate-100"
                >
                  <span
                    className="block h-full rounded-full bg-blue-600/80"
                    style={{ width: `${(item.count / max) * 100}%` }}
                  />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TrendPanel({
  trends,
}: {
  trends: { month: string; created: number; closed: number }[];
}) {
  const max = Math.max(
    1,
    ...trends.flatMap((item) => [item.created, item.closed]),
  );
  const monthLabel = (month: string) =>
    new Intl.DateTimeFormat("en-IN", {
      month: "short",
      timeZone: "UTC",
    }).format(new Date(`${month}-01T00:00:00Z`));

  return (
    <section className="min-w-0 rounded-md border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-1.5">
        <h2 className="flex items-center gap-1 text-xs font-semibold text-slate-900">
          <TrendingUp aria-hidden="true" className="text-teal-700" size={13} />
          Monthly trends
        </h2>
        <p className="text-[10px] text-slate-500">
          Created and closed · last 12 months
        </p>
      </div>
      <figure
        aria-label="Monthly created and closed matter counts"
        className={`px-2.5 py-2 ${focusClasses}`}
        tabIndex={0}
      >
        <svg
          aria-labelledby="trend-title trend-desc"
          className="h-24 w-full"
          preserveAspectRatio="none"
          role="img"
          viewBox="0 0 240 120"
        >
          <title id="trend-title">Monthly trends</title>
          <desc id="trend-desc">
            Grouped bars show matters created and matters closed per month.
            Exact values follow in the data table.
          </desc>
          {trends.map((trend, index) => {
            const x = index * 20;
            const createdHeight = (trend.created / max) * 90;
            const closedHeight = (trend.closed / max) * 90;
            return (
              <g key={trend.month}>
                <rect
                  fill="#0d9488"
                  height={createdHeight}
                  width="7"
                  x={x + 3}
                  y={100 - createdHeight}
                >
                  <title>{`${trend.month}: ${trend.created} created`}</title>
                </rect>
                <rect
                  fill="#93c5fd"
                  height={closedHeight}
                  width="7"
                  x={x + 11}
                  y={100 - closedHeight}
                >
                  <title>{`${trend.month}: ${trend.closed} closed`}</title>
                </rect>
              </g>
            );
          })}
          <line
            stroke="#cbd5e1"
            strokeWidth="1"
            x1="0"
            x2="240"
            y1="100"
            y2="100"
          />
        </svg>
        <figcaption className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500">
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-sm bg-teal-600"
            />
            Created
          </span>
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-sm bg-blue-300"
            />
            Closed
          </span>
        </figcaption>
        <table className="sr-only">
          <caption>Monthly created and closed matters</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Created</th>
              <th scope="col">Closed</th>
            </tr>
          </thead>
          <tbody>
            {trends.map((trend) => (
              <tr key={trend.month}>
                <th scope="row">{trend.month}</th>
                <td>{trend.created}</td>
                <td>{trend.closed}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1 flex flex-wrap gap-x-0.5 gap-y-0.5 text-[10px] text-slate-500">
          {trends.map((trend) => (
            <span className="w-5 text-center" key={trend.month}>
              {monthLabel(trend.month)}
            </span>
          ))}
        </p>
      </figure>
    </section>
  );
}
