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
  Layers3,
  ShieldCheck,
  TrendingUp,
  UserRound,
  Users,
} from "lucide-react";
import {
  PageHeader,
  PageLoading,
  primaryButtonClasses,
  secondaryButtonClasses,
} from "@/components/page-header";
import { financialYearDateRange, getDashboardData } from "@/lib/analytics";
import type { DistributionItem, WorkloadItem } from "@/lib/analytics";
import { requireUser } from "@/lib/auth";
import { formatRupeesAsCrore } from "@/lib/money";

function registerHref(params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return query ? `/claims?${query}` : "/claims";
}

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

const panelLinkClasses = `inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap text-teal-800 hover:text-teal-950 ${focusClasses}`;

export default async function DashboardPage() {
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        actions={
          <>
            <Link className={secondaryButtonClasses} href="/register">
              <ClipboardList aria-hidden="true" size={16} />
              Claims register
            </Link>
            <Link
              className={primaryButtonClasses}
              href="/api/export?format=xlsx"
            >
              <Download aria-hidden="true" size={16} />
              Export register
            </Link>
          </>
        }
        description="Portfolio totals, financial exposure, ageing, distributions and workload — scoped to the matters you are allowed to view. Every figure links to the filtered register."
        eyebrow="Workspace"
        title="Claims overview"
      />
      <Suspense fallback={<PageLoading />}>
        <DashboardContent />
      </Suspense>
    </div>
  );
}

async function DashboardContent() {
  await connection();
  const user = await requireUser();
  const data = await getDashboardData(user);

  const kpis = [
    {
      label: "Total matters",
      value: data.total.toLocaleString("en-IN"),
      note: "Across your assigned scope",
      href: registerHref(),
      icon: BriefcaseBusiness,
      tone: "teal",
    },
    {
      label: "Open matters",
      value: data.openCount.toLocaleString("en-IN"),
      note: "Still in progress",
      href: registerHref({ openOnly: "1", statusCategory: "OPEN" }),
      icon: FileClock,
      tone: "amber",
    },
    {
      label: "Closed matters",
      value: data.closedCount.toLocaleString("en-IN"),
      note: "Completed and archived",
      href: registerHref({ openOnly: "0", statusCategory: "CLOSED" }),
      icon: ShieldCheck,
      tone: "blue",
    },
    {
      label: "Outstanding exposure",
      value: formatRupeesAsCrore(BigInt(data.financials.outstanding)),
      note: "Approved less settled",
      href: registerHref({
        columns: "outstandingAmountCrore,rawOutstandingAmount",
      }),
      icon: ChartNoAxesCombined,
      tone: "violet",
    },
  ] as const;

  const metricToneClasses = {
    teal: "bg-teal-50 text-teal-700",
    amber: "bg-amber-50 text-amber-700",
    blue: "bg-blue-50 text-blue-700",
    violet: "bg-violet-50 text-violet-700",
  };

  return (
    <div className="space-y-5">
      <section
        aria-label="Claims metrics"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        {kpis.map(({ href, icon: Icon, label, note, tone, value }) => (
          <Link
            aria-label={`${label}: ${value}. ${note}. View in claims register.`}
            className={`group rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-teal-300 hover:shadow-md ${focusClasses}`}
            href={href}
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
            <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-950 tabular-nums">
              {value}
            </p>
            <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
              {note}
              <ArrowRight
                aria-hidden="true"
                className="ml-auto shrink-0 text-slate-300 group-hover:text-teal-700"
                size={13}
              />
            </p>
          </Link>
        ))}
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        <FinancialPanel financials={data.financials} />
        <BarPanel
          description="Open matters by days since ageing start date, with claimed exposure."
          items={data.ageingBuckets.map((bucket) => ({
            id: bucket.label,
            label: bucket.label,
            count: bucket.count,
            detail: formatRupeesAsCrore(BigInt(bucket.amount)),
          }))}
          href={registerHref()}
          linkLabel="View open matters"
          title="Ageing buckets"
          icon={Layers3}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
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

      <div className="grid gap-4 xl:grid-cols-3">
        <WorkloadPanel
          href={registerHref()}
          title="Workload by owner"
          items={data.workload.owner}
          icon={UserRound}
        />
        <WorkloadPanel
          href={registerHref()}
          title="Workload by HO handler"
          items={data.workload.hoHandler}
          icon={Users}
        />
        <TrendPanel trends={data.monthlyTrends} />
      </div>
    </div>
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
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Financial exposure
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            In crore, with exact rupee amounts
          </p>
        </div>
        <Link className={panelLinkClasses} href="/api/export?format=xlsx&raw=1">
          Raw amounts
          <ArrowRight aria-hidden="true" size={14} />
        </Link>
      </div>
      <dl className="divide-y divide-slate-100 px-5">
        {entries.map(({ label, tone, value }) => (
          <div
            className="flex items-baseline justify-between gap-3 py-2.5"
            key={label}
          >
            <dt className="text-xs text-slate-600">{label}</dt>
            <dd className="text-right">
              <span
                className={`block text-sm font-semibold tabular-nums ${tone}`}
              >
                {formatRupeesAsCrore(BigInt(value))}
              </span>
              <span className="text-[11px] text-slate-500 tabular-nums">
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
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Icon aria-hidden="true" className="text-teal-700" size={15} />
            {title}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">{description}</p>
        </div>
        <Link className={panelLinkClasses} href={href}>
          {linkLabel}
          <ArrowRight aria-hidden="true" size={14} />
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-slate-500">
          No data yet.
        </p>
      ) : (
        <ul className="space-y-3 px-5 py-4">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                aria-label={`${item.label}: ${item.count}${item.detail ? `, ${item.detail}` : ""}. View in claims register.`}
                className={`block rounded-md ${focusClasses}`}
                href={href}
              >
                <span className="mb-1 flex items-baseline justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate font-medium text-slate-700">
                    {item.label}
                  </span>
                  <span className="shrink-0 text-slate-600 tabular-nums">
                    <span className="font-semibold text-slate-900">
                      {item.count.toLocaleString("en-IN")}
                    </span>
                    {item.detail && (
                      <span className="ml-2 text-[11px] text-slate-500">
                        {item.detail}
                      </span>
                    )}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="block h-2 w-full overflow-hidden rounded-full bg-slate-100"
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
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 px-5 py-3">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Matter count and share of portfolio
        </p>
      </div>
      {items.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-slate-500">
          No data yet.
        </p>
      ) : (
        <ul className="space-y-2 px-5 py-4">
          {items.map((item) => {
            const share = total === 0 ? 0 : (item.count / total) * 100;
            return (
              <li key={item.id}>
                <Link
                  aria-label={`${title}, ${item.label}: ${item.count} matters, ${share.toFixed(0)} percent. Filter the register.`}
                  className={`block rounded-md ${focusClasses}`}
                  href={hrefFor(item)}
                >
                  <span className="mb-1 flex items-baseline justify-between gap-3 text-xs">
                    <span className="min-w-0 truncate text-slate-700">
                      {item.label}
                    </span>
                    <span className="shrink-0 font-medium text-slate-900 tabular-nums">
                      {item.count.toLocaleString("en-IN")}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="block h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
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
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Icon aria-hidden="true" className="text-teal-700" size={15} />
          {title}
        </h2>
        <Link className={panelLinkClasses} href={href}>
          Register
          <ArrowRight aria-hidden="true" size={14} />
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-slate-500">
          No assignments yet.
        </p>
      ) : (
        <ul className="space-y-3 px-5 py-4">
          {items.map((item) => (
            <li key={item.userId ?? "unassigned"}>
              <Link
                aria-label={`${item.label}: ${item.count} matters. View in claims register.`}
                className={`block rounded-md ${focusClasses}`}
                href={href}
              >
                <span className="mb-1 flex items-baseline justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate text-slate-700">
                    {item.label}
                  </span>
                  <span className="shrink-0 font-medium text-slate-900 tabular-nums">
                    {item.count.toLocaleString("en-IN")}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="block h-2 w-full overflow-hidden rounded-full bg-slate-100"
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
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 px-5 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <TrendingUp aria-hidden="true" className="text-teal-700" size={15} />
          Monthly trends
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          New and closed matters over the last 12 months
        </p>
      </div>
      <figure
        aria-label="Monthly created and closed matter counts"
        className={`px-5 py-4 ${focusClasses}`}
        tabIndex={0}
      >
        <svg
          aria-labelledby="trend-title trend-desc"
          className="h-40 w-full"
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
        <figcaption className="mt-2 flex items-center gap-4 text-[11px] text-slate-500">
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
        <p className="mt-2 flex flex-wrap gap-1 text-[10px] text-slate-500">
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
