import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import {
  ArrowRight,
  BriefcaseBusiness,
  Building2,
  ChartNoAxesCombined,
  ChartPie,
  ClipboardList,
  Download,
  FileClock,
  FolderKanban,
  Layers3,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { DashboardFilters } from "@/components/dashboard/dashboard-filters";
import { AnalyticsPanel } from "@/components/dashboard/analytics-panel";
import { PageLoading } from "@/components/page-header";
import {
  agedOpenMatters,
  getDashboardData,
  type DashboardData,
  type DistributionItem,
  type ProjectStatusItem,
} from "@/lib/analytics";
import { requireUser } from "@/lib/auth";
import { canViewDashboard } from "@/lib/authz";
import {
  dashboardFiltersHref,
  DEFAULT_AGEING_THRESHOLD_DAYS,
  parseDashboardFilters,
  type DashboardFilters as DashboardFilterState,
} from "@/lib/dashboard-filters";
import { formatRupeesAsCrore } from "@/lib/money";

type DashboardSearchParams = Record<string, string | string[] | undefined>;

export const instant = false;

/** Dashboard actions always open the canonical register without local filter state. */
function registerHref(params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return query ? `/register?${query}` : "/register";
}

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

const panelLinkClasses = `inline-flex min-h-6 items-center gap-1 text-[10px] font-semibold whitespace-nowrap text-teal-800 hover:text-teal-950 ${focusClasses}`;

const actionLinkClasses = `inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-200 px-1.5 text-[10px] font-medium text-slate-700 transition hover:bg-slate-50 ${focusClasses}`;

export default function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<DashboardSearchParams>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <DashboardContent searchParams={searchParams} />
    </Suspense>
  );
}

async function DashboardContent({
  searchParams,
}: {
  searchParams: Promise<DashboardSearchParams>;
}) {
  await connection();
  const [user, query] = await Promise.all([requireUser(), searchParams]);

  // Authorization is server-owned: only SUPER_ADMIN and HO_USER (the admin
  // role) can open the dashboard. Everyone else — a project manager — is sent
  // to the claims register, and no analytics query runs for them.
  if (!canViewDashboard(user)) redirect("/register");

  const filters = parseDashboardFilters(query);
  const data = await getDashboardData(user, filters);
  const ageDays = DEFAULT_AGEING_THRESHOLD_DAYS;
  const aged = agedOpenMatters(data.ageingBuckets, ageDays);
  const options = filterOptions(data);

  const kpis = [
    {
      label: "Total claims",
      value: data.total.toLocaleString("en-IN"),
      note: "In your scope",
      href: registerHref(),
      icon: BriefcaseBusiness,
      tone: "bg-blue-50 text-blue-700 border-blue-200",
    },
    {
      label: "Open claims",
      value: data.openCount.toLocaleString("en-IN"),
      note: "Still in progress",
      href: registerHref(),
      icon: FileClock,
      tone: "bg-red-50 text-red-700 border-red-200",
    },
    {
      label: "Closed claims",
      value: data.closedCount.toLocaleString("en-IN"),
      note: "Completed and archived",
      href: registerHref(),
      icon: ShieldCheck,
      tone: "bg-green-50 text-green-700 border-green-200",
    },
    {
      label: "Outstanding exposure",
      value: formatRupeesAsCrore(BigInt(data.financials.outstanding)),
      note: "Approved less settled",
      href: registerHref({ cols: "claimed,approved" }),
      icon: ChartNoAxesCombined,
      tone: "bg-violet-50/60 text-violet-700 border-violet-100",
    },
    {
      label: `Aged ${ageDays}+ days`,
      value: aged.count.toLocaleString("en-IN"),
      note: `${formatRupeesAsCrore(aged.amount)} claimed · open`,
      href: "#ageing",
      icon: Layers3,
      tone: "bg-rose-50/60 text-rose-700 border-rose-100",
    },
  ] as const;

  return (
    <div className="min-w-0 space-y-2">
      <DashboardHeading filters={filters} />

      {/* The filter rail is visible on every width: no filter is hidden behind
          a disclosure. On narrow screens it sits above the KPIs; on wide
          screens it becomes the left rail. */}
      <div className="lg:grid lg:grid-cols-[minmax(11rem,12rem)_minmax(0,1fr)] lg:items-start lg:gap-2">
        <aside
          aria-label="Dashboard filters"
          className="min-w-0 rounded-md border border-slate-200 bg-white p-2 shadow-sm"
        >
          <DashboardFilters idPrefix="filters" options={options} />
        </aside>

        <div className="mt-2 min-w-0 space-y-2 lg:mt-0">
          <section
            aria-label="Claims metrics"
            className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5"
            id="overview"
          >
            <h2 className="sr-only">Portfolio summary</h2>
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
                <span className="mt-1 block truncate text-lg font-semibold tracking-tight tabular-nums">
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

          {/* Exactly four charts: entity first, then claim-type amount mix,
              ageing, and project-wise claims. Each card keeps an sr-only table
              and native SVG titles for assistive technology. */}
          <section
            aria-label="Primary charts"
            className="grid grid-cols-1 items-start gap-1.5 lg:grid-cols-2"
          >
            <AnalyticsPanel
              action={
                <Link className={panelLinkClasses} href={registerHref()}>
                  Open claims
                  <ArrowRight aria-hidden="true" size={12} />
                </Link>
              }
              description="Claims per entity (SPV), largest first"
              id="distribution"
              table={
                <DataTable
                  caption="Claims by entity (SPV)"
                  columns={["Entity", "Claims", "Claimed amount"]}
                  rows={data.distributions.entity.map((item) => [
                    item.label,
                    item.count.toLocaleString("en-IN"),
                    formatRupeesAsCrore(BigInt(item.amount)),
                  ])}
                />
              }
              title={
                <>
                  <Building2
                    aria-hidden="true"
                    className="text-teal-700"
                    size={13}
                  />
                  Entity (SPV)
                </>
              }
            >
              <VerticalBarPanel items={data.distributions.entity} />
            </AnalyticsPanel>

            <AnalyticsPanel
              action={
                <Link className={panelLinkClasses} href={registerHref()}>
                  Open claims
                  <ArrowRight aria-hidden="true" size={12} />
                </Link>
              }
              description="Share of claimed amount by claim type"
              id="share"
              table={
                <DataTable
                  caption="Claimed amount by claim type"
                  columns={["Claim type", "Claims", "Claimed amount", "Share"]}
                  rows={amountShareRows(data.distributions.claimType)}
                />
              }
              title={
                <>
                  <ChartPie
                    aria-hidden="true"
                    className="text-teal-700"
                    size={13}
                  />
                  Claim type
                </>
              }
            >
              <ClaimTypeDonut
                hrefFor={(item) => registerHref({ type: item.label })}
                items={data.distributions.claimType}
              />
            </AnalyticsPanel>

            <AnalyticsPanel
              action={
                <Link className={panelLinkClasses} href={registerHref()}>
                  Open claims
                  <ArrowRight aria-hidden="true" size={12} />
                </Link>
              }
              description={`Open claims by days since ageing started · ${ageDays}+ days is aged`}
              id="ageing"
              table={
                <DataTable
                  caption="Open claims by ageing bucket"
                  columns={["Bucket", "Claims", "Claimed amount"]}
                  rows={data.ageingBuckets.map((bucket) => [
                    bucket.label,
                    bucket.count.toLocaleString("en-IN"),
                    formatRupeesAsCrore(BigInt(bucket.amount)),
                  ])}
                />
              }
              title={
                <>
                  <Layers3
                    aria-hidden="true"
                    className="text-teal-700"
                    size={13}
                  />
                  Ageing
                </>
              }
            >
              <VerticalBarPanel
                items={data.ageingBuckets.map((bucket) => ({
                  id: bucket.label,
                  label: bucket.label,
                  count: bucket.count,
                  amount: bucket.amount,
                }))}
              />
            </AnalyticsPanel>

            <AnalyticsPanel
              action={
                <Link className={panelLinkClasses} href={registerHref()}>
                  Register
                  <ArrowRight aria-hidden="true" size={12} />
                </Link>
              }
              description="Claims with an approved amount and claims in a closed status (can overlap)"
              id="project"
              table={
                <DataTable
                  caption="Approved and closed claims by project"
                  columns={["Project", "Approved", "Closed"]}
                  rows={data.distributions.projectStatus.map((item) => [
                    item.label,
                    item.approved.toLocaleString("en-IN"),
                    item.closed.toLocaleString("en-IN"),
                  ])}
                />
              }
              title={
                <>
                  <FolderKanban
                    aria-hidden="true"
                    className="text-teal-700"
                    size={13}
                  />
                  Project-wise claims
                </>
              }
            >
              <ProjectBarPanel
                hrefFor={(item) => registerHref({ project: item.code })}
                items={data.distributions.projectStatus}
              />
            </AnalyticsPanel>
          </section>
        </div>
      </div>
    </div>
  );
}

/**
 * A compact title/action strip. The old toolbar repeated the page name, scope
 * chips and aged count; only the page name and the page-level actions remain.
 */
function DashboardHeading({ filters }: { filters: DashboardFilterState }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 shadow-sm">
      <h1 className="min-w-0 truncate text-xs font-semibold text-slate-900">
        Dashboard
      </h1>
      <div className="flex shrink-0 items-center gap-1">
        <Link
          className={actionLinkClasses}
          href="/register"
          title="Open claims register"
        >
          <ClipboardList aria-hidden="true" size={13} />
          <span className="hidden sm:inline">Register</span>
        </Link>
        <Link
          className={actionLinkClasses}
          href={dashboardFiltersHref(filters)}
          title="Reload dashboard data"
        >
          <RefreshCw aria-hidden="true" size={13} />
          <span className="hidden sm:inline">Refresh</span>
        </Link>
        <Link
          className={actionLinkClasses}
          href="/api/export?format=xlsx&raw=1"
          title="Export raw amounts"
        >
          Raw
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

function amountShareRows(items: DistributionItem[]): string[][] {
  const total = items.reduce((sum, item) => sum + BigInt(item.amount), 0n);
  return items.map((item) => [
    item.label,
    item.count.toLocaleString("en-IN"),
    formatRupeesAsCrore(BigInt(item.amount)),
    total === 0n
      ? "0%"
      : `${(Number((BigInt(item.amount) * 10_000n) / total) / 100).toFixed(
          1,
        )}%`,
  ]);
}

/** Scope-aware, filter-independent option lists for the client filter form. */
function filterOptions(data: DashboardData) {
  const selectable = (items: { id: string; label: string }[]) =>
    items.map(({ id, label }) => ({ id, label }));
  const users = (items: { userId: string | null; label: string }[]) =>
    items
      .filter((item): item is { userId: string; label: string } =>
        Boolean(item.userId),
      )
      .map(({ userId, label }) => ({ id: userId, label }));
  return {
    entity: selectable(data.options.entity),
    project: selectable(data.options.project),
    claimType: selectable(data.options.claimType),
    status: selectable(data.options.status),
    party: selectable(data.options.party),
    owner: users(data.options.owner),
    hoHandler: users(data.options.hoHandler),
  };
}

/** Screen-reader-visible data table used as the chart fallback. */
function DataTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: string[];
  rows: string[][];
}) {
  return (
    <table className="w-full text-[10px] leading-tight text-slate-700">
      <caption className="text-left text-[10px] font-semibold text-slate-600">
        {caption}
      </caption>
      <thead>
        <tr>
          {columns.map((column) => (
            <th className="text-left font-medium" key={column} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row[0]}>
            <th className="text-left font-medium" scope="row">
              {row[0]}
            </th>
            {row.slice(1).map((cell, index) => (
              <td className="text-right tabular-nums" key={columns[index + 1]}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Vertical bars used for the entity and ageing charts. */
function VerticalBarPanel({ items }: { items: DistributionItem[] }) {
  if (items.length === 0) {
    return (
      <p className="px-2.5 py-4 text-center text-[11px] text-slate-500">
        No data yet.
      </p>
    );
  }
  const max = Math.max(1, ...items.map((item) => item.count));
  const summary = items
    .map((item) => `${item.label}: ${item.count} claims`)
    .join(", ");

  return (
    <figure aria-label={summary} className="px-2.5 py-2" role="img">
      <div aria-hidden="true" className="flex gap-1.5">
        {items.map((item) => (
          <span
            className="min-w-0 flex-1 truncate text-center text-[9px] font-semibold text-slate-700 tabular-nums"
            key={item.id}
          >
            {item.count.toLocaleString("en-IN")}
          </span>
        ))}
      </div>
      <div
        aria-hidden="true"
        className="mt-1 flex h-24 items-end gap-1.5 border-b border-slate-200"
      >
        {items.map((item) => (
          <span
            className="min-w-0 flex-1 rounded-t-sm bg-teal-600"
            key={item.id}
            style={{
              height: item.count === 0 ? "0%" : `${(item.count / max) * 100}%`,
            }}
          />
        ))}
      </div>
      <div aria-hidden="true" className="mt-1 flex gap-1.5">
        {items.map((item) => (
          <span
            className="min-w-0 flex-1 truncate text-center text-[9px] text-slate-600"
            key={item.id}
            title={item.label}
          >
            {item.label}
          </span>
        ))}
      </div>
    </figure>
  );
}

/** Grouped vertical approved/closed bars, one group per project. */
function ProjectBarPanel({
  hrefFor,
  items,
}: {
  hrefFor: (item: ProjectStatusItem) => string;
  items: ProjectStatusItem[];
}) {
  const visible = items.filter((item) => item.approved > 0 || item.closed > 0);
  if (visible.length === 0) {
    return (
      <p className="px-2.5 py-4 text-center text-[11px] text-slate-500">
        No approved or closed claims for these filters.
      </p>
    );
  }

  const max = Math.max(
    1,
    ...visible.flatMap((item) => [item.approved, item.closed]),
  );
  const summary = visible
    .map(
      (item) =>
        `${item.label}: ${item.approved} approved, ${item.closed} closed`,
    )
    .join(", ");

  return (
    <figure aria-label={summary} className="px-2.5 py-2">
      <div
        aria-hidden="true"
        className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] font-medium text-slate-600"
      >
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-[2px] bg-teal-600" />
          Approved
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-[2px] bg-amber-500" />
          Closed
        </span>
      </div>

      {/* auto-fit keeps each group between 2.5rem and 4rem wide, so a crowded
          portfolio wraps into further rows instead of squeezing labels or
          overflowing the card horizontally. Every group shares the same scale
          and width, and empty tracks collapse instead of reserving space. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(2.5rem,4rem))] items-stretch justify-center gap-x-1 gap-y-2">
        {visible.map((item) => {
          const approvedHeight =
            item.approved > 0 ? Math.max(2, (item.approved / max) * 100) : 0;
          const closedHeight =
            item.closed > 0 ? Math.max(2, (item.closed / max) * 100) : 0;
          return (
            <div
              className="group relative mx-auto flex w-full max-w-16 min-w-0 flex-col"
              key={item.id}
            >
              <div
                aria-hidden="true"
                className="border-b border-slate-200 pt-4"
              >
                <div className="flex h-28 items-end justify-center gap-[2px] px-[1px]">
                  {[
                    {
                      value: item.approved,
                      height: approvedHeight,
                      barClassName: "bg-teal-600",
                      textClassName: "text-teal-800",
                    },
                    {
                      value: item.closed,
                      height: closedHeight,
                      barClassName: "bg-amber-500",
                      textClassName: "text-amber-700",
                    },
                  ].map((bar) => (
                    <span
                      className="relative flex h-full w-1/2 min-w-0 items-end"
                      key={bar.barClassName}
                    >
                      {bar.value > 0 ? (
                        <>
                          <span
                            className={`absolute inset-x-0 -translate-y-full pb-0.5 text-center text-[7px] leading-none font-semibold whitespace-nowrap tabular-nums ${bar.textClassName}`}
                            style={{ bottom: `${bar.height}%` }}
                          >
                            {bar.value.toLocaleString("en-IN")}
                          </span>
                          <span
                            className={`w-full rounded-t-[2px] ${bar.barClassName}`}
                            style={{ height: `${bar.height}%` }}
                          />
                        </>
                      ) : null}
                    </span>
                  ))}
                </div>
              </div>
              <span
                aria-hidden="true"
                className="mt-1 block truncate text-center text-[9px] leading-3 font-medium text-slate-600"
                title={item.label}
              >
                {item.code}
              </span>
              <Link
                aria-label={`${item.label}: ${item.approved} approved, ${item.closed} closed. Filter the register.`}
                className={`absolute inset-0 rounded-sm transition group-hover:bg-teal-50/50 ${focusClasses}`}
                href={hrefFor(item)}
              />
            </div>
          );
        })}
      </div>
    </figure>
  );
}

// Darker shades keep white percentage labels above the WCAG AA contrast ratio.
const SHARE_COLORS = [
  "#0f766e",
  "#1d4ed8",
  "#6d28d9",
  "#b45309",
  "#be123c",
  "#0369a1",
  "#047857",
  "#475569",
  "#7e22ce",
];

type DonutInput = DistributionItem & { amountBig: bigint };

function ClaimTypeDonut({
  hrefFor,
  items,
}: {
  hrefFor: (item: DistributionItem) => string;
  items: DistributionItem[];
}) {
  const positive: DonutInput[] = items
    .map((item) => ({ ...item, amountBig: BigInt(item.amount) }))
    .filter((item) => item.amountBig > 0n);
  const total = positive.reduce((sum, item) => sum + item.amountBig, 0n);

  if (positive.length === 0 || total === 0n) {
    return (
      <p className="px-2.5 py-4 text-center text-[11px] text-slate-500">
        No claimed amount yet.
      </p>
    );
  }

  // Keep the visible ring readable: tiny claim types are folded into one honest
  // "Other" segment using their real summed amount. The sr-only table still
  // lists every claim type individually.
  const cutoff = (total * 4n) / 100n;
  const major = positive.filter((item) => item.amountBig >= cutoff);
  const minor = positive.filter((item) => item.amountBig < cutoff);
  const visible =
    major.length > 0 && minor.length > 1
      ? [
          ...major,
          {
            id: "other",
            label: `Other (${minor.length} claim types)`,
            count: minor.reduce((sum, item) => sum + item.count, 0),
            amount: minor
              .reduce((sum, item) => sum + item.amountBig, 0n)
              .toString(),
            amountBig: minor.reduce((sum, item) => sum + item.amountBig, 0n),
          },
        ]
      : positive;

  const shares = visible.map(
    (item) => Number((item.amountBig * 10_000n) / total) / 100,
  );
  const offsets = shares.map((_, index) =>
    shares.slice(0, index).reduce((sum, value) => sum + value, 0),
  );
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const fontSize = visible.length > 6 ? 5.6 : 7;
  const centerAmount = formatRupeesAsCrore(total);
  const centerFontSize =
    centerAmount.length > 14 ? 5.5 : centerAmount.length > 11 ? 6.5 : 7.5;

  return (
    <figure className="px-2.5 py-2">
      <svg
        aria-labelledby="claim-type-title claim-type-desc"
        className="mx-auto block h-40 w-full max-w-44"
        role="img"
        viewBox="0 0 120 120"
      >
        <title id="claim-type-title">Claim type share of claimed amount</title>
        <desc id="claim-type-desc">
          Donut chart of the percentage of claimed amount per claim type. Each
          segment shows its percentage on the ring; exact values are in the
          screen-reader table.
        </desc>
        <circle
          cx="60"
          cy="60"
          fill="none"
          r={radius}
          stroke="#e2e8f0"
          strokeWidth="16"
        />
        {visible.map((item, index) => {
          const share = shares[index] ?? 0;
          const offset = offsets[index] ?? 0;
          const label = `${item.label}: ${share.toFixed(1)} percent of claimed amount, ${formatRupeesAsCrore(item.amountBig)}`;
          const segment = (
            <circle
              cx="60"
              cy="60"
              fill="none"
              r={radius}
              stroke={SHARE_COLORS[index % SHARE_COLORS.length]}
              strokeDasharray={`${(share / 100) * circumference} ${circumference}`}
              strokeDashoffset={-(offset / 100) * circumference}
              strokeWidth="16"
              transform="rotate(-90 60 60)"
            >
              <title>{label}</title>
            </circle>
          );
          // "Other" aggregates several types, so it has no single drill-down.
          return item.id === "other" ? (
            <g key={item.id}>{segment}</g>
          ) : (
            <a
              aria-label={`${label}. Filter the register.`}
              href={hrefFor(item)}
              key={item.id}
            >
              {segment}
            </a>
          );
        })}
        {visible.map((item, index) => {
          const share = shares[index] ?? 0;
          const offset = offsets[index] ?? 0;
          const angle =
            ((offset + share / 2) / 100) * 2 * Math.PI - Math.PI / 2;
          const x = 60 + Math.cos(angle) * radius;
          const y = 60 + Math.sin(angle) * radius;
          return (
            <text
              dominantBaseline="central"
              fill="#ffffff"
              fontSize={fontSize}
              fontWeight="700"
              key={`${item.id}-label`}
              textAnchor="middle"
              x={x}
              y={y}
            >
              {share < 0.5 ? "<1%" : `${Math.round(share)}%`}
            </text>
          );
        })}
        <text
          dominantBaseline="central"
          fill="#475569"
          fontSize="7"
          textAnchor="middle"
          x="60"
          y="57"
        >
          Claimed
        </text>
        <text
          dominantBaseline="central"
          fill="#0f172a"
          fontSize={centerFontSize}
          fontWeight="700"
          textAnchor="middle"
          x="60"
          y="66"
        >
          {centerAmount}
        </text>
      </svg>
    </figure>
  );
}
