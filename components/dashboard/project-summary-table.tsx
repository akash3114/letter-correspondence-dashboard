import type { ProjectSummaryClaim, ProjectSummaryItem } from "@/lib/analytics";
import { formatRupeesAsCrore } from "@/lib/money";

/** Compact crore readout for the dense summary table. */
function crore(value: string): string {
  return formatRupeesAsCrore(BigInt(value)).replace(" crore", "cr");
}

function fullCrore(value: string): string {
  return formatRupeesAsCrore(BigInt(value));
}

export function ProjectSummaryTable({
  items,
}: {
  items: ProjectSummaryItem[];
}) {
  if (items.length === 0) {
    return (
      <p className="text-muted-ink px-4 py-6 text-center text-xs">
        No projects match these filters.
      </p>
    );
  }

  return (
    <div className="min-w-0 overflow-hidden">
      <table className="text-ink w-full table-fixed text-[10px] leading-4 sm:text-xs">
        <caption className="sr-only">
          Project summary: claims, claimed, approved, rejected, received and
          balance by project. Balance is approved less received, not below zero.
        </caption>
        <thead>
          <tr className="border-line/70 text-muted-ink border-b text-[8px] font-medium sm:text-[10px]">
            <th className="w-[25%] px-2 py-1.5 text-left" scope="col">
              Project
            </th>
            <th className="w-[8%] px-1 py-1.5 text-right" scope="col">
              Claims
            </th>
            <th className="w-[13%] px-1 py-1.5 text-right" scope="col">
              Claimed
            </th>
            <th className="w-[14%] px-1 py-1.5 text-right" scope="col">
              Approved
            </th>
            <th className="w-[11%] px-1 py-1.5 text-right" scope="col">
              Rejected
            </th>
            <th className="w-[13%] px-1 py-1.5 text-right" scope="col">
              Received
            </th>
            <th className="w-[16%] px-2 py-1.5 text-right" scope="col">
              Balance
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr
              className="border-line/70 hover:bg-brand-soft/40 border-b last:border-b-0"
              key={item.id}
            >
              <th
                className="max-w-0 px-2 py-1.5 text-left font-medium"
                scope="row"
              >
                <span className="text-ink block truncate text-[10px] font-semibold sm:text-[11px]">
                  {item.code}
                </span>
                <span
                  className="text-muted-ink block truncate text-[9px] sm:text-[10px]"
                  title={item.label}
                >
                  {item.label}
                </span>
              </th>
              <td className="px-1 py-1.5 text-right tabular-nums">
                {item.claims.toLocaleString("en-IN")}
              </td>
              {(
                [
                  ["claimed", item.claimed],
                  ["approved", item.approved],
                  ["rejected", item.rejected],
                  ["received", item.received],
                ] as const
              ).map(([key, value]) => (
                <td
                  className="px-1 py-1.5 text-right whitespace-nowrap tabular-nums"
                  key={key}
                  title={fullCrore(value)}
                >
                  {crore(value)}
                </td>
              ))}
              <td
                className="text-brand-strong px-2 py-1.5 text-right font-semibold whitespace-nowrap tabular-nums"
                title={fullCrore(item.balance)}
              >
                {crore(item.balance)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Individual claims beneath the project aggregates. The desktop table keeps all
 * eight columns visible with table-fixed percentages; phones switch to stacked
 * cards so every field is readable without a horizontal scroller.
 */
export function ProjectClaimTable({
  claims,
}: {
  claims: ProjectSummaryClaim[];
}) {
  if (claims.length === 0) {
    return (
      <p className="text-muted-ink px-4 py-6 text-center text-xs">
        No individual claims match these filters.
      </p>
    );
  }

  return (
    <>
      <div className="hidden min-w-0 overflow-hidden sm:block">
        <table className="text-ink w-full table-fixed text-[11px] leading-4">
          <caption className="sr-only">
            Individual claims: project, claim number, description, claimed,
            approved, rejected, received and balance. Balance is approved less
            received, not below zero.
          </caption>
          <thead>
            <tr className="border-line/70 text-muted-ink border-b text-[9px] font-medium">
              <th className="w-[16%] px-2 py-1.5 text-left" scope="col">
                Project
              </th>
              <th className="w-[12%] px-1 py-1.5 text-left" scope="col">
                Claim number
              </th>
              <th className="w-[24%] px-1 py-1.5 text-left" scope="col">
                Description
              </th>
              <th className="w-[9%] px-1 py-1.5 text-right" scope="col">
                Claimed
              </th>
              <th className="w-[9%] px-1 py-1.5 text-right" scope="col">
                Approved
              </th>
              <th className="w-[9%] px-1 py-1.5 text-right" scope="col">
                Rejected
              </th>
              <th className="w-[10%] px-1 py-1.5 text-right" scope="col">
                Received
              </th>
              <th className="w-[11%] px-2 py-1.5 text-right" scope="col">
                Balance
              </th>
            </tr>
          </thead>
          <tbody>
            {claims.map((claim) => (
              <tr
                className="border-line/70 hover:bg-brand-soft/40 border-b last:border-b-0"
                key={claim.id}
              >
                <th
                  className="max-w-0 px-2 py-1.5 text-left font-medium"
                  scope="row"
                >
                  <span className="text-ink block truncate text-[10px] font-semibold">
                    {claim.projectCode}
                  </span>
                  <span
                    className="text-muted-ink block truncate text-[9px]"
                    title={claim.project}
                  >
                    {claim.project}
                  </span>
                </th>
                <td className="px-1 py-1.5 whitespace-nowrap">
                  {claim.number}
                </td>
                <td className="max-w-0 px-1 py-1.5">
                  <span
                    className="block truncate text-[10px]"
                    title={claim.description}
                  >
                    {claim.description}
                  </span>
                </td>
                {(
                  [
                    ["claimed", claim.claimed],
                    ["approved", claim.approved],
                    ["rejected", claim.rejected],
                    ["received", claim.received],
                  ] as const
                ).map(([key, value]) => (
                  <td
                    className="px-1 py-1.5 text-right whitespace-nowrap tabular-nums"
                    key={key}
                    title={fullCrore(value)}
                  >
                    {crore(value)}
                  </td>
                ))}
                <td
                  className="text-brand-strong px-2 py-1.5 text-right font-semibold whitespace-nowrap tabular-nums"
                  title={fullCrore(claim.balance)}
                >
                  {crore(claim.balance)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="divide-line/70 divide-y sm:hidden">
        {claims.map((claim) => (
          <li className="min-w-0 px-3 py-2.5" key={claim.id}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-ink block truncate text-[11px] font-semibold">
                  {claim.projectCode}
                </span>
                <span
                  className="text-muted-ink block truncate text-[10px]"
                  title={claim.project}
                >
                  {claim.project}
                </span>
              </div>
              <span className="text-muted-ink shrink-0 text-[10px] font-semibold whitespace-nowrap tabular-nums">
                {claim.number}
              </span>
            </div>
            <p className="text-ink mt-1 text-[11px] leading-4 text-pretty">
              {claim.description}
            </p>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
              {(
                [
                  ["Claimed", claim.claimed],
                  ["Approved", claim.approved],
                  ["Rejected", claim.rejected],
                  ["Received", claim.received],
                  ["Balance", claim.balance],
                ] as const
              ).map(([label, value]) => (
                <div
                  className="flex items-baseline justify-between gap-2"
                  key={label}
                >
                  <dt className="text-muted-ink">{label}</dt>
                  <dd className="text-ink font-semibold tabular-nums">
                    {crore(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
