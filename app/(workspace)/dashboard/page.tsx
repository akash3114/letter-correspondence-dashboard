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
  Download,
  FolderKanban,
  Layers3,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { AgeingLineChart } from "@/components/dashboard/ageing-line-chart";
import { AnalyticsPanel } from "@/components/dashboard/analytics-panel";
import {
  AnalyticsWorkspace,
  type AnalyticsPanelSpec,
} from "@/components/dashboard/analytics-workspace";
import { DashboardFilters } from "@/components/dashboard/dashboard-filters";
import { DashboardViewToggle } from "@/components/dashboard/dashboard-view-toggle";
import {
  ProjectHistogram,
  type RankedProject,
} from "@/components/dashboard/project-histogram";
import { ProjectClaimTable } from "@/components/dashboard/project-summary-table";
import { PageLoading } from "@/components/page-header";
import {
  getDashboardData,
  type DashboardData,
  type DistributionItem,
} from "@/lib/analytics";
import { requireUser } from "@/lib/auth";
import { canViewDashboard } from "@/lib/authz";
import { buildDashboardKpis, type DashboardKpiKey } from "@/lib/dashboard-kpis";
import {
  parseDashboardFilters,
  type DashboardFilters as DashboardFilterState,
} from "@/lib/dashboard-filters";
import {
  dashboardExportHref,
  dashboardRegisterHref,
  projectDrilldownLinks,
  projectSummaryExportHref,
} from "@/lib/dashboard-view";
import { formatRupeesAsCrore } from "@/lib/money";

type DashboardSearchParams = Record<string, string | string[] | undefined>;

export const instant = false;

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

const panelLinkClasses = `inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line px-3 text-xs font-semibold whitespace-nowrap text-brand transition hover:border-brand/30 hover:bg-brand-soft ${focusClasses}`;

const primaryActionClasses = `inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-strong ${focusClasses}`;

const KPI_ICONS: Record<DashboardKpiKey, LucideIcon> = {
  totalClaimed: BriefcaseBusiness,
  approvedClaim: ShieldCheck,
  receivedAmount: Download,
  balanceClaim: ChartNoAxesCombined,
};

const KPI_ICON_TONES: Record<DashboardKpiKey, string> = {
  totalClaimed: "bg-white/10 text-white",
  approvedClaim: "bg-emerald-50 text-emerald-700",
  receivedAmount: "bg-sky-50 text-sky-700",
  balanceClaim: "bg-amber-50 text-amber-700",
};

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
  // The threshold has no control any more, but the URL key is still honoured so
  // an existing bookmark, the aged marker and the active-filter count agree.
  const ageDays = filters.ageDays;
  const options = buildFilterOptions(data);
  const kpis = buildDashboardKpis(data.financials, (patch) =>
    dashboardRegisterHref(filters, patch),
  );
  const rankedProjects = data.distributions.projectStatus
    .filter((item) => item.approved > 0 || item.closed > 0)
    .sort(
      (a, b) =>
        b.approved + b.closed - (a.approved + a.closed) ||
        a.code.localeCompare(b.code),
    )
    .map((item) => ({ ...item, ...projectDrilldownLinks(filters, item) }));

  return (
    <div className="min-w-0 space-y-3">
      <DashboardHeading filterOptions={options} filters={filters} />

      <section
        aria-labelledby="summary-heading"
        className="space-y-2"
        id="overview"
      >
        <div className="flex items-end justify-between gap-3">
          <h2
            className="font-display text-ink text-sm font-semibold tracking-tight"
            id="summary-heading"
          >
            Portfolio summary
          </h2>
          <p className="text-muted-ink text-[11px] font-medium">
            Filters apply to every chart
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {kpis.map(({ href, key, label, note, value }) => {
            const Icon = KPI_ICONS[key];
            const emphasis = key === "totalClaimed";
            return (
              <Link
                aria-label={`${label}: ${value}. ${note}. View in claims register.`}
                className={`group relative flex min-h-20 flex-col justify-between overflow-hidden rounded-xl border p-2.5 transition duration-200 ${focusClasses} ${
                  emphasis
                    ? "border-brand bg-brand hover:bg-brand-strong text-white shadow-[0_18px_40px_-30px_rgba(14,90,78,0.9)]"
                    : "border-line bg-surface hover:border-brand/30 hover:shadow-[0_16px_32px_-30px_rgba(24,33,29,0.55)] motion-safe:hover:-translate-y-0.5"
                }`}
                href={href}
                key={key}
              >
                {emphasis && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-12 -right-8 size-36 rounded-full bg-white/5"
                  />
                )}
                <span className="relative flex items-start justify-between gap-3">
                  <span
                    className={`text-sm font-semibold ${emphasis ? "text-white/75" : "text-muted-ink"}`}
                  >
                    {label}
                  </span>
                  <span
                    className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${KPI_ICON_TONES[key]}`}
                  >
                    <Icon aria-hidden="true" size={15} strokeWidth={1.9} />
                  </span>
                </span>
                <span className="relative mt-2 block">
                  <span
                    className={`font-display block text-2xl leading-tight font-semibold tracking-tight break-words tabular-nums ${emphasis ? "text-white" : "text-ink"}`}
                  >
                    {value}
                  </span>
                  <span
                    className={`mt-1 flex items-center gap-1.5 text-[11px] ${emphasis ? "text-white/70" : "text-muted-ink"}`}
                  >
                    <span className="min-w-0">{note}</span>
                    <ArrowRight
                      aria-hidden="true"
                      className={`ml-auto shrink-0 transition-transform motion-safe:group-hover:translate-x-0.5 ${emphasis ? "text-white/60" : "group-hover:text-brand text-stone-400"}`}
                      size={13}
                    />
                  </span>
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      {filters.view === "summary" ? (
        <section
          aria-labelledby="project-summary-heading"
          className="space-y-2"
          id="project-summary"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h2
                className="font-display text-ink text-sm font-semibold tracking-tight"
                id="project-summary-heading"
              >
                Individual claims
              </h2>
              <p className="text-muted-ink mt-0.5 text-[11px] font-medium">
                {data.projectClaims.length.toLocaleString("en-IN")}{" "}
                {data.projectClaims.length === 1 ? "claim" : "claims"} · same
                filters and scope
              </p>
            </div>
            <a
              className={primaryActionClasses}
              href={projectSummaryExportHref(filters)}
              title="Download the filtered project summary as XLSX"
            >
              <Download aria-hidden="true" size={15} />
              Download summary
            </a>
          </div>

          <div className="border-line bg-surface min-w-0 overflow-hidden rounded-xl border shadow-sm">
            <ProjectClaimTable claims={data.projectClaims} />
          </div>
        </section>
      ) : (
        <section aria-labelledby="charts-heading" className="space-y-2">
          <div className="flex items-end justify-between gap-3">
            <h2
              className="font-display text-ink text-sm font-semibold tracking-tight"
              id="charts-heading"
            >
              Portfolio detail
            </h2>
            <p className="text-muted-ink text-[11px] font-medium">
              Three chart surfaces, same filtered set
            </p>
          </div>

          <AnalyticsWorkspace
            panels={chartPanels({
              ageDays,
              data,
              filters,
              rankedProjects,
            })}
          />
        </section>
      )}
    </div>
  );
}

/**
 * The three analytical surfaces. Each keeps its screen-reader fallback table;
 * the client selector only changes which panel is in focus.
 */
function chartPanels({
  ageDays,
  data,
  filters,
  rankedProjects,
}: {
  ageDays: number;
  data: DashboardData;
  filters: DashboardFilterState;
  rankedProjects: RankedProject[];
}): AnalyticsPanelSpec[] {
  return [
    {
      id: "distribution",
      content: (
        <AnalyticsPanel
          action={
            <Link
              className={panelLinkClasses}
              href={dashboardRegisterHref(filters, { openOnly: true })}
            >
              Open claims
              <ArrowRight aria-hidden="true" size={13} />
            </Link>
          }
          description="Entity ranking beside the claimed-amount mix"
          id="distribution"
          table={
            <>
              <DataTable
                caption="Claims by entity (SPV)"
                columns={["Entity", "Claims", "Claimed amount"]}
                rows={data.distributions.entity.map((item) => [
                  item.label,
                  item.count.toLocaleString("en-IN"),
                  formatRupeesAsCrore(BigInt(item.amount)),
                ])}
              />
              <DataTable
                caption="Claimed amount by claim type"
                columns={["Claim type", "Claims", "Claimed amount", "Share"]}
                rows={amountShareRows(data.distributions.claimType)}
              />
            </>
          }
          title={
            <>
              <Building2 aria-hidden="true" className="text-brand" size={16} />
              Entity &amp; claim type
            </>
          }
        >
          <EntityClaimPanel
            claimTypes={data.distributions.claimType}
            entityHrefFor={(item) =>
              dashboardRegisterHref(filters, { entityIds: [item.id] })
            }
            entities={data.distributions.entity}
            claimTypeHrefFor={(item) =>
              dashboardRegisterHref(filters, { claimTypeIds: [item.id] })
            }
          />
        </AnalyticsPanel>
      ),
    },
    {
      id: "project",
      content: (
        <AnalyticsPanel
          action={
            <Link
              className={panelLinkClasses}
              href={dashboardRegisterHref(filters)}
            >
              Register
              <ArrowRight aria-hidden="true" size={13} />
            </Link>
          }
          description={
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <span className="bg-brand size-2 rounded-[2px]" />
                Approved
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-[2px] bg-amber-500" />
                Closed
              </span>
              <span>(can overlap)</span>
            </span>
          }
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
                className="text-brand"
                size={16}
              />
              Project-wise claims
            </>
          }
        >
          <ProjectHistogram items={rankedProjects} />
        </AnalyticsPanel>
      ),
    },
    {
      id: "ageing",
      content: (
        <AnalyticsPanel
          action={
            <Link
              className={panelLinkClasses}
              href={dashboardRegisterHref(filters, { openOnly: true })}
            >
              Open claims
              <ArrowRight aria-hidden="true" size={13} />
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
              <Layers3 aria-hidden="true" className="text-brand" size={16} />
              Ageing
            </>
          }
        >
          <AgeingLineChart
            agedFromDays={ageDays}
            buckets={data.ageingBuckets}
          />
        </AnalyticsPanel>
      ),
    },
  ];
}

/**
 * Page identity and the page-level actions. Filters live behind a compact
 * disclosure here; the view switch and report export stay visible without
 * reserving a sidebar column.
 */
function DashboardHeading({
  filterOptions,
  filters,
}: {
  filterOptions: ReturnType<typeof buildFilterOptions>;
  filters: DashboardFilterState;
}) {
  return (
    <header className="border-line flex flex-col gap-2 border-b pb-2 xl:flex-row xl:items-end xl:justify-between">
      <div className="min-w-0">
        <h1 className="font-display text-ink text-2xl font-semibold tracking-tight">
          Claims dashboard
        </h1>
        <p className="text-muted-ink mt-0.5 text-xs">
          Portfolio health for your scope.
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <DashboardViewToggle filters={filters} />
        <DashboardFilters idPrefix="dashboard" options={filterOptions} />
        <Link
          className={primaryActionClasses}
          href={dashboardExportHref(filters)}
          title="Export the dashboard report"
        >
          <Download aria-hidden="true" size={15} />
          Export report
        </Link>
      </div>
    </header>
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
function buildFilterOptions(data: DashboardData) {
  const selectable = (items: { id: string; label: string }[]) =>
    items.map(({ id, label }) => ({ id, label }));
  return {
    entity: selectable(data.options.entity),
    project: selectable(data.options.project),
    claimType: selectable(data.options.claimType),
    status: selectable(data.options.status),
    party: selectable(data.options.party),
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
    <table className="text-ink w-full text-xs leading-tight">
      <caption className="text-ink text-left text-xs font-semibold">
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

/** Entity rows ranked by claim count, each linking by canonical entity id. */
function EntityRanking({
  hrefFor,
  items,
}: {
  hrefFor: (item: DistributionItem) => string;
  items: DistributionItem[];
}) {
  if (items.length === 0) {
    return (
      <p className="text-muted-ink py-4 text-center text-xs">No data yet.</p>
    );
  }
  const max = Math.max(1, ...items.map((item) => item.count));

  return (
    <ol aria-label="Claims by entity, ranked" className="mt-2 space-y-2">
      {items.map((item, index) => (
        <li className="min-w-0" key={item.id}>
          <Link
            aria-label={`${item.label}: ${item.count} claims. Filter the register.`}
            className={`${focusClasses} hover:bg-brand-soft/60 block rounded-md px-1 py-0.5 transition`}
            href={hrefFor(item)}
          >
            <span className="flex items-baseline gap-2">
              <span className="w-4 shrink-0 text-[10px] font-semibold text-stone-400 tabular-nums">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span
                className="text-ink min-w-0 flex-1 truncate text-xs font-medium"
                title={item.label}
              >
                {item.label}
              </span>
              <span className="text-ink shrink-0 text-xs font-semibold tabular-nums">
                {item.count.toLocaleString("en-IN")}
              </span>
            </span>
            <span className="mt-1 ml-6 flex items-center gap-2">
              <span
                aria-hidden="true"
                className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-100"
              >
                <span
                  className="bg-brand block h-full rounded-full"
                  style={{ width: `${(item.count / max) * 100}%` }}
                />
              </span>
              <span className="text-muted-ink w-20 shrink-0 text-right text-[11px] tabular-nums">
                {formatRupeesAsCrore(BigInt(item.amount))}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

/** One compact panel: ranked entities on the left, claim-type mix on the right. */
function EntityClaimPanel({
  claimTypeHrefFor,
  claimTypes,
  entities,
  entityHrefFor,
}: {
  claimTypeHrefFor: (item: DistributionItem) => string;
  claimTypes: DistributionItem[];
  entities: DistributionItem[];
  entityHrefFor: (item: DistributionItem) => string;
}) {
  return (
    <div className="grid min-w-0 gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="min-w-0">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-ink text-xs font-semibold">Entity (SPV)</h3>
          <span className="text-muted-ink text-[11px]">by claim count</span>
        </div>
        <EntityRanking hrefFor={entityHrefFor} items={entities} />
      </div>
      <div className="border-line min-w-0 lg:border-l lg:pl-3" id="share">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-ink flex items-center gap-1.5 text-xs font-semibold">
            <ChartPie aria-hidden="true" className="text-brand" size={13} />
            Claim mix
          </h3>
          <span className="text-muted-ink text-[11px]">by claimed amount</span>
        </div>
        <ClaimTypeDonut hrefFor={claimTypeHrefFor} items={claimTypes} />
      </div>
    </div>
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
      <p className="text-muted-ink py-4 text-center text-xs">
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
  const fontSize = visible.length > 6 ? 6.5 : 8.5;
  const centerAmount = formatRupeesAsCrore(total);
  const centerFontSize =
    centerAmount.length > 14 ? 6.5 : centerAmount.length > 11 ? 7.5 : 8.5;

  return (
    <figure className="mt-2 flex min-w-0 items-center gap-3">
      <svg
        aria-labelledby="claim-type-title claim-type-desc"
        className="size-28 shrink-0"
        role="img"
        viewBox="0 0 120 120"
      >
        <title id="claim-type-title">Claim type share of claimed amount</title>
        <desc id="claim-type-desc">
          Donut chart of the percentage of claimed amount per claim type. Each
          segment shows its percentage on the ring; exact values are in the
          screen-reader table and the adjacent legend.
        </desc>
        <circle
          cx="60"
          cy="60"
          fill="none"
          r={radius}
          stroke="#e4e8e2"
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
              className="focus-visible:outline-none focus-visible:[&>circle]:stroke-white"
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
          fontSize="8"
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
      <ul className="min-w-0 flex-1 space-y-1">
        {visible.map((item, index) => {
          const share = shares[index] ?? 0;
          const percent = share < 0.5 ? "<1%" : `${Math.round(share)}%`;
          return (
            <li
              className="flex min-w-0 items-center gap-1.5 text-[11px]"
              key={item.id}
            >
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-[2px]"
                style={{
                  backgroundColor: SHARE_COLORS[index % SHARE_COLORS.length],
                }}
              />
              {item.id === "other" ? (
                <span
                  className="text-muted-ink min-w-0 flex-1 truncate"
                  title={item.label}
                >
                  {item.label}
                </span>
              ) : (
                <Link
                  className="text-ink hover:text-brand-strong min-w-0 flex-1 truncate transition-colors"
                  href={hrefFor(item)}
                  title={`${item.label}: ${formatRupeesAsCrore(item.amountBig)}`}
                >
                  {item.label}
                </Link>
              )}
              <span className="text-ink shrink-0 font-semibold tabular-nums">
                {percent}
              </span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
