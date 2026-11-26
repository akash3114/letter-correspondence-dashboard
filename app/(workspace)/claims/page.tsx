import Link from "next/link";
import { Suspense } from "react";
import { Plus } from "lucide-react";
import {
  PageHeader,
  PageLoading,
  primaryButtonClasses,
} from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { StatusBadge } from "@/components/matters/status-badge";
import { formatDate } from "@/lib/format";
import { listMatters } from "@/lib/matters";
import { formatRupeesAsCrore } from "@/lib/money";

export default function ClaimsPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        actions={
          <Link className={primaryButtonClasses} href="/claims/new">
            <Plus aria-hidden="true" size={16} />
            New claim
          </Link>
        }
        description="Every claim, notice and proposal, with its latest letter. Open a claim to see its full chain of letters or add a new one."
        eyebrow="Workspace"
        title="Claims"
      />
      <Suspense fallback={<PageLoading />}>
        <ClaimsTable />
      </Suspense>
    </div>
  );
}

async function ClaimsTable() {
  const user = await requireUser();
  const matters = await listMatters(user);

  if (matters.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <p className="text-sm font-medium text-slate-900">No claims yet</p>
        <p className="mt-1 text-sm text-slate-500">
          Create the first claim together with the letter that started it.
        </p>
        <Link className={`${primaryButtonClasses} mt-5`} href="/claims/new">
          <Plus aria-hidden="true" size={16} />
          New claim
        </Link>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full min-w-[56rem] text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
          <tr>
            <th className="px-4 py-3" scope="col">
              Claim no.
            </th>
            <th className="px-4 py-3" scope="col">
              Subject
            </th>
            <th className="px-4 py-3" scope="col">
              Claim type
            </th>
            <th className="px-4 py-3 text-right" scope="col">
              Claimed
            </th>
            <th className="px-4 py-3" scope="col">
              Latest letter
            </th>
            <th className="px-4 py-3 text-right" scope="col">
              Letters
            </th>
            <th className="px-4 py-3" scope="col">
              Status
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {matters.map((matter) => (
            <tr className="hover:bg-slate-50/70" key={matter.id}>
              <td className="px-4 py-3 font-medium whitespace-nowrap">
                <Link
                  className="text-teal-800 hover:underline"
                  href={`/claims/${matter.id}`}
                >
                  {matter.number}
                </Link>
              </td>
              <td className="max-w-md px-4 py-3 text-slate-800">
                <span className="line-clamp-2">{matter.subject}</span>
              </td>
              <td className="px-4 py-3 text-slate-600">
                {matter.claimType.name}
              </td>
              <td className="px-4 py-3 text-right whitespace-nowrap text-slate-800 tabular-nums">
                {formatRupeesAsCrore(matter.currentClaimedAmount)}
              </td>
              <td className="px-4 py-3 text-slate-600">
                {matter.latestCorrespondence ? (
                  <>
                    <span className="block font-medium text-slate-800">
                      {matter.latestCorrespondence.referenceNo}
                    </span>
                    <span className="text-xs">
                      {formatDate(matter.latestCorrespondence.letterDate)}
                    </span>
                  </>
                ) : (
                  "—"
                )}
              </td>
              <td className="px-4 py-3 text-right text-slate-600 tabular-nums">
                {matter._count.correspondence}
              </td>
              <td className="px-4 py-3">
                <StatusBadge
                  category={matter.status.category}
                  name={matter.status.name}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
