import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowDownLeft, ArrowUpRight, FileText, Plus } from "lucide-react";
import { StatusBadge } from "@/components/matters/status-badge";
import {
  PageHeader,
  PageLoading,
  primaryButtonClasses,
  secondaryButtonClasses,
} from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { formatDate, formatFileSize } from "@/lib/format";
import { getMatterDetail, type MatterDetail } from "@/lib/matters";
import { formatRupeesAsCrore } from "@/lib/money";

export default function MatterPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <MatterView params={params} />
    </Suspense>
  );
}

async function MatterView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const matter = await getMatterDetail(user, id);

  if (!matter) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        actions={
          <>
            <Link className={secondaryButtonClasses} href="/claims">
              All claims
            </Link>
            <Link
              className={primaryButtonClasses}
              href={`/claims/${matter.id}/letters/new`}
            >
              <Plus aria-hidden="true" size={16} />
              Add letter
            </Link>
          </>
        }
        description={matter.subject}
        eyebrow={
          <>
            {matter.project.code} · {matter.claimType.name}
          </>
        }
        title={
          <span className="flex flex-wrap items-center gap-3">
            {matter.number}
            <StatusBadge
              category={matter.status.category}
              name={matter.status.name}
            />
          </span>
        }
      />

      <MatterSummary matter={matter} />
      <LetterChain matter={matter} />
    </div>
  );
}

function MatterSummary({ matter }: { matter: MatterDetail }) {
  const facts = [
    ["Project", `${matter.project.code} — ${matter.project.name}`],
    ["Entity", matter.entity.code],
    ["Raised by", matter.raisedBy.name],
    ["Raised against", matter.raisedAgainst.name],
    ["Initial claim", formatRupeesAsCrore(matter.initialClaimedAmount)],
    ["Current claim", formatRupeesAsCrore(matter.currentClaimedAmount)],
    ["Approved", formatRupeesAsCrore(matter.approvedAmount)],
    ["Ageing from", formatDate(matter.ageingStartDate)],
  ] as const;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm">
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">
              {label}
            </dt>
            <dd className="mt-1 text-sm text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      {(matter.description || matter.remarks) && (
        <div className="mt-5 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
          {matter.description && (
            <div>
              <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">
                Description
              </p>
              <p className="mt-1 text-sm whitespace-pre-line text-slate-700">
                {matter.description}
              </p>
            </div>
          )}
          {matter.remarks && (
            <div>
              <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">
                Remarks
              </p>
              <p className="mt-1 text-sm whitespace-pre-line text-slate-700">
                {matter.remarks}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function LetterChain({ matter }: { matter: MatterDetail }) {
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-slate-900">
        Letters ({matter.correspondence.length})
      </h2>
      <ol className="space-y-3">
        {matter.correspondence.map((letter) => {
          const letterTypes = [
            ...new Set(
              letter.documents.map((document) => document.documentType.name),
            ),
          ];
          const isIncoming = letter.direction === "INCOMING";
          const DirectionIcon = isIncoming ? ArrowDownLeft : ArrowUpRight;

          return (
            <li
              className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm"
              id={`letter-${letter.id}`}
              key={letter.id}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={
                        isIncoming
                          ? "inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 font-medium text-sky-800 ring-1 ring-sky-200"
                          : "inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-800 ring-1 ring-violet-200"
                      }
                    >
                      <DirectionIcon aria-hidden="true" size={12} />
                      {isIncoming ? "Incoming" : "Outgoing"}
                    </span>
                    {letterTypes.map((type) => (
                      <span
                        className="rounded-full bg-teal-50 px-2 py-0.5 font-medium text-teal-800 ring-1 ring-teal-200"
                        key={type}
                      >
                        {type}
                      </span>
                    ))}
                    <span className="text-slate-500">
                      {formatDate(letter.letterDate)}
                    </span>
                  </div>
                  <p className="mt-2 font-mono text-sm font-semibold text-slate-900">
                    {letter.referenceNo}
                  </p>
                  <p className="mt-1 text-sm text-slate-800">
                    {letter.subject}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {letter.fromParty.name} → {letter.toParty.name} ·{" "}
                    {isIncoming ? "received" : "sent"}{" "}
                    {formatDate(letter.receivedSentDate)}
                  </p>
                </div>
                {letter.statedAmount !== null && (
                  <p className="text-sm font-medium text-slate-900 tabular-nums">
                    {formatRupeesAsCrore(letter.statedAmount)}
                  </p>
                )}
              </div>

              {letter.summary && (
                <p className="mt-3 text-sm whitespace-pre-line text-slate-700">
                  {letter.summary}
                </p>
              )}

              {letter.references.length > 0 && (
                <p className="mt-3 text-xs text-slate-600">
                  Refers to:{" "}
                  {letter.references.map(({ referencedCorrespondence }, i) => (
                    <span key={referencedCorrespondence.id}>
                      {i > 0 && ", "}
                      <a
                        className="font-mono text-teal-800 hover:underline"
                        href={`#letter-${referencedCorrespondence.id}`}
                      >
                        {referencedCorrespondence.referenceNo}
                      </a>
                    </span>
                  ))}
                </p>
              )}

              {letter.documents.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {letter.documents.map((document) => (
                    <li key={document.id}>
                      {document.scanStatus === "CLEAN" ? (
                        <a
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 hover:border-teal-300 hover:bg-teal-50"
                          href={`/api/documents/${document.id}/download`}
                        >
                          <FileText aria-hidden="true" size={14} />
                          {document.originalName}
                          <span className="text-slate-400">
                            {formatFileSize(document.sizeBytes)}
                          </span>
                        </a>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700">
                          <FileText aria-hidden="true" size={14} />
                          {document.originalName} — unavailable (
                          {document.scanStatus.toLowerCase()})
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
