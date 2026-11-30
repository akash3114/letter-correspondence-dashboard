import { scopeWhere } from "@/lib/authz";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/matters";
import { getAvailableActions, type WorkflowSubject } from "@/lib/workflow";
import { WorkflowTransitionForm } from "@/components/workflow/workflow-transition-form";

const istTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

/**
 * Async Server Component. Consumers under `cacheComponents` should render it
 * inside a <Suspense> boundary because it performs dynamic, scoped DB reads.
 */
export async function WorkflowPanel({ matterId }: { matterId: string }) {
  const user = await requireUser();
  if (!isUuid(matterId)) return null;

  const { db } = await import("@/lib/db");
  const matter = await db.matter.findFirst({
    where: { AND: [{ id: matterId }, scopeWhere(user, "view")] },
    select: {
      id: true,
      statusId: true,
      entityId: true,
      projectId: true,
      claimTypeId: true,
      closedAt: true,
      status: { select: { name: true, category: true } },
    },
  });
  if (!matter) return null;

  const subject: WorkflowSubject = {
    id: matter.id,
    statusId: matter.statusId,
    entityId: matter.entityId,
    projectId: matter.projectId,
    claimTypeId: matter.claimTypeId,
    statusCategory: matter.status.category,
    closedAt: matter.closedAt,
  };

  const [actions, documents, supportDocuments, history] = await Promise.all([
    getAvailableActions(user, subject),
    db.document.findMany({
      where: {
        correspondence: { matterId },
        documentType: { isClosureDocument: true },
      },
      orderBy: { uploadedAt: "desc" },
      select: { id: true, originalName: true },
    }),
    db.document.findMany({
      where: {
        correspondence: { matterId },
        scanStatus: "CLEAN",
      },
      orderBy: { uploadedAt: "desc" },
      select: { id: true, originalName: true },
    }),
    db.workflowEvent.findMany({
      where: { matterId },
      orderBy: [{ at: "desc" }, { id: "desc" }],
      select: {
        id: true,
        at: true,
        actionKey: true,
        fromStatusName: true,
        toStatusName: true,
        remarks: true,
        user: { select: { displayName: true } },
      },
    }),
  ]);

  const closureDocuments = documents.map((document) => ({
    id: document.id,
    label: document.originalName,
  }));
  const supportingDocuments = supportDocuments.map((document) => ({
    id: document.id,
    label: document.originalName,
  }));

  return (
    <section aria-labelledby="workflow-heading" className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm">
        <h2
          className="text-base font-semibold text-slate-900"
          id="workflow-heading"
        >
          Workflow — {matter.status.name}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          {matter.status.category === "CLOSED"
            ? "This claim is closed. Only a reopen action is available."
            : "Choose an allowed action below. Remarks and documents are checked on the server."}
        </p>
        {actions.length > 0 ? (
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {actions.map((action) => (
              <WorkflowTransitionForm
                actionKey={action.actionKey}
                closureDocuments={closureDocuments}
                key={`${action.actionKey}-${action.label}`}
                label={action.label}
                matterId={matter.id}
                requiresClosureDocument={action.requiresClosureDocument}
                requiresSupportingDocument={action.requiresSupportingDocument}
                requiresRemarks={action.requiresRemarks}
                supportingDocuments={supportingDocuments}
              />
            ))}
          </div>
        ) : (
          <p className="mt-4 text-sm text-slate-500">
            No workflow actions are available to you for this claim.
          </p>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <h2 className="border-b border-slate-200 px-6 py-4 text-base font-semibold text-slate-900">
          Workflow history
        </h2>
        {history.length === 0 ? (
          <p className="px-6 py-5 text-sm text-slate-500">
            No transitions have been recorded yet.
          </p>
        ) : (
          <ol className="divide-y divide-slate-100">
            {history.map((event) => (
              <li className="px-6 py-4 text-sm" key={event.id}>
                <p className="font-medium text-slate-900">
                  {event.fromStatusName} → {event.toStatusName}
                  <span className="ml-2 font-normal text-slate-500">
                    ({event.actionKey})
                  </span>
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {event.user?.displayName ?? "Unknown user"} ·{" "}
                  <time dateTime={event.at.toISOString()}>
                    {istTimeFormatter.format(event.at)}
                  </time>{" "}
                  IST
                </p>
                {event.remarks && (
                  <p className="mt-2 whitespace-pre-line text-slate-700">
                    {event.remarks}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
