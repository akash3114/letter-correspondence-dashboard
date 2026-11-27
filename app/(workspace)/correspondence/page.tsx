import Link from "next/link";
import { Suspense } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { PageHeader, PageLoading } from "@/components/page-header";
import { StatusBadge } from "@/components/matters/status-badge";
import { requireUser } from "@/lib/auth";
import { scopeWhere } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { formatRupeesAsCrore } from "@/lib/money";
import type { SearchParams } from "@/lib/matters";

export default function CorrespondencePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        description="Incoming and outgoing letters across every claim you can view, newest first."
        eyebrow="Workspace"
        title="Correspondence"
      />
      <Suspense fallback={<PageLoading />}>
        <CorrespondenceList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function CorrespondenceList({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const query = await searchParams;
  const user = await requireUser();
  const rawQuery = Array.isArray(query.q) ? query.q[0] : (query.q ?? "");
  const { db } = await import("@/lib/db");
  const letters = await db.correspondence.findMany({
    where: {
      AND: [
        { matter: scopeWhere(user, "view") },
        rawQuery
          ? {
              OR: [
                { referenceNo: { contains: rawQuery, mode: "insensitive" } },
                { subject: { contains: rawQuery, mode: "insensitive" } },
              ],
            }
          : {},
      ],
    },
    orderBy: [{ letterDate: "desc" }, { createdAt: "desc" }],
    take: 200,
    select: {
      id: true,
      direction: true,
      referenceNo: true,
      letterDate: true,
      subject: true,
      statedAmount: true,
      fromParty: { select: { name: true } },
      toParty: { select: { name: true } },
      _count: { select: { documents: true } },
      matter: {
        select: {
          id: true,
          number: true,
          status: { select: { name: true, category: true } },
        },
      },
    },
  });

  return (
    <div className="space-y-4">
      <form
        action="/correspondence"
        className="flex flex-wrap gap-3"
        method="get"
      >
        <label className="flex-1 text-sm text-slate-700" htmlFor="letter-q">
          Search reference or subject
          <input
            className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus-visible:border-teal-700 focus-visible:ring-2 focus-visible:ring-teal-700/15"
            defaultValue={rawQuery}
            id="letter-q"
            name="q"
            placeholder="e.g. NHAI/2026/123"
            type="search"
          />
        </label>
        <button
          className="mt-6 inline-flex h-10 items-center rounded-lg bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800"
          type="submit"
        >
          Search
        </button>
      </form>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table
          aria-label="Correspondence"
          className="w-full min-w-[60rem] text-left text-sm"
        >
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3" scope="col">
                Date
              </th>
              <th className="px-4 py-3" scope="col">
                Direction
              </th>
              <th className="px-4 py-3" scope="col">
                Reference
              </th>
              <th className="px-4 py-3" scope="col">
                Subject
              </th>
              <th className="px-4 py-3" scope="col">
                From → To
              </th>
              <th className="px-4 py-3 text-right" scope="col">
                Stated amount
              </th>
              <th className="px-4 py-3" scope="col">
                Claim
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {letters.map((letter) => {
              const Incoming = letter.direction === "INCOMING";
              const Icon = Incoming ? ArrowDownLeft : ArrowUpRight;
              return (
                <tr className="hover:bg-slate-50/70" key={letter.id}>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                    {formatDate(letter.letterDate)}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <Icon aria-hidden="true" size={13} />
                      {Incoming ? "Incoming" : "Outgoing"}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-800">
                    <Link
                      className="text-teal-800 hover:underline"
                      href={`/claims/${letter.matter.id}?tab=correspondence#letter-${letter.id}`}
                    >
                      {letter.referenceNo}
                    </Link>
                  </td>
                  <td className="max-w-sm px-4 py-3 text-slate-800">
                    <span className="line-clamp-2">{letter.subject}</span>
                    <span className="block text-xs text-slate-500">
                      {letter._count.documents} document
                      {letter._count.documents === 1 ? "" : "s"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {letter.fromParty.name} → {letter.toParty.name}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap text-slate-800 tabular-nums">
                    {letter.statedAmount === null
                      ? "—"
                      : formatRupeesAsCrore(letter.statedAmount)}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      className="text-teal-800 hover:underline"
                      href={`/claims/${letter.matter.id}`}
                    >
                      {letter.matter.number}
                    </Link>
                    <StatusBadge
                      category={letter.matter.status.category}
                      name={letter.matter.status.name}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {letters.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-8 text-center text-sm text-slate-500">
          No letters found in your scope.
        </p>
      )}
    </div>
  );
}
