import { scopeWhere } from "@/lib/authz";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/matters";
import { getAvailableActions, type WorkflowSubject } from "@/lib/workflow";
import {
  resolveExecutingWorkflowVersion,
  workflowRoutingFromSnapshot,
} from "@/lib/workflow-config";
import {
  evaluateJoin,
  evaluateStageDecisions,
  routingInboundRoutes,
  routingStageById,
} from "@/lib/workflow-routing";
import { plainActionLabel } from "@/lib/workflow-usability";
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
      workflowConfigVersionId: true,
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
    workflowConfigVersionId: matter.workflowConfigVersionId,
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

  const instance = await db.workflowInstance.findUnique({
    where: { matterId },
    include: {
      tokens: { orderBy: { createdAt: "asc" } },
      decisions: true,
      events: { orderBy: { at: "desc" }, take: 12 },
    },
  });
  // Match the runtime precedence: the instance pin wins, then the matter pin,
  // then the latest published version. The panel must describe the workflow
  // that is actually executing, not a newer or older snapshot.
  const executingVersionId = resolveExecutingWorkflowVersion({
    instanceVersionId: instance?.configVersionId,
    matterVersionId: matter.workflowConfigVersionId,
  });
  let configRow = executingVersionId
    ? await db.workflowConfigVersion.findFirst({
        where: { id: executingVersionId, status: "PUBLISHED" },
        select: { id: true, version: true, snapshot: true },
      })
    : null;
  if (!configRow) {
    configRow = await db.workflowConfigVersion.findFirst({
      where: { status: "PUBLISHED" },
      orderBy: { version: "desc" },
      select: { id: true, version: true, snapshot: true },
    });
  }
  const pinnedVersion =
    matter.workflowConfigVersionId &&
    matter.workflowConfigVersionId !== configRow?.id
      ? await db.workflowConfigVersion.findFirst({
          where: { id: matter.workflowConfigVersionId },
          select: { version: true },
        })
      : null;
  const usedFallback =
    Boolean(executingVersionId) && configRow?.id !== executingVersionId;
  const routing = configRow
    ? workflowRoutingFromSnapshot(configRow.snapshot)
    : null;
  const stageName = (stageId: string) =>
    routing
      ? (routingStageById(routing, stageId)?.name ?? "Removed step")
      : "Removed step";
  const plainTokenStatus = (status: string) =>
    status === "ACTIVE"
      ? "waiting for action"
      : status === "WAITING"
        ? "queued"
        : status === "COMPLETED"
          ? "done"
          : "closed";
  const plainRoutingEvent = (action: string) =>
    action === "stage_entered"
      ? "A step started"
      : action === "stage_completed"
        ? "A step was completed"
        : action === "branch_activated"
          ? "A waiting path started"
          : action === "join_arrived"
            ? "A path reached the meeting point"
            : action === "split_entered"
              ? "A decision started"
              : action === "decision"
                ? "An approval was recorded"
                : action === "migrated"
                  ? "The workflow was updated"
                  : "The workflow changed";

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
          Approval — {matter.status.name}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          {matter.status.category === "CLOSED"
            ? "This claim is closed. You can ask to reopen it."
            : "What you can do now. Remarks and documents are checked on the server."}
        </p>
        {configRow && (
          <p className="mt-2 text-xs text-slate-500">
            Following the workflow published as version {configRow.version}.
            {pinnedVersion
              ? ` This claim was saved on version ${pinnedVersion.version}; it is now following version ${configRow.version}.`
              : ""}
            {usedFallback
              ? " The version this claim was following is no longer available, so the latest live version is shown."
              : ""}
          </p>
        )}
        {actions.length > 0 ? (
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {actions.map((action) => (
              <WorkflowTransitionForm
                actionKey={action.actionKey}
                approvalProgress={action.approvalProgress}
                assigneeMode={action.assigneeMode}
                closureDocuments={closureDocuments}
                key={`${action.actionKey}-${action.taskId ?? action.stageId ?? action.label}`}
                label={action.label}
                matterId={matter.id}
                requiresClosureDocument={action.requiresClosureDocument}
                requiresSupportingDocument={action.requiresSupportingDocument}
                requiresRemarks={action.requiresRemarks}
                stageId={action.stageId}
                stageName={action.stageName}
                supportingDocuments={supportingDocuments}
                taskId={action.taskId}
              />
            ))}
          </div>
        ) : (
          <p className="mt-4 text-sm text-slate-500">
            No workflow actions are available to you for this claim.
          </p>
        )}
      </div>

      {routing && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <h2 className="border-b border-slate-200 px-6 py-4 text-base font-semibold text-slate-900">
            Where this claim is waiting
          </h2>
          {!instance ? (
            <p className="px-6 py-5 text-sm text-slate-500">
              No step has started yet. It starts when someone acts on the claim.
            </p>
          ) : (
            <div className="space-y-4 px-6 py-5">
              <div>
                <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Current steps
                </h3>
                {instance.tokens.filter(
                  (token) =>
                    token.status === "ACTIVE" || token.status === "WAITING",
                ).length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">
                    Nothing is waiting right now. The workflow is{" "}
                    {instance.status === "COMPLETED"
                      ? "finished"
                      : "between steps"}
                    .
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {instance.tokens
                      .filter(
                        (token) =>
                          token.status === "ACTIVE" ||
                          token.status === "WAITING",
                      )
                      .map((token) => {
                        const stage = routingStageById(routing, token.stageId);
                        const decisions = instance.decisions.filter(
                          (decision) => decision.tokenId === token.id,
                        );
                        const evaluation =
                          stage?.kind === "TASK"
                            ? evaluateStageDecisions(
                                stage,
                                decisions.map((decision) => ({
                                  userId: decision.userId,
                                  assigneeId: decision.assigneeId,
                                })),
                              )
                            : null;
                        return (
                          <li
                            className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                            key={token.id}
                          >
                            <span className="font-medium text-slate-900">
                              {stage?.name ?? "Removed step"}
                            </span>{" "}
                            <span className="text-slate-500">
                              · {plainTokenStatus(token.status)}
                            </span>
                            {evaluation ? (
                              <p className="mt-1 text-xs text-slate-600">
                                {stage?.assigneeMode === "SEQUENTIAL"
                                  ? `Step ${Math.min(
                                      evaluation.sequenceIndex + 1,
                                      evaluation.required,
                                    )} of ${evaluation.required}`
                                  : `${evaluation.approvedCount} of ${evaluation.required} approvals`}
                                {evaluation.remaining > 0
                                  ? ` · ${evaluation.remaining} still needed`
                                  : " · ready to complete"}
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                  </ul>
                )}
              </div>

              {routing.stages.filter((stage) => stage.kind === "JOIN").length >
                0 && (
                <div>
                  <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    Waiting for paths
                  </h3>
                  <ul className="mt-2 space-y-1 text-sm text-slate-700">
                    {routing.stages
                      .filter((stage) => stage.kind === "JOIN")
                      .map((stage) => {
                        const inbound = routingInboundRoutes(routing, stage.id);
                        const arrived = instance.tokens
                          .filter(
                            (token) =>
                              token.stageId === stage.id &&
                              token.status === "COMPLETED",
                          )
                          .map((token) => token.viaRouteId)
                          .filter((value): value is string => Boolean(value));
                        const evaluation = evaluateJoin(
                          stage.joinMode ?? "ALL",
                          stage.quorum,
                          inbound.map((route) => route.id),
                          arrived,
                        );
                        return (
                          <li key={stage.id}>
                            <span className="font-medium">{stage.name}</span>:{" "}
                            {evaluation.arrived} of {evaluation.required} needed
                            ·{" "}
                            {evaluation.satisfied
                              ? "ready to continue"
                              : `${evaluation.remaining} still needed`}
                          </li>
                        );
                      })}
                  </ul>
                </div>
              )}

              <div>
                <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Recent activity
                </h3>
                {instance.events.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">
                    No path activity recorded yet.
                  </p>
                ) : (
                  <ol className="mt-2 space-y-1 text-xs text-slate-600">
                    {instance.events.map((event) => (
                      <li key={event.id}>
                        {plainRoutingEvent(event.action)}
                        {event.stageId ? ` · ${stageName(event.stageId)}` : ""}
                        {" · "}
                        <time dateTime={event.at.toISOString()}>
                          {istTimeFormatter.format(event.at)}
                        </time>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <h2 className="border-b border-slate-200 px-6 py-4 text-base font-semibold text-slate-900">
          Approval history
        </h2>
        {history.length === 0 ? (
          <p className="px-6 py-5 text-sm text-slate-500">
            No approvals have been recorded yet.
          </p>
        ) : (
          <ol className="divide-y divide-slate-100">
            {history.map((event) => (
              <li className="px-6 py-4 text-sm" key={event.id}>
                <p className="font-medium text-slate-900">
                  {event.fromStatusName} → {event.toStatusName}
                  <span className="ml-2 font-normal text-slate-500">
                    ({plainActionLabel(event.actionKey)})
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
