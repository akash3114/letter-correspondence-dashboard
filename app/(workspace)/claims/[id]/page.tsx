import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowDownLeft, ArrowUpRight, FileText, Plus } from "lucide-react";
import { listAmountRevisions } from "@/lib/amount-revisions";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import {
  parseCorrespondenceFilters,
  type CorrespondenceFilters as CorrespondenceFiltersState,
} from "@/lib/correspondence-filters";
import { formatDate, formatFileSize } from "@/lib/format";
import {
  CLOSED_MATTER_MESSAGE,
  getMatterDetail,
  listMatterAudit,
  listMatterCorrespondence,
  type MatterDetail,
} from "@/lib/matters";
import { formatRupeesAsCrore } from "@/lib/money";
import { AmountRevisionForm } from "@/components/matters/amount-revision-form";
import { CorrespondenceFilters } from "@/components/matters/correspondence-filters";
import { StatusBadge } from "@/components/matters/status-badge";
import {
  PageHeader,
  PageLoading,
  primaryButtonClasses,
  secondaryButtonClasses,
} from "@/components/page-header";
import { WorkflowPanel } from "@/components/workflow/workflow-panel";

const TABS = [
  { key: "timeline", label: "Timeline" },
  { key: "correspondence", label: "Documents" },
  { key: "documents", label: "Attachments" },
  { key: "amounts", label: "Amount history" },
  { key: "workflow", label: "Workflow history" },
  { key: "audit", label: "Audit" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

function isTabKey(value: string): value is TabKey {
  return TABS.some((tab) => tab.key === value);
}

export default function MatterPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <MatterView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function MatterView({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const matter = await getMatterDetail(user, id);

  if (!matter) {
    notFound();
  }

  const canViewAudit = can(user, "view_audit", {
    entityId: matter.entityId,
    projectId: matter.projectId,
    claimTypeId: matter.claimTypeId,
  });
  const tabs = TABS.filter((tab) => tab.key !== "audit" || canViewAudit);
  const rawTab = Array.isArray(query.tab) ? query.tab[0] : query.tab;
  const activeTab: TabKey =
    rawTab && isTabKey(rawTab) && (rawTab !== "audit" || canViewAudit)
      ? rawTab
      : "timeline";
  const correspondenceFilters = parseCorrespondenceFilters(query);
  const closed =
    matter.status.category === "CLOSED" || Boolean(matter.closedAt);
  const rawNotice = Array.isArray(query.notice)
    ? query.notice[0]
    : query.notice;
  const showFutureDateNotice = rawNotice === "future-date";

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        actions={
          <>
            <Link className={secondaryButtonClasses} href="/register">
              All claims
            </Link>
            {!closed && (
              <Link
                className={primaryButtonClasses}
                href={`/claims/${matter.id}/letters/new`}
              >
                <Plus aria-hidden="true" size={16} />
                Add document
              </Link>
            )}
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

      {closed && (
        <div
          className="rounded-xl border border-slate-200 bg-slate-50 px-6 py-4 text-sm text-slate-700"
          role="status"
        >
          {CLOSED_MATTER_MESSAGE}
        </div>
      )}

      {showFutureDateNotice && (
        <div
          className="rounded-xl border border-amber-300 bg-amber-50 px-6 py-4 text-sm text-amber-950"
          role="alert"
        >
          <p className="font-semibold">Saved with a future document date</p>
          <p className="mt-1 text-amber-900">
            One or more document dates are after today. The claim was saved
            under the current future-date policy; please check the document
            dates and correct them if needed.
          </p>
        </div>
      )}

      <MatterSummary matter={matter} />

      <nav aria-label="Claim sections" className="border-b border-slate-200">
        <ul className="flex flex-wrap gap-1">
          {tabs.map((tab) => (
            <li key={tab.key}>
              <Link
                aria-current={activeTab === tab.key ? "page" : undefined}
                className={`inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium ${
                  activeTab === tab.key
                    ? "border-teal-700 text-teal-800"
                    : "border-transparent text-slate-600 hover:text-slate-950"
                }`}
                href={`/claims/${matter.id}?tab=${tab.key}`}
              >
                {tab.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {activeTab === "timeline" && <LetterChain matter={matter} />}
      {activeTab === "correspondence" && (
        <CorrespondenceTable
          filters={correspondenceFilters}
          matterId={matter.id}
          user={user}
        />
      )}
      {activeTab === "documents" && <DocumentsTab matter={matter} />}
      {activeTab === "amounts" && (
        <div className="space-y-5">
          {!closed && <AmountRevisionForm matterId={matter.id} />}
          <Suspense fallback={<PageLoading />}>
            <AmountHistory matterId={matter.id} />
          </Suspense>
        </div>
      )}
      {activeTab === "workflow" && (
        <Suspense fallback={<PageLoading />}>
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900">
              Workflow actions & history
            </h2>
            <WorkflowPanel matterId={matter.id} />
          </section>
        </Suspense>
      )}
      {activeTab === "audit" && canViewAudit && (
        <Suspense fallback={<PageLoading />}>
          <AuditHistory matterId={matter.id} />
        </Suspense>
      )}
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
    ["Rejected", formatRupeesAsCrore(matter.rejectedAmount)],
    ["Settled", formatRupeesAsCrore(matter.settledAmount)],
    ["Priority", matter.priority ?? "—"],
    ["Owner", matter.owner?.displayName ?? "—"],
    ["HO handler", matter.hoHandler?.displayName ?? "—"],
    ["Due date", formatDate(matter.dueDate)],
    ["Ageing from", formatDate(matter.ageingStartDate)],
    ["Version", String(matter.version)],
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
        Timeline · Documents ({matter.correspondence.length})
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
                <DocumentLinks documents={letter.documents} />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

type DocumentForLink = {
  id: string;
  originalName: string;
  sizeBytes: bigint;
  scanStatus: string | null;
};

function DocumentLinks({
  documents,
}: {
  documents: readonly DocumentForLink[];
}) {
  return (
    <ul className="mt-3 flex flex-wrap gap-2">
      {documents.map((document) => (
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
              {(document.scanStatus ?? "PENDING").toLowerCase()})
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

async function CorrespondenceTable({
  filters,
  matterId,
  user,
}: {
  filters: CorrespondenceFiltersState;
  matterId: string;
  user: CurrentUser;
}) {
  const result = await listMatterCorrespondence(user, matterId, filters);

  return (
    <>
      <CorrespondenceFilters
        basePath={`/claims/${matterId}`}
        filters={result.filters}
        fromParties={result.fromParties}
        toParties={result.toParties}
      />
      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <h2 className="sr-only" id="correspondence-table-heading">
          Documents ({result.total})
        </h2>
        <table
          aria-labelledby="correspondence-table-heading"
          className="w-full min-w-[52rem] text-left text-sm"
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
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {result.rows.length === 0 && (
              <tr>
                <td className="px-4 py-8 text-sm text-slate-500" colSpan={6}>
                  No documents to show.
                </td>
              </tr>
            )}
            {result.rows.map((letter) => (
              <tr className="hover:bg-slate-50/70" key={letter.id}>
                <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                  {formatDate(letter.letterDate)}
                </td>
                <td className="px-4 py-3 text-slate-600">{letter.direction}</td>
                <td className="px-4 py-3 font-mono text-slate-800">
                  <a
                    className="text-teal-800 hover:underline"
                    href={`#letter-${letter.id}`}
                  >
                    {letter.referenceNo}
                  </a>
                </td>
                <td className="max-w-sm px-4 py-3 text-slate-800">
                  {letter.subject}
                </td>
                <td className="px-4 py-3 text-slate-600">
                  {letter.fromParty.name} → {letter.toParty.name}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap text-slate-800 tabular-nums">
                  {letter.statedAmount === null
                    ? "—"
                    : formatRupeesAsCrore(letter.statedAmount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function DocumentsTab({ matter }: { matter: MatterDetail }) {
  const correspondence = matter.correspondence;
  const documents = correspondence.flatMap((letter) =>
    letter.documents.map((document) => ({
      ...document,
      letterReference: letter.referenceNo,
    })),
  );

  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-slate-900">
        Attachments ({documents.length})
      </h2>
      {documents.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-8 text-sm text-slate-500">
          No attachments have been added to this claim.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3" scope="col">
                  File
                </th>
                <th className="px-4 py-3" scope="col">
                  Type
                </th>
                <th className="px-4 py-3" scope="col">
                  Document
                </th>
                <th className="px-4 py-3" scope="col">
                  Scan status
                </th>
                <th className="px-4 py-3 text-right" scope="col">
                  Size
                </th>
                <th className="px-4 py-3" scope="col">
                  Download
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {documents.map((document) => (
                <tr className="hover:bg-slate-50/70" key={document.id}>
                  <td className="px-4 py-3 font-medium text-slate-800">
                    {document.originalName}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {document.documentType.name}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600">
                    {document.letterReference}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {document.scanStatus ?? "PENDING"}
                  </td>
                  <td className="px-4 py-3 text-right text-slate-600 tabular-nums">
                    {formatFileSize(document.sizeBytes)}
                  </td>
                  <td className="px-4 py-3">
                    {document.scanStatus === "CLEAN" ? (
                      <a
                        className="text-teal-800 hover:underline"
                        href={`/api/documents/${document.id}/download`}
                      >
                        Download
                      </a>
                    ) : (
                      <span className="text-slate-400">Unavailable</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

async function AmountHistory({ matterId }: { matterId: string }) {
  const user = await requireUser();
  const revisions = await listAmountRevisions(user, matterId);

  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-slate-900">Amount history</h2>
      {revisions.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-8 text-sm text-slate-500">
          No amount revisions have been recorded yet.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3" scope="col">
                  When
                </th>
                <th className="px-4 py-3" scope="col">
                  Field
                </th>
                <th className="px-4 py-3 text-right" scope="col">
                  Old
                </th>
                <th className="px-4 py-3 text-right" scope="col">
                  New
                </th>
                <th className="px-4 py-3" scope="col">
                  Reason
                </th>
                <th className="px-4 py-3" scope="col">
                  By
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {revisions.map((revision) => (
                <tr key={revision.id}>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                    {new Date(revision.at).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    })}
                  </td>
                  <td className="px-4 py-3 text-slate-800">{revision.field}</td>
                  <td className="px-4 py-3 text-right text-slate-600 tabular-nums">
                    {formatRupeesAsCrore(BigInt(revision.oldValue))}
                  </td>
                  <td className="px-4 py-3 text-right text-slate-800 tabular-nums">
                    {formatRupeesAsCrore(BigInt(revision.newValue))}
                  </td>
                  <td className="max-w-xs px-4 py-3 whitespace-pre-line text-slate-700">
                    {revision.reason}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{revision.actor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

async function AuditHistory({ matterId }: { matterId: string }) {
  const user = await requireUser();
  const events = await listMatterAudit(user, matterId);

  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-slate-900">Audit</h2>
      {events.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-8 text-sm text-slate-500">
          No audit events have been recorded for this claim.
        </p>
      ) : (
        <ol className="space-y-2">
          {events.map((event) => (
            <li
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm"
              key={event.id}
            >
              <span className="font-medium text-slate-800">{event.action}</span>
              <span className="text-xs text-slate-500">
                {event.entityType} · {event.actor} ·{" "}
                {new Date(event.at).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
