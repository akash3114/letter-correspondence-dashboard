"use client";

import type { Action } from "@/generated/prisma/browser";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Copy,
  GitBranch,
  Pencil,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import {
  useActionState,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import {
  publishGuidedWorkflow,
  saveWorkflowRoutingDraft,
  type ConfigFormState,
} from "@/app/(workspace)/admin/workflow/actions";
import {
  previewWorkflowPublishAction,
  runWorkflowTestAction,
  type WorkflowPublishPreview,
  type WorkflowTestActionResult,
} from "@/app/(workspace)/admin/workflow/usability-actions";
import {
  primaryButtonClasses,
  secondaryButtonClasses,
} from "@/components/page-header";
import {
  parseWorkflowRouting,
  routingOutboundRoutes,
  routingStageById,
  type RoutingAssignee,
  type RoutingStage,
  type WorkflowRouting,
} from "@/lib/workflow-routing";
import type { WorkflowSimulationEvent } from "@/lib/workflow-simulation";
import {
  WORKFLOW_TEMPLATES,
  addDecision,
  addStep,
  assigneeSummary,
  createRoutingFromTemplate,
  duplicateStep,
  guidedMoments,
  moveStep,
  plainAssigneeLabel,
  plainJoinLabel,
  plainValidationMessages,
  removeStep,
  routingStatuses,
  updateDecision,
  updateFinish,
  updateStart,
  updateStep,
  updateWait,
  workflowPeopleSummary,
  workflowRoutingSignature,
  type WorkflowDesignerOptions,
  type WorkflowStatusOption,
  type WorkflowTemplate,
} from "@/lib/workflow-usability";

export type GuidedWorkflowDesignerProps = {
  initialRouting: WorkflowRouting | null;
  draftVersion: number | null;
  publishedVersion: number | null;
  options: WorkflowDesignerOptions;
  matters: { id: string; label: string; statusCategory: "OPEN" | "CLOSED" }[];
};

type DialogState =
  | {
      type: "step";
      mode: "add" | "edit";
      stage?: RoutingStage;
      afterStageId?: string;
    }
  | {
      type: "decision";
      mode: "add" | "edit";
      splitId?: string;
      afterStageId?: string;
    }
  | { type: "wait"; stage: RoutingStage }
  | { type: "start"; stage: RoutingStage }
  | { type: "finish"; stage: RoutingStage }
  | { type: "template"; template: WorkflowTemplate }
  | { type: "publish"; preview: Extract<WorkflowPublishPreview, { ok: true }> }
  | null;

const fieldClass =
  "mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";
const buttonBase =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:opacity-50";
const iconButton = `${buttonBase} min-w-11 border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;
const pagePrimaryButton = `${primaryButtonClasses} min-h-11`;
const pageSecondaryButton = `${secondaryButtonClasses} min-h-11`;

function statusOptions(
  options: WorkflowDesignerOptions,
): WorkflowStatusOption[] {
  return [...options.statuses].sort(
    (left, right) =>
      Number(right.isInitial) - Number(left.isInitial) ||
      left.label.localeCompare(right.label),
  );
}

function defaultStatus(options: WorkflowDesignerOptions): string | null {
  const open = options.statuses.filter((status) => status.category === "OPEN");
  return (
    open.find((status) => status.isInitial)?.value ??
    open[0]?.value ??
    options.statuses[0]?.value ??
    null
  );
}

function blankAssignee(
  kind: RoutingAssignee["kind"],
  targetId: string,
  index: number,
): RoutingAssignee {
  return {
    id: `assignee-${kind.toLowerCase()}-${Date.now().toString(36)}-${index}`,
    kind,
    systemRoleId: kind === "SYSTEM_ROLE" ? targetId : null,
    customRoleId: kind === "CUSTOM_ROLE" ? targetId : null,
    departmentId: kind === "DEPARTMENT" ? targetId : null,
    userId: kind === "USER" ? targetId : null,
    order: index,
    isActive: true,
  };
}

function firstTarget(
  options: WorkflowDesignerOptions,
  kind: RoutingAssignee["kind"],
) {
  if (kind === "SYSTEM_ROLE") return options.roles[0]?.value ?? "";
  if (kind === "CUSTOM_ROLE") return options.customRoles[0]?.value ?? "";
  if (kind === "DEPARTMENT") return options.departments[0]?.value ?? "";
  return options.users[0]?.value ?? "";
}

export function GuidedWorkflowDesigner({
  initialRouting,
  draftVersion,
  publishedVersion,
  options,
  matters,
}: GuidedWorkflowDesignerProps) {
  const [routing, setRouting] = useState<WorkflowRouting | null>(
    initialRouting,
  );
  const [baseline, setBaseline] = useState(
    initialRouting ? workflowRoutingSignature(initialRouting) : "",
  );
  const [tab, setTab] = useState<"build" | "test">("build");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [live, setLive] = useState("");
  const [checkResults, setCheckResults] = useState<string[] | null>(null);
  const checkHeading = useRef<HTMLHeadingElement>(null);
  const [, saveAction, savePending] = useActionState<ConfigFormState, FormData>(
    async (previous, formData) => {
      const result = await saveWorkflowRoutingDraft(previous, formData);
      setLive(result.message ?? "");
      if (result.message?.toLowerCase().includes("saved")) {
        const raw = formData.get("routing");
        if (typeof raw === "string") {
          const savedRouting = parseWorkflowRouting(JSON.parse(raw));
          if (savedRouting) {
            setBaseline(workflowRoutingSignature(savedRouting));
          }
        }
      }
      return result;
    },
    {},
  );
  const [testResult, setTestResult] = useState<WorkflowTestActionResult | null>(
    null,
  );
  const [testedSignature, setTestedSignature] = useState("");
  const [testClaim, setTestClaim] = useState(matters[0]?.id ?? "");
  const [testActor, setTestActor] = useState("");
  const [testMode, setTestMode] = useState<"new" | "reopen">("new");
  const [testing, startTest] = useTransition();
  const [reviewing, startReview] = useTransition();

  const signature = routing ? workflowRoutingSignature(routing) : "";
  const dirty = routing !== null && signature !== baseline;
  const summary = useMemo(
    () => (routing ? workflowPeopleSummary(routing, options) : []),
    [options, routing],
  );
  const moments = useMemo(
    () => (routing ? guidedMoments(routing, options) : []),
    [options, routing],
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const guardLink = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a[href]");
      const href = anchor?.getAttribute("href");
      if (!href || !href.startsWith("/") || href.startsWith("#")) return;
      if (
        !window.confirm(
          "Leave without saving? Your changes have not been saved.",
        )
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLink, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLink, true);
    };
  }, [dirty]);

  function applyTemplate(template: WorkflowTemplate) {
    setRouting(createRoutingFromTemplate(template.id, options));
    setCheckResults(null);
    setTestResult(null);
    setDialog(null);
    setLive(
      "Template added. Review the steps, then publish when you are ready. Nothing is live yet.",
    );
  }

  function chooseTemplate(template: WorkflowTemplate) {
    if (routing && dirty) {
      setDialog({ type: "template", template });
      return;
    }
    applyTemplate(template);
  }

  function openAddStep(afterStageId?: string) {
    setDialog({ type: "step", mode: "add", afterStageId });
  }

  function saveStep(stageId: string, value: Partial<RoutingStage>) {
    if (!routing) return;
    if (stageId === "new") {
      const inserted = addStep(
        routing,
        options,
        dialog?.type === "step" ? dialog.afterStageId : undefined,
      );
      const base = routingStageById(inserted.routing, inserted.stageId);
      if (!base) return;
      setRouting(
        updateStep(inserted.routing, {
          ...base,
          ...value,
          id: base.id,
          key: base.key,
        }),
      );
      setLive("Step added.");
    } else {
      const stage = routingStageById(routing, stageId);
      if (!stage) return;
      setRouting(updateStep(routing, { ...stage, ...value }));
      setLive("Step updated.");
    }
    setDialog(null);
  }

  function saveDecision(value: {
    name: string;
    kind: "choose-one" | "parallel";
    branches: {
      routeId: string;
      projectId: string | null;
      documentTypeId: string | null;
    }[];
  }) {
    if (!routing || dialog?.type !== "decision") return;
    if (dialog.mode === "add") {
      const decision = addDecision(
        routing,
        options,
        value.kind,
        dialog.afterStageId,
      );
      const outbound = routingOutboundRoutes(
        decision.routing,
        decision.splitId,
      );
      const updated = updateDecision(
        decision.routing,
        decision.splitId,
        {
          name: value.name,
          mode: value.kind,
          branches: outbound.map((route, index) => ({
            routeId: route.id,
            projectId: value.branches[index]?.projectId ?? null,
            documentTypeId: value.branches[index]?.documentTypeId ?? null,
          })),
        },
        options,
      );
      if (updated) setRouting(updated);
      setLive("Decision added.");
    } else if (dialog.splitId) {
      const updated = updateDecision(
        routing,
        dialog.splitId,
        { ...value, mode: value.kind },
        options,
      );
      if (updated) setRouting(updated);
      setLive("Decision updated.");
    }
    setDialog(null);
  }

  function runCheck() {
    if (!routing) return;
    const messages = plainValidationMessages(routing, routingStatuses(options));
    setCheckResults(messages);
    setLive(
      messages.length === 0
        ? "Check finished. No problems found."
        : `Check finished. ${messages.length} thing${messages.length === 1 ? "" : "s"} need fixing.`,
    );
    requestAnimationFrame(() => checkHeading.current?.focus());
  }

  function runTest() {
    if (!routing) return;
    startTest(async () => {
      const result = await runWorkflowTestAction({
        routing,
        matterId: testClaim,
        ...(testActor ? { actorId: testActor } : {}),
        mode: testMode,
      });
      setTestResult(result);
      if (result.ok) setTestedSignature(workflowRoutingSignature(routing));
      setLive(result.ok ? "Test finished. Nothing was saved." : result.message);
    });
  }

  function reviewPublish() {
    if (!routing) return;
    startReview(async () => {
      const preview = await previewWorkflowPublishAction({ routing });
      if (preview.ok) {
        setDialog({ type: "publish", preview });
        setLive("Review the changes before publishing.");
      } else {
        setLive(preview.message);
      }
    });
  }

  function publish(confirmRestart: boolean) {
    startTest(async () => {
      const result = await publishGuidedWorkflow({
        routing,
        confirmRestart,
      });
      setLive(result.message ?? "");
      if (result.publishedVersion) {
        setBaseline(signature);
        setDialog(null);
        setCheckResults(null);
      } else if (dialog?.type === "publish") {
        const fresh = await previewWorkflowPublishAction({ routing });
        setDialog({
          type: "publish",
          preview: fresh.ok
            ? fresh
            : {
                ...dialog.preview,
                canPublish: false,
                errors: result.warnings ?? [
                  result.message ?? "Could not publish.",
                ],
              },
        });
      }
    });
  }

  const banner = !routing
    ? "Not live yet. Choose a template or add your first step."
    : dirty
      ? "You have unsaved changes. Nothing has been saved."
      : draftVersion
        ? `Saved draft v${draftVersion}. This version is not live yet.`
        : publishedVersion
          ? `Live version v${publishedVersion}.`
          : "This workflow is not live yet.";

  return (
    <div className="space-y-5">
      <p aria-live="polite" className="sr-only" role="status">
        {live}
      </p>

      <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-wide text-teal-700 uppercase">
              Workflow
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">
              Approval workflow
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-600">
              Set the steps a claim goes through, who approves, and when the
              claim is finished.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <form action={saveAction}>
              <input
                name="routing"
                type="hidden"
                value={routing ? JSON.stringify(routing) : ""}
              />
              <button
                className={pageSecondaryButton}
                disabled={!routing || !dirty || savePending}
                type="submit"
              >
                <Save aria-hidden="true" size={16} />
                {savePending ? "Saving…" : "Save"}
              </button>
            </form>
            <button
              className={pageSecondaryButton}
              disabled={!routing}
              onClick={runCheck}
              type="button"
            >
              <ShieldCheck aria-hidden="true" size={16} />
              Check
            </button>
            <button
              className={pagePrimaryButton}
              disabled={!routing || reviewing}
              onClick={reviewPublish}
              type="button"
            >
              <CheckCircle2 aria-hidden="true" size={16} />
              {reviewing ? "Reviewing…" : "Review & publish"}
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p
            className={`rounded-lg px-3 py-2 text-sm ${
              dirty ? "bg-amber-50 text-amber-950" : "bg-teal-50 text-teal-900"
            }`}
          >
            {banner}
          </p>
          {publishedVersion && draftVersion && (
            <p className="text-xs text-slate-500">
              Live version {publishedVersion}. Saved draft {draftVersion}.
            </p>
          )}
          <Link
            className="ml-auto inline-flex min-h-11 items-center gap-2 text-sm font-medium text-teal-800 hover:underline"
            href="/admin/workflow/advanced"
          >
            Advanced settings
            <ArrowRight aria-hidden="true" size={16} />
          </Link>
        </div>
      </div>

      <div
        aria-label="Workflow views"
        aria-orientation="horizontal"
        className="flex flex-wrap gap-2"
        role="tablist"
      >
        {(["build", "test"] as const).map((item) => (
          <button
            aria-controls={`workflow-${item}-panel`}
            aria-selected={tab === item}
            className={`${buttonBase} ${
              tab === item
                ? "bg-teal-700 text-white"
                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
            id={`workflow-${item}-tab`}
            key={item}
            onClick={() => setTab(item)}
            onKeyDown={(event) => {
              const order = ["build", "test"] as const;
              const index = order.indexOf(item);
              let nextIndex: number | null = null;
              if (event.key === "ArrowRight") {
                nextIndex = (index + 1) % order.length;
              } else if (event.key === "ArrowLeft") {
                nextIndex = (index - 1 + order.length) % order.length;
              } else if (event.key === "Home") {
                nextIndex = 0;
              } else if (event.key === "End") {
                nextIndex = order.length - 1;
              }
              if (nextIndex === null) return;
              event.preventDefault();
              const next = order[nextIndex];
              setTab(next);
              requestAnimationFrame(() => {
                document.getElementById(`workflow-${next}-tab`)?.focus();
              });
            }}
            role="tab"
            tabIndex={tab === item ? 0 : -1}
            type="button"
          >
            {item === "build" ? "Build" : "Test"}
          </button>
        ))}
      </div>

      {tab === "build" ? (
        <div
          aria-labelledby="workflow-build-tab"
          className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]"
          id="workflow-build-panel"
          role="tabpanel"
        >
          <div className="space-y-5">
            <section
              aria-labelledby="template-heading"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h2
                className="text-base font-semibold text-slate-950"
                id="template-heading"
              >
                Start from a template
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Templates give you a working path you can change. Nothing is
                live until you publish.
              </p>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {WORKFLOW_TEMPLATES.map((template) => (
                  <div
                    className="flex flex-col rounded-xl border border-slate-200 p-4"
                    key={template.id}
                  >
                    <h3 className="text-sm font-semibold text-slate-950">
                      {template.title}
                    </h3>
                    <p className="mt-1 flex-1 text-sm text-slate-600">
                      {template.description}
                    </p>
                    <p className="mt-2 text-xs text-slate-500">
                      Best for: {template.bestFor}
                    </p>
                    <button
                      className={`${pageSecondaryButton} mt-3 self-start`}
                      onClick={() => chooseTemplate(template)}
                      type="button"
                    >
                      Use this template
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section
              aria-labelledby="path-heading"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2
                    className="text-base font-semibold text-slate-950"
                    id="path-heading"
                  >
                    The path
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Read from top to bottom. Edit a card to change what happens.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={pageSecondaryButton}
                    disabled={!routing}
                    onClick={() => openAddStep()}
                    type="button"
                  >
                    <Plus aria-hidden="true" size={16} />
                    Add step
                  </button>
                  <button
                    className={pageSecondaryButton}
                    disabled={!routing}
                    onClick={() => setDialog({ type: "decision", mode: "add" })}
                    type="button"
                  >
                    <GitBranch aria-hidden="true" size={16} />
                    Add decision
                  </button>
                </div>
              </div>

              {!routing ? (
                <p className="mt-5 rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-600">
                  No path yet. Start with a template, or add your first step.
                </p>
              ) : (
                <ol className="mt-5 space-y-3">
                  {moments.map((moment, index) => (
                    <li key={moment.id}>
                      <PathCard
                        index={index}
                        moment={moment}
                        onAddStep={() => openAddStep(moment.id)}
                        onDelete={() => {
                          const result = removeStep(routing, moment.id);
                          setRouting(result.routing);
                          setLive(
                            result.message ??
                              (result.removed
                                ? "Step removed."
                                : "Could not remove this step."),
                          );
                        }}
                        onDuplicate={() => {
                          const result = duplicateStep(
                            routing,
                            moment.id,
                            options,
                          );
                          if (result.stageId) {
                            setRouting(result.routing);
                            setLive("Step duplicated.");
                          } else {
                            setLive(
                              result.message ??
                                "Could not duplicate this step.",
                            );
                          }
                        }}
                        onEdit={() => {
                          if (moment.kind === "step") {
                            setDialog({
                              type: "step",
                              mode: "edit",
                              stage: moment.stage,
                            });
                          } else if (moment.kind === "decision") {
                            setDialog({
                              type: "decision",
                              mode: "edit",
                              splitId: moment.stage.id,
                            });
                          } else if (moment.kind === "wait") {
                            setDialog({ type: "wait", stage: moment.stage });
                          } else if (moment.kind === "start") {
                            setDialog({ type: "start", stage: moment.stage });
                          } else {
                            setDialog({ type: "finish", stage: moment.stage });
                          }
                        }}
                        onMove={(direction) => {
                          const result = moveStep(
                            routing,
                            moment.id,
                            direction,
                          );
                          setRouting(result.routing);
                          setLive(
                            result.moved
                              ? direction === -1
                                ? "Moved earlier."
                                : "Moved later."
                              : (result.message ?? "This step cannot move."),
                          );
                        }}
                        warnings={summary
                          .filter((item) => item.stageId === moment.id)
                          .flatMap((item) =>
                            item.summary.warning ? [item.summary.warning] : [],
                          )}
                      />
                      {index < moments.length - 1 && (
                        <p className="mt-1 ml-5 text-xs text-slate-500">
                          {moment.kind === "finish"
                            ? "If the claim is reopened:"
                            : "then"}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {checkResults && (
              <section
                aria-labelledby="check-heading"
                className={`rounded-2xl border p-5 shadow-sm ${
                  checkResults.length === 0
                    ? "border-teal-200 bg-teal-50"
                    : "border-red-200 bg-red-50"
                }`}
              >
                <h2
                  className="text-base font-semibold text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                  id="check-heading"
                  ref={checkHeading}
                  tabIndex={-1}
                >
                  {checkResults.length === 0
                    ? "Check finished. No problems found."
                    : `${checkResults.length} thing${checkResults.length === 1 ? "" : "s"} need fixing.`}
                </h2>
                {checkResults.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-950">
                    {checkResults.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                )}
                <p className="mt-2 text-xs text-slate-600">
                  This checks the path on this screen. It does not save or
                  publish.
                </p>
              </section>
            )}
          </div>

          <aside className="space-y-5">
            <section
              aria-labelledby="people-heading"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h2
                className="text-base font-semibold text-slate-950"
                id="people-heading"
              >
                People in this workflow
              </h2>
              {summary.length === 0 ? (
                <p className="mt-2 text-sm text-slate-600">
                  No roles, teams or people are selected yet.
                </p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {summary.map((item, index) => (
                    <li className="text-sm" key={`${item.stageId}-${index}`}>
                      <p className="font-medium text-slate-900">
                        {plainAssigneeLabel(item.assignee, options)}
                      </p>
                      <p className="text-xs text-slate-600">
                        {item.stageName} · {item.summary.memberCount} active{" "}
                        {item.summary.memberCount === 1 ? "person" : "people"} ·{" "}
                        {item.summary.permittedCount} can act
                      </p>
                      {item.summary.warning && (
                        <p className="mt-1 flex gap-1 text-xs text-amber-800">
                          <AlertTriangle
                            aria-hidden="true"
                            className="mt-0.5 shrink-0"
                            size={14}
                          />
                          {item.summary.warning}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-700">
              <h2 className="font-semibold text-slate-950">
                What happens when you publish
              </h2>
              <ul className="mt-2 space-y-2">
                <li>Save keeps this version as a draft. It is not live.</li>
                <li>Check looks for problems in the path on this screen.</li>
                <li>
                  Review &amp; publish shows which claims continue and which
                  restart before anything changes.
                </li>
              </ul>
            </section>
          </aside>
        </div>
      ) : (
        <div
          aria-labelledby="workflow-test-tab"
          className="space-y-5"
          id="workflow-test-panel"
          role="tabpanel"
        >
          <TestPanel
            actor={testActor}
            claim={testClaim}
            dirty={dirty}
            matters={matters}
            mode={testMode}
            onActor={setTestActor}
            onClaim={setTestClaim}
            onMode={setTestMode}
            onRun={runTest}
            options={options}
            result={testResult}
            running={testing}
            stale={Boolean(testResult?.ok) && testedSignature !== signature}
          />
        </div>
      )}

      {dialog?.type === "step" && (
        <StepDialog
          mode={dialog.mode}
          onClose={() => setDialog(null)}
          onSave={(value) =>
            saveStep(dialog.mode === "edit" ? dialog.stage!.id : "new", value)
          }
          options={options}
          stage={dialog.stage}
        />
      )}
      {dialog?.type === "decision" && routing && (
        <DecisionDialog
          mode={dialog.mode}
          onClose={() => setDialog(null)}
          onSave={saveDecision}
          options={options}
          splitId={dialog.splitId}
          routing={routing}
        />
      )}
      {dialog?.type === "wait" && (
        <WaitDialog
          onClose={() => setDialog(null)}
          onSave={(mode, quorum) => {
            if (!routing) return;
            setRouting(updateWait(routing, dialog.stage.id, { mode, quorum }));
            setDialog(null);
            setLive("Wait rule updated.");
          }}
          stage={dialog.stage}
        />
      )}
      {dialog?.type === "start" && (
        <NameStatusDialog
          onClose={() => setDialog(null)}
          onSave={(name, statusId) => {
            if (!routing) return;
            setRouting(
              updateStart(routing, dialog.stage.id, { name, statusId }),
            );
            setDialog(null);
            setLive("Starting point updated.");
          }}
          options={options}
          stage={dialog.stage}
          title="Edit starting point"
        />
      )}
      {dialog?.type === "finish" && (
        <NameStatusDialog
          onClose={() => setDialog(null)}
          onSave={(name, statusId) => {
            if (!routing) return;
            setRouting(
              updateFinish(routing, dialog.stage.id, { name, statusId }),
            );
            setDialog(null);
            setLive("Finish updated.");
          }}
          options={options}
          stage={dialog.stage}
          title="Edit finish"
        />
      )}
      {dialog?.type === "template" && (
        <ConfirmDialog
          confirmLabel="Use template"
          description="The template will replace the path on this screen. This cannot be undone."
          onCancel={() => setDialog(null)}
          onConfirm={() => applyTemplate(dialog.template)}
          title="Replace your current changes?"
        />
      )}
      {dialog?.type === "publish" && (
        <PublishDialog
          onClose={() => setDialog(null)}
          onPublish={publish}
          preview={dialog.preview}
        />
      )}
    </div>
  );
}

function PathCard({
  index,
  moment,
  onAddStep,
  onDelete,
  onDuplicate,
  onEdit,
  onMove,
  warnings,
}: {
  index: number;
  moment: ReturnType<typeof guidedMoments>[number];
  onAddStep: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onEdit: () => void;
  onMove: (direction: -1 | 1) => void;
  warnings: string[];
}) {
  const isStep = moment.kind === "step";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 gap-3">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-50 text-sm font-semibold text-teal-800"
          >
            {index + 1}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-950">
              {moment.title}
            </p>
            <p className="mt-1 text-sm text-slate-600">{moment.detail}</p>
            {moment.branches && moment.branches.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs text-slate-600">
                {moment.branches.map((branch) => (
                  <li key={branch.id}>
                    {branch.label}: {branch.condition}
                  </li>
                ))}
              </ul>
            )}
            {warnings.map((warning) => (
              <p
                className="mt-2 flex gap-1 text-xs text-amber-800"
                key={warning}
              >
                <AlertTriangle
                  aria-hidden="true"
                  className="mt-0.5 shrink-0"
                  size={14}
                />
                {warning}
              </p>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            aria-label={`Edit ${moment.title}`}
            className={iconButton}
            onClick={onEdit}
            type="button"
          >
            <Pencil aria-hidden="true" size={16} />
          </button>
          {isStep && (
            <>
              <button
                aria-label={`Move earlier: ${moment.title}`}
                className={iconButton}
                onClick={() => onMove(-1)}
                type="button"
              >
                <ArrowUp aria-hidden="true" size={16} />
              </button>
              <button
                aria-label={`Move later: ${moment.title}`}
                className={iconButton}
                onClick={() => onMove(1)}
                type="button"
              >
                <ArrowDown aria-hidden="true" size={16} />
              </button>
              <button
                aria-label={`Duplicate ${moment.title}`}
                className={iconButton}
                onClick={onDuplicate}
                type="button"
              >
                <Copy aria-hidden="true" size={16} />
              </button>
              <button
                aria-label={`Remove ${moment.title}`}
                className={iconButton}
                onClick={onDelete}
                type="button"
              >
                <Trash2 aria-hidden="true" size={16} />
              </button>
              <button
                className={`${pageSecondaryButton} min-h-11`}
                onClick={onAddStep}
                type="button"
              >
                <Plus aria-hidden="true" size={16} />
                Add after
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Modal({
  children,
  footer,
  onClose,
  title,
  wide,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
  onClose: () => void;
  title: string;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (!element.open) element.showModal();
  }, []);
  return (
    <dialog
      aria-labelledby={titleId}
      className={`m-auto max-h-[90vh] w-[min(94vw,${wide ? "48rem" : "38rem"})] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-950 shadow-2xl backdrop:bg-slate-950/40`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      ref={ref}
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <h2 className="text-lg font-semibold" id={titleId}>
          {title}
        </h2>
        <button
          aria-label="Close"
          className={iconButton}
          onClick={onClose}
          type="button"
        >
          ×
        </button>
      </div>
      <div className="max-h-[62vh] overflow-y-auto px-5 py-4">{children}</div>
      {footer && (
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-4">
          {footer}
        </div>
      )}
    </dialog>
  );
}

function StepDialog({
  mode,
  onClose,
  onSave,
  options,
  stage,
}: {
  mode: "add" | "edit";
  onClose: () => void;
  onSave: (value: Partial<RoutingStage>) => void;
  options: WorkflowDesignerOptions;
  stage?: RoutingStage;
}) {
  const [name, setName] = useState(stage?.name ?? "New step");
  const [actionKey, setActionKey] = useState<Action>(
    stage?.actionKey ?? "approve",
  );
  const [statusId, setStatusId] = useState(
    stage?.statusId ?? defaultStatus(options),
  );
  const [assignees, setAssignees] = useState<RoutingAssignee[]>(
    stage?.assignees ?? [],
  );
  const [assigneeMode, setAssigneeMode] = useState<"PARALLEL" | "SEQUENTIAL">(
    stage?.assigneeMode ?? "PARALLEL",
  );
  const [approvalKind, setApprovalKind] = useState<"all" | "number">(
    stage?.requiredApprovals === null || stage?.requiredApprovals === undefined
      ? "all"
      : "number",
  );
  const [required, setRequired] = useState(stage?.requiredApprovals ?? 1);
  const [requiresRemarks, setRequiresRemarks] = useState(
    stage?.requiresRemarks ?? false,
  );
  const [requiresClosureDocument, setRequiresClosureDocument] = useState(
    stage?.requiresClosureDocument ?? false,
  );
  const [requiresSupportingDocument, setRequiresSupportingDocument] = useState(
    stage?.requiresSupportingDocument ?? false,
  );
  const [errors, setErrors] = useState<string[]>([]);
  const errorsRef = useRef<HTMLDivElement>(null);

  function addAssignee(kind: RoutingAssignee["kind"]) {
    const target = firstTarget(options, kind);
    if (!target) return;
    setAssignees((current) => [
      ...current,
      blankAssignee(kind, target, current.length),
    ]);
  }

  function setAssigneeTarget(index: number, targetId: string) {
    setAssignees((current) =>
      current.map((assignee, itemIndex) =>
        itemIndex === index
          ? {
              ...assignee,
              systemRoleId:
                assignee.kind === "SYSTEM_ROLE"
                  ? targetId
                  : assignee.systemRoleId,
              customRoleId:
                assignee.kind === "CUSTOM_ROLE"
                  ? targetId
                  : assignee.customRoleId,
              departmentId:
                assignee.kind === "DEPARTMENT"
                  ? targetId
                  : assignee.departmentId,
              userId: assignee.kind === "USER" ? targetId : assignee.userId,
            }
          : assignee,
      ),
    );
  }

  function submit() {
    const nextErrors: string[] = [];
    if (!name.trim()) nextErrors.push("Enter a step name.");
    if (assignees.length === 0) {
      nextErrors.push("Choose at least one role, team or person.");
    }
    if (
      approvalKind === "number" &&
      (required < 1 || required > Math.max(assignees.length, 1))
    ) {
      nextErrors.push(
        `Choose a number between 1 and ${Math.max(assignees.length, 1)}.`,
      );
    }
    setErrors(nextErrors);
    if (nextErrors.length > 0) {
      requestAnimationFrame(() => errorsRef.current?.focus());
      return;
    }
    onSave({
      name: name.trim(),
      actionKey,
      statusId,
      assignees: assignees.map((assignee, index) => ({
        ...assignee,
        order: index,
      })),
      assigneeMode,
      requiredApprovals: approvalKind === "number" ? required : null,
      requiresRemarks,
      requiresClosureDocument,
      requiresSupportingDocument,
    });
  }

  return (
    <Modal
      footer={
        <>
          <button
            className={pageSecondaryButton}
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button className={pagePrimaryButton} onClick={submit} type="button">
            Save step
          </button>
        </>
      }
      onClose={onClose}
      title={mode === "add" ? "Add step" : "Edit step"}
    >
      <div className="space-y-5">
        {errors.length > 0 && (
          <div
            aria-labelledby="step-errors-heading"
            className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
            ref={errorsRef}
            role="alert"
            tabIndex={-1}
          >
            <p className="font-semibold" id="step-errors-heading">
              This step cannot be saved yet
            </p>
            <ul className="mt-1 list-disc pl-5">
              {errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
        )}
        <div>
          <label className="block text-sm font-medium" htmlFor="step-name">
            Step name
          </label>
          <input
            aria-invalid={errors.some((error) => /name/i.test(error))}
            autoFocus
            className={fieldClass}
            id="step-name"
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
          <p className="mt-1 text-xs text-slate-500">
            This is what people see on the claim.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-medium" htmlFor="step-action">
              What happens
            </label>
            <select
              className={fieldClass}
              id="step-action"
              onChange={(event) => setActionKey(event.target.value as Action)}
              value={actionKey}
            >
              {(
                [
                  ["submit", "Submit for review"],
                  ["approve", "Review"],
                  ["verify", "Verify"],
                  ["close", "Close claim"],
                  ["edit", "Continue action"],
                  ["reopen", "Reopen claim"],
                  ["reopen_request", "Ask to reopen"],
                ] as [Action, string][]
              ).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium" htmlFor="step-status">
              Status shown on the claim
            </label>
            <select
              className={fieldClass}
              id="step-status"
              onChange={(event) => setStatusId(event.target.value || null)}
              value={statusId ?? ""}
            >
              {statusOptions(options).map((status) => (
                <option key={status.value} value={status.value}>
                  {status.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <fieldset className="rounded-xl border border-slate-200 p-4">
          <legend className="px-1 text-sm font-semibold">Who can act</legend>
          <p className="text-xs text-slate-500">
            Roles and teams keep working when people change. Use a named person
            only for an exception.
          </p>
          <div className="mt-3 space-y-3">
            {assignees.length === 0 && (
              <p className="text-sm text-slate-600">No one is assigned yet.</p>
            )}
            {assignees.map((assignee, index) => {
              const summary = assigneeSummary(
                assignee,
                actionKey,
                options.people,
              );
              const targets =
                assignee.kind === "SYSTEM_ROLE"
                  ? options.roles
                  : assignee.kind === "CUSTOM_ROLE"
                    ? options.customRoles
                    : assignee.kind === "DEPARTMENT"
                      ? options.departments
                      : options.users;
              const selected =
                assignee.systemRoleId ??
                assignee.customRoleId ??
                assignee.departmentId ??
                assignee.userId ??
                "";
              return (
                <div
                  className="rounded-lg border border-slate-200 p-3"
                  key={assignee.id}
                >
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-40 flex-1">
                      <label
                        className="block text-xs font-medium"
                        htmlFor={`assignee-${index}`}
                      >
                        {assignee.kind === "SYSTEM_ROLE"
                          ? "Role"
                          : assignee.kind === "CUSTOM_ROLE"
                            ? "Custom role"
                            : assignee.kind === "DEPARTMENT"
                              ? "Team"
                              : "Person"}
                      </label>
                      <select
                        className={fieldClass}
                        id={`assignee-${index}`}
                        onChange={(event) =>
                          setAssigneeTarget(index, event.target.value)
                        }
                        value={selected}
                      >
                        {targets.map((target) => (
                          <option key={target.value} value={target.value}>
                            {target.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      aria-label="Remove this person or team"
                      className={iconButton}
                      onClick={() =>
                        setAssignees((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                      type="button"
                    >
                      <Trash2 aria-hidden="true" size={16} />
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {summary.memberCount} active{" "}
                    {summary.memberCount === 1 ? "person" : "people"} ·{" "}
                    {summary.permittedCount} can act
                  </p>
                  {summary.warning && (
                    <p className="mt-1 text-xs text-amber-800">
                      {summary.warning}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className={pageSecondaryButton}
              onClick={() => addAssignee("SYSTEM_ROLE")}
              type="button"
            >
              Add role
            </button>
            <button
              className={pageSecondaryButton}
              onClick={() => addAssignee("DEPARTMENT")}
              type="button"
            >
              Add team
            </button>
            <button
              className={pageSecondaryButton}
              onClick={() => addAssignee("USER")}
              type="button"
            >
              Add specific person
            </button>
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-semibold">
            How this step finishes
          </legend>
          <div className="mt-2 space-y-2 text-sm">
            <label className="flex min-h-11 items-center gap-2">
              <input
                checked={assigneeMode === "PARALLEL"}
                name="step-mode"
                onChange={() => setAssigneeMode("PARALLEL")}
                type="radio"
              />
              At the same time
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                checked={assigneeMode === "SEQUENTIAL"}
                name="step-mode"
                onChange={() => setAssigneeMode("SEQUENTIAL")}
                type="radio"
              />
              One after another, in this order
            </label>
          </div>
          <div className="mt-3 space-y-2 text-sm">
            <label className="flex min-h-11 items-center gap-2">
              <input
                checked={approvalKind === "all"}
                name="approval-kind"
                onChange={() => setApprovalKind("all")}
                type="radio"
              />
              Everyone assigned must approve
            </label>
            <label className="flex min-h-11 flex-wrap items-center gap-2">
              <input
                checked={approvalKind === "number"}
                name="approval-kind"
                onChange={() => setApprovalKind("number")}
                type="radio"
              />
              A specific number must approve
              <input
                aria-label="Number who must approve"
                className="min-h-11 w-20 rounded-lg border border-slate-300 px-2 text-sm"
                disabled={approvalKind !== "number"}
                max={Math.max(assignees.length, 1)}
                min={1}
                onChange={(event) => setRequired(Number(event.target.value))}
                type="number"
                value={required}
              />
            </label>
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-semibold">
            Before this step can finish
          </legend>
          <div className="mt-2 space-y-1 text-sm">
            <label className="flex min-h-11 items-center gap-2">
              <input
                checked={requiresRemarks}
                onChange={(event) => setRequiresRemarks(event.target.checked)}
                type="checkbox"
              />
              A remark is required
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                checked={requiresClosureDocument}
                onChange={(event) =>
                  setRequiresClosureDocument(event.target.checked)
                }
                type="checkbox"
              />
              A closing document is required
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                checked={requiresSupportingDocument}
                onChange={(event) =>
                  setRequiresSupportingDocument(event.target.checked)
                }
                type="checkbox"
              />
              A clean supporting document is required
            </label>
          </div>
        </fieldset>
      </div>
    </Modal>
  );
}

function DecisionDialog({
  mode,
  onClose,
  onSave,
  options,
  routing,
  splitId,
}: {
  mode: "add" | "edit";
  onClose: () => void;
  onSave: (value: {
    name: string;
    kind: "choose-one" | "parallel";
    branches: {
      routeId: string;
      projectId: string | null;
      documentTypeId: string | null;
    }[];
  }) => void;
  options: WorkflowDesignerOptions;
  routing: WorkflowRouting;
  splitId?: string;
}) {
  const split = splitId ? routingStageById(routing, splitId) : undefined;
  const outbound = split ? routingOutboundRoutes(routing, split.id) : [];
  const [name, setName] = useState(split?.name ?? "Choose a path");
  const [kind, setKind] = useState<"choose-one" | "parallel">(
    outbound[0]?.kind === "EXCLUSIVE" ? "choose-one" : "parallel",
  );
  const [branches, setBranches] = useState(
    (outbound.length > 0 ? outbound : [undefined, undefined]).map((route) => ({
      routeId: route?.id ?? "",
      projectId: route?.condition?.projectIds?.[0] ?? null,
      documentTypeId: route?.condition?.documentTypeIds?.[0] ?? null,
    })),
  );

  return (
    <Modal
      footer={
        <>
          <button
            className={pageSecondaryButton}
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className={pagePrimaryButton}
            onClick={() => onSave({ name, kind, branches })}
            type="button"
          >
            Save decision
          </button>
        </>
      }
      onClose={onClose}
      title={mode === "add" ? "Add decision" : "Edit decision"}
      wide
    >
      <div className="space-y-5">
        <div>
          <label className="block text-sm font-medium" htmlFor="decision-name">
            Decision name
          </label>
          <input
            autoFocus
            className={fieldClass}
            id="decision-name"
            onChange={(event) => setName(event.target.value)}
            value={name}
          />
        </div>
        <fieldset>
          <legend className="text-sm font-semibold">
            How should the path split?
          </legend>
          <div className="mt-2 space-y-2 text-sm">
            <label className="flex min-h-11 items-center gap-2">
              <input
                checked={kind === "choose-one"}
                name="decision-kind"
                onChange={() => setKind("choose-one")}
                type="radio"
              />
              Choose one path
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                checked={kind === "parallel"}
                name="decision-kind"
                onChange={() => setKind("parallel")}
                type="radio"
              />
              At the same time
            </label>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {kind === "choose-one"
              ? "Paths are checked from top to bottom. The first matching path continues. The fallback path always continues."
              : "Every path continues together. The claim waits at the meeting point."}
          </p>
        </fieldset>
        <div className="space-y-3">
          {branches.map((branch, index) => (
            <div className="rounded-xl border border-slate-200 p-3" key={index}>
              <p className="text-sm font-semibold">
                {kind === "choose-one" ? "Path" : "Branch"} {index + 1}
              </p>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    className="block text-xs font-medium"
                    htmlFor={`branch-project-${index}`}
                  >
                    Only when project is
                  </label>
                  <select
                    className={fieldClass}
                    id={`branch-project-${index}`}
                    onChange={(event) =>
                      setBranches((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, projectId: event.target.value || null }
                            : item,
                        ),
                      )
                    }
                    value={branch.projectId ?? ""}
                  >
                    <option value="">Any project</option>
                    {options.projects.map((project) => (
                      <option key={project.value} value={project.value}>
                        {project.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    className="block text-xs font-medium"
                    htmlFor={`branch-document-${index}`}
                  >
                    Document type is
                  </label>
                  <select
                    className={fieldClass}
                    id={`branch-document-${index}`}
                    onChange={(event) =>
                      setBranches((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? {
                                ...item,
                                documentTypeId: event.target.value || null,
                              }
                            : item,
                        ),
                      )
                    }
                    value={branch.documentTypeId ?? ""}
                  >
                    <option value="">Any document type</option>
                    {options.documentTypes.map((documentType) => (
                      <option
                        key={documentType.value}
                        value={documentType.value}
                      >
                        {documentType.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                {branch.projectId || branch.documentTypeId
                  ? `Only claims for ${[
                      branch.projectId
                        ? options.projects.find(
                            (item) => item.value === branch.projectId,
                          )?.label
                        : null,
                      branch.documentTypeId
                        ? options.documentTypes.find(
                            (item) => item.value === branch.documentTypeId,
                          )?.label
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" and ")}.`
                  : "Every claim can use this path."}
              </p>
            </div>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          Each path has its own step. Edit that step in the path list to choose
          who acts.
        </p>
      </div>
    </Modal>
  );
}

function WaitDialog({
  onClose,
  onSave,
  stage,
}: {
  onClose: () => void;
  onSave: (mode: "ALL" | "ANY" | "QUORUM", quorum: number | null) => void;
  stage: RoutingStage;
}) {
  const [mode, setMode] = useState<"ALL" | "ANY" | "QUORUM">(
    stage.joinMode ?? "ALL",
  );
  const [quorum, setQuorum] = useState(stage.quorum ?? 1);
  return (
    <Modal
      footer={
        <>
          <button
            className={pageSecondaryButton}
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className={pagePrimaryButton}
            onClick={() => onSave(mode, mode === "QUORUM" ? quorum : null)}
            type="button"
          >
            Save wait rule
          </button>
        </>
      }
      onClose={onClose}
      title="Edit wait for paths"
    >
      <fieldset>
        <legend className="text-sm font-semibold">
          How many paths should it wait for?
        </legend>
        <div className="mt-2 space-y-2 text-sm">
          <label className="flex min-h-11 items-center gap-2">
            <input
              checked={mode === "ALL"}
              name="wait-mode"
              onChange={() => setMode("ALL")}
              type="radio"
            />
            Wait for every path
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input
              checked={mode === "ANY"}
              name="wait-mode"
              onChange={() => setMode("ANY")}
              type="radio"
            />
            Wait for any one path
          </label>
          <label className="flex min-h-11 flex-wrap items-center gap-2">
            <input
              checked={mode === "QUORUM"}
              name="wait-mode"
              onChange={() => setMode("QUORUM")}
              type="radio"
            />
            Wait for a specific number of paths
            <input
              aria-label="Number of paths to wait for"
              className="min-h-11 w-20 rounded-lg border border-slate-300 px-2 text-sm"
              disabled={mode !== "QUORUM"}
              min={1}
              onChange={(event) => setQuorum(Number(event.target.value))}
              type="number"
              value={quorum}
            />
          </label>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          {plainJoinLabel(mode, quorum)}.
        </p>
      </fieldset>
    </Modal>
  );
}

function NameStatusDialog({
  onClose,
  onSave,
  options,
  stage,
  title,
}: {
  onClose: () => void;
  onSave: (name: string, statusId: string | null) => void;
  options: WorkflowDesignerOptions;
  stage: RoutingStage;
  title: string;
}) {
  const [name, setName] = useState(stage.name);
  const [statusId, setStatusId] = useState<string | null>(
    stage.statusId ?? null,
  );
  return (
    <Modal
      footer={
        <>
          <button
            className={pageSecondaryButton}
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className={pagePrimaryButton}
            onClick={() => onSave(name, statusId)}
            type="button"
          >
            Save
          </button>
        </>
      }
      onClose={onClose}
      title={title}
    >
      <div className="space-y-4">
        <div>
          <label
            className="block text-sm font-medium"
            htmlFor="name-status-name"
          >
            Name
          </label>
          <input
            autoFocus
            className={fieldClass}
            id="name-status-name"
            onChange={(event) => setName(event.target.value)}
            value={name}
          />
        </div>
        <div>
          <label
            className="block text-sm font-medium"
            htmlFor="name-status-status"
          >
            Status shown on the claim
          </label>
          <select
            className={fieldClass}
            id="name-status-status"
            onChange={(event) => setStatusId(event.target.value || null)}
            value={statusId ?? ""}
          >
            {options.statuses.map((status) => (
              <option key={status.value} value={status.value}>
                {status.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </Modal>
  );
}

function ConfirmDialog({
  confirmLabel,
  description,
  onCancel,
  onConfirm,
  title,
}: {
  confirmLabel: string;
  description: string;
  onCancel: () => void;
  onConfirm: () => void;
  title: string;
}) {
  return (
    <Modal
      footer={
        <>
          <button
            autoFocus
            className={pageSecondaryButton}
            onClick={onCancel}
            type="button"
          >
            Cancel
          </button>
          <button
            className={pagePrimaryButton}
            onClick={onConfirm}
            type="button"
          >
            {confirmLabel}
          </button>
        </>
      }
      onClose={onCancel}
      title={title}
    >
      <p className="text-sm text-slate-700">{description}</p>
    </Modal>
  );
}

function PublishDialog({
  onClose,
  onPublish,
  preview,
}: {
  onClose: () => void;
  onPublish: (confirmRestart: boolean) => void;
  preview: Extract<WorkflowPublishPreview, { ok: true }>;
}) {
  const [confirmRestart, setConfirmRestart] = useState(false);
  return (
    <Modal
      footer={
        <>
          <button
            className={pageSecondaryButton}
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className={pagePrimaryButton}
            disabled={
              !preview.canPublish ||
              (preview.restarting.length > 0 && !confirmRestart)
            }
            onClick={() => onPublish(confirmRestart)}
            type="button"
          >
            Publish workflow
          </button>
        </>
      }
      onClose={onClose}
      title="Review before publishing"
      wide
    >
      <div className="space-y-4 text-sm">
        <p className="text-slate-600">
          This makes the workflow live for new claims. Claims already in
          progress may move to the new workflow.
        </p>
        {preview.errors.length > 0 ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-950">
            <p className="font-semibold">
              Fix these problems before publishing:
            </p>
            <ul className="mt-1 list-disc pl-5">
              {preview.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-teal-950">
            <p className="font-semibold">No problems found.</p>
            <p className="mt-1 text-xs">
              Live version {preview.publishedVersion ?? "none yet"}.
            </p>
          </div>
        )}
        <section>
          <h3 className="font-semibold">Claims in progress</h3>
          <p className="mt-1 text-slate-700">
            {preview.continuing.length} claim
            {preview.continuing.length === 1 ? "" : "s"} will continue at the
            same step.
          </p>
          <p className="mt-1 text-slate-700">
            {preview.restarting.length} claim
            {preview.restarting.length === 1 ? "" : "s"} will restart from the
            beginning because the step they are waiting on no longer exists.
          </p>
          {preview.restarting.length > 0 && (
            <>
              <label className="mt-3 flex min-h-11 items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">
                <input
                  checked={confirmRestart}
                  onChange={(event) => setConfirmRestart(event.target.checked)}
                  type="checkbox"
                />
                I understand that {preview.restarting.length} claim
                {preview.restarting.length === 1 ? "" : "s"} will restart from
                the beginning.
              </label>
              <ul className="mt-2 list-disc pl-5 text-xs text-slate-600">
                {preview.restarting.slice(0, 8).map((claim) => (
                  <li key={claim}>{claim}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </Modal>
  );
}

function TestPanel({
  actor,
  claim,
  dirty,
  matters,
  mode,
  onActor,
  onClaim,
  onMode,
  onRun,
  options,
  result,
  running,
  stale,
}: {
  actor: string;
  claim: string;
  dirty: boolean;
  matters: { id: string; label: string; statusCategory: "OPEN" | "CLOSED" }[];
  mode: "new" | "reopen";
  onActor: (value: string) => void;
  onClaim: (value: string) => void;
  onMode: (value: "new" | "reopen") => void;
  onRun: () => void;
  options: WorkflowDesignerOptions;
  result: WorkflowTestActionResult | null;
  running: boolean;
  stale: boolean;
}) {
  return (
    <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div>
        <h2 className="text-base font-semibold text-slate-950">
          Test this workflow
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Try the workflow with a real claim and a real person. Nothing is saved
          or sent.
        </p>
        {dirty && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
            Testing your changes on this screen, including edits you have not
            saved.
          </p>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <label className="block text-sm font-medium" htmlFor="test-claim">
            Claim
          </label>
          <select
            className={fieldClass}
            id="test-claim"
            onChange={(event) => onClaim(event.target.value)}
            value={claim}
          >
            {matters.length === 0 && (
              <option value="">No claims available</option>
            )}
            {matters.map((matter) => (
              <option key={matter.id} value={matter.id}>
                {matter.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium" htmlFor="test-actor">
            Act as (optional)
          </label>
          <select
            className={fieldClass}
            id="test-actor"
            onChange={(event) => onActor(event.target.value)}
            value={actor}
          >
            <option value="">Show everyone</option>
            {options.people
              .filter((person) => person.isActive)
              .map((person) => (
                <option key={person.value} value={person.value}>
                  {person.label}
                </option>
              ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium" htmlFor="test-mode">
            Start from
          </label>
          <select
            className={fieldClass}
            id="test-mode"
            onChange={(event) => onMode(event.target.value as "new" | "reopen")}
            value={mode}
          >
            <option value="new">A new claim</option>
            <option value="reopen">A closed claim</option>
          </select>
        </div>
      </div>
      <button
        className={pagePrimaryButton}
        disabled={!claim || running}
        onClick={onRun}
        type="button"
      >
        <Play aria-hidden="true" size={16} />
        {running ? "Testing…" : "Start test"}
      </button>
      {result && !result.ok && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-950">
          <p className="font-semibold">{result.message}</p>
          {result.errors && (
            <ul className="mt-2 list-disc pl-5">
              {result.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {stale && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
          The path changed since this test. Run it again to see the current
          workflow.
        </p>
      )}
      {result?.ok && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
            <p className="font-semibold text-slate-950">
              {result.context.claim}
            </p>
            <p>
              {result.context.project} · {result.context.claimType} ·{" "}
              {result.context.status} · {result.context.cleanDocuments} clean
              document
              {result.context.cleanDocuments === 1 ? "" : "s"}
            </p>
          </div>
          {result.result.blockers.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-950">
              <p className="font-semibold">This workflow would stop here:</p>
              <ul className="mt-1 list-disc pl-5">
                {result.result.blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            </div>
          )}
          <ol className="space-y-2">
            {result.result.events.map((event, index) => (
              <SimulationEventRow
                event={event}
                key={`${event.kind}-${index}`}
              />
            ))}
          </ol>
          <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">
            Final status: {result.result.finalStatusName}
          </p>
        </div>
      )}
      <p className="text-xs text-slate-500">
        Nothing in this test changes a real claim.
      </p>
    </section>
  );
}

function SimulationEventRow({ event }: { event: WorkflowSimulationEvent }) {
  const style =
    event.kind === "blocker"
      ? "border-red-200 bg-red-50 text-red-950"
      : event.kind === "approval"
        ? "border-teal-200 bg-teal-50 text-teal-950"
        : event.kind === "note"
          ? "border-amber-200 bg-amber-50 text-amber-950"
          : "border-slate-200 bg-white text-slate-800";
  return (
    <li className={`rounded-lg border p-3 text-sm ${style}`}>
      <p className="font-medium">{event.title}</p>
      {event.detail && <p className="mt-1 text-xs">{event.detail}</p>}
      {event.people && event.people.length > 0 && (
        <p className="mt-1 text-xs">
          <Users aria-hidden="true" className="mr-1 inline" size={12} />
          {event.people.join(", ")}
        </p>
      )}
    </li>
  );
}
