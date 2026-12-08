"use client";

import { useActionState, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import {
  convertTransitionsToRoutingDraft,
  publishWorkflowConfig,
  saveWorkflowRoutingDraft,
  validateWorkflowRoutingDraft,
  type ConfigFormState,
} from "@/app/(workspace)/admin/workflow/actions";
import {
  ACTION_VALUES,
  ASSIGNEE_KINDS,
  ASSIGNEE_MODES,
  JOIN_MODES,
  ROUTE_KINDS,
  STAGE_KINDS,
  type RoutingAssignee,
  type RoutingRoute,
  type RoutingStage,
  type WorkflowRouting,
} from "@/lib/workflow-routing";
import { primaryButtonClasses } from "@/components/page-header";

type Option = { value: string; label: string };

export type RoutingDesignerProps = {
  initialRouting: WorkflowRouting | null;
  draftVersion: number | null;
  publishedVersion: number | null;
  options: {
    statuses: Option[];
    roles: Option[];
    customRoles: Option[];
    departments: Option[];
    users: Option[];
    projects: Option[];
    documentTypes: Option[];
  };
};

const inputClass =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

let localId = 0;
function nextId(prefix: string): string {
  localId += 1;
  return `${prefix}-${Date.now().toString(36)}-${localId}`;
}

function blankRouting(
  options: RoutingDesignerProps["options"],
): WorkflowRouting {
  const startId = nextId("stage");
  const taskId = nextId("stage");
  const endId = nextId("stage");
  const firstStatus = options.statuses[0]?.value ?? null;
  return {
    version: 1,
    entryStageId: startId,
    stages: [
      {
        id: startId,
        key: nextId("key"),
        kind: "START",
        name: "Start",
        statusId: firstStatus,
        sortOrder: 0,
        isActive: true,
        actionKey: null,
        assigneeMode: "PARALLEL",
        requiredApprovals: null,
        joinMode: null,
        quorum: null,
        requiresRemarks: false,
        requiresClosureDocument: false,
        requiresSupportingDocument: false,
        assignees: [],
      },
      {
        id: taskId,
        key: nextId("key"),
        kind: "TASK",
        name: "Review",
        statusId: options.statuses[1]?.value ?? firstStatus,
        sortOrder: 1,
        isActive: true,
        actionKey: "approve",
        assigneeMode: "PARALLEL",
        requiredApprovals: 1,
        joinMode: null,
        quorum: null,
        requiresRemarks: false,
        requiresClosureDocument: false,
        requiresSupportingDocument: false,
        assignees: options.users[0]
          ? [
              {
                id: nextId("assignee"),
                kind: "USER",
                systemRoleId: null,
                customRoleId: null,
                departmentId: null,
                userId: options.users[0].value,
                order: 0,
                isActive: true,
              },
            ]
          : [],
      },
      {
        id: endId,
        key: nextId("key"),
        kind: "END",
        name: "Closed",
        statusId: options.statuses.at(-1)?.value ?? firstStatus,
        sortOrder: 2,
        isActive: true,
        actionKey: null,
        assigneeMode: "PARALLEL",
        requiredApprovals: null,
        joinMode: null,
        quorum: null,
        requiresRemarks: false,
        requiresClosureDocument: false,
        requiresSupportingDocument: false,
        assignees: [],
      },
    ],
    routes: [
      {
        id: nextId("route"),
        fromStageId: startId,
        toStageId: taskId,
        kind: "SEQUENTIAL",
        order: 0,
        isDefault: true,
        isActive: true,
        condition: null,
      },
      {
        id: nextId("route"),
        fromStageId: taskId,
        toStageId: endId,
        kind: "SEQUENTIAL",
        order: 0,
        isDefault: true,
        isActive: true,
        condition: null,
      },
    ],
  };
}

export function RoutingDesigner({
  initialRouting,
  draftVersion,
  publishedVersion,
  options,
}: RoutingDesignerProps) {
  const [routing, setRouting] = useState<WorkflowRouting | null>(
    initialRouting,
  );
  const [saveState, saveAction, savePending] = useActionState<
    ConfigFormState,
    FormData
  >(saveWorkflowRoutingDraft, {});
  const [validateState, validateAction, validatePending] = useActionState<
    ConfigFormState,
    FormData
  >(validateWorkflowRoutingDraft, {});
  const [publishState, publishAction, publishPending] = useActionState<
    ConfigFormState,
    FormData
  >(publishWorkflowConfig, {});
  const [convertState, convertAction, convertPending] = useActionState<
    ConfigFormState,
    FormData
  >(convertTransitionsToRoutingDraft, {});

  const dirty =
    routing !== null &&
    JSON.stringify(routing) !== JSON.stringify(initialRouting);

  const stageOptions = useMemo(
    () =>
      (routing?.stages ?? []).map((stage) => ({
        value: stage.id,
        label: `${stage.name} (${stage.kind})`,
      })),
    [routing],
  );

  function updateStage(stageId: string, patch: Partial<RoutingStage>) {
    setRouting((current) =>
      current
        ? {
            ...current,
            stages: current.stages.map((stage) =>
              stage.id === stageId ? { ...stage, ...patch } : stage,
            ),
          }
        : current,
    );
  }

  function updateRoute(routeId: string, patch: Partial<RoutingRoute>) {
    setRouting((current) =>
      current
        ? {
            ...current,
            routes: current.routes.map((route) =>
              route.id === routeId ? { ...route, ...patch } : route,
            ),
          }
        : current,
    );
  }

  function addStage(kind: RoutingStage["kind"] = "TASK") {
    setRouting((current) => {
      if (!current) return current;
      const stage: RoutingStage = {
        id: nextId("stage"),
        key: nextId("key"),
        kind,
        name: kind === "TASK" ? "New task" : `New ${kind.toLowerCase()}`,
        statusId: options.statuses[0]?.value ?? null,
        sortOrder: current.stages.length,
        isActive: true,
        actionKey: kind === "TASK" ? "approve" : null,
        assigneeMode: "PARALLEL",
        requiredApprovals: kind === "TASK" ? 1 : null,
        joinMode: kind === "JOIN" ? "ALL" : null,
        quorum: kind === "JOIN" ? 1 : null,
        requiresRemarks: false,
        requiresClosureDocument: false,
        requiresSupportingDocument: false,
        assignees: [],
      };
      return { ...current, stages: [...current.stages, stage] };
    });
  }

  function removeStage(stageId: string) {
    setRouting((current) => {
      if (!current) return current;
      const stages = current.stages.filter((stage) => stage.id !== stageId);
      return {
        ...current,
        stages,
        entryStageId:
          current.entryStageId === stageId
            ? (stages.find((stage) => stage.kind === "START")?.id ??
              stages[0]?.id ??
              "")
            : current.entryStageId,
        routes: current.routes.filter(
          (route) =>
            route.fromStageId !== stageId && route.toStageId !== stageId,
        ),
      };
    });
  }

  function moveStage(stageId: string, direction: -1 | 1) {
    setRouting((current) => {
      if (!current) return current;
      const ordered = [...current.stages].sort(
        (left, right) => left.sortOrder - right.sortOrder,
      );
      const index = ordered.findIndex((stage) => stage.id === stageId);
      const swap = index + direction;
      if (index < 0 || swap < 0 || swap >= ordered.length) return current;
      const left = ordered[index]!;
      const right = ordered[swap]!;
      return {
        ...current,
        stages: current.stages.map((stage) => {
          if (stage.id === left.id)
            return { ...stage, sortOrder: right.sortOrder };
          if (stage.id === right.id)
            return { ...stage, sortOrder: left.sortOrder };
          return stage;
        }),
      };
    });
  }

  function addRoute(fromStageId: string) {
    setRouting((current) => {
      if (!current) return current;
      const target =
        current.stages.find((stage) => stage.id !== fromStageId)?.id ?? "";
      const route: RoutingRoute = {
        id: nextId("route"),
        fromStageId,
        toStageId: target,
        kind: "SEQUENTIAL",
        order: current.routes.filter((item) => item.fromStageId === fromStageId)
          .length,
        isDefault: false,
        isActive: true,
        condition: { projectIds: [], documentTypeIds: [] },
      };
      return { ...current, routes: [...current.routes, route] };
    });
  }

  function addAssignee(stageId: string, index?: number) {
    setRouting((current) => {
      if (!current) return current;
      return {
        ...current,
        stages: current.stages.map((stage) => {
          if (stage.id !== stageId) return stage;
          const assignee: RoutingAssignee = {
            id: nextId("assignee"),
            kind: "USER",
            systemRoleId: null,
            customRoleId: null,
            departmentId: null,
            userId: options.users[0]?.value ?? null,
            order: stage.assignees.length,
            isActive: true,
          };
          const next = [...stage.assignees];
          next.splice(index ?? next.length, 0, assignee);
          return {
            ...stage,
            assignees: next.map((item, position) => ({
              ...item,
              order: position,
            })),
          };
        }),
      };
    });
  }

  function updateAssignee(
    stageId: string,
    assigneeId: string,
    patch: Partial<RoutingAssignee>,
  ) {
    setRouting((current) =>
      current
        ? {
            ...current,
            stages: current.stages.map((stage) =>
              stage.id === stageId
                ? {
                    ...stage,
                    assignees: stage.assignees.map((assignee) =>
                      assignee.id === assigneeId
                        ? { ...assignee, ...patch }
                        : assignee,
                    ),
                  }
                : stage,
            ),
          }
        : current,
    );
  }

  function removeAssignee(stageId: string, assigneeId: string) {
    setRouting((current) =>
      current
        ? {
            ...current,
            stages: current.stages.map((stage) =>
              stage.id === stageId
                ? {
                    ...stage,
                    assignees: stage.assignees
                      .filter((assignee) => assignee.id !== assigneeId)
                      .map((assignee, order) => ({ ...assignee, order })),
                  }
                : stage,
            ),
          }
        : current,
    );
  }

  function moveAssignee(
    stageId: string,
    assigneeId: string,
    direction: -1 | 1,
  ) {
    setRouting((current) => {
      if (!current) return current;
      return {
        ...current,
        stages: current.stages.map((stage) => {
          if (stage.id !== stageId) return stage;
          const ordered = [...stage.assignees].sort(
            (left, right) => left.order - right.order,
          );
          const index = ordered.findIndex((item) => item.id === assigneeId);
          const swap = index + direction;
          if (index < 0 || swap < 0 || swap >= ordered.length) return stage;
          [ordered[index], ordered[swap]] = [ordered[swap]!, ordered[index]!];
          return {
            ...stage,
            assignees: ordered.map((item, order) => ({ ...item, order })),
          };
        }),
      };
    });
  }

  if (!routing) {
    return (
      <section
        aria-labelledby="routing-designer-heading"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h2
          className="text-base font-semibold text-slate-900"
          id="routing-designer-heading"
        >
          Dynamic routing
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          No routing draft exists yet. Convert the transition matrix or start a
          blank start → task → end graph, then edit stages, assignees, splits
          and joins.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <form action={convertAction}>
            <button className={primaryButtonClasses} disabled={convertPending}>
              {convertPending ? "Converting…" : "Convert transition matrix"}
            </button>
          </form>
          <button
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800"
            onClick={() => setRouting(blankRouting(options))}
            type="button"
          >
            Create blank routing
          </button>
        </div>
        <FormState state={convertState} />
      </section>
    );
  }

  const orderedStages = [...routing.stages].sort(
    (left, right) => left.sortOrder - right.sortOrder,
  );

  return (
    <section
      aria-labelledby="routing-designer-heading"
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            className="text-base font-semibold text-slate-900"
            id="routing-designer-heading"
          >
            Dynamic routing
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Real stage graph: START, TASK, SPLIT, JOIN and END with ordered or
            parallel assignees, approval counts, SEQUENTIAL/PARALLEL/EXCLUSIVE
            routes and ALL/ANY/QUORUM joins. Saving never publishes; publishing
            validates the graph and migrates active matters.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Draft {draftVersion ?? "—"} · Published {publishedVersion ?? "—"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-medium text-teal-900">
            {routing.stages.length} stages
          </span>
          <span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-medium text-sky-900">
            {routing.routes.length} routes
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <label className="text-sm font-medium text-slate-800">
          Entry stage
          <select
            className={inputClass}
            onChange={(event) =>
              setRouting({ ...routing, entryStageId: event.target.value })
            }
            value={routing.entryStageId}
          >
            {routing.stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.name} ({stage.kind})
              </option>
            ))}
          </select>
        </label>
        <button
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
          onClick={() => addStage("TASK")}
          type="button"
        >
          <Plus aria-hidden="true" className="inline" size={14} /> Add stage
        </button>
        <button
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
          onClick={() => addStage("SPLIT")}
          type="button"
        >
          Add split
        </button>
        <button
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
          onClick={() => addStage("JOIN")}
          type="button"
        >
          Add join
        </button>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {orderedStages.map((stage) => {
          const routes = routing.routes.filter(
            (route) => route.fromStageId === stage.id,
          );
          return (
            <fieldset
              className="rounded-xl border border-slate-200 p-4"
              data-stage-kind={stage.kind}
              key={stage.id}
            >
              <legend className="px-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                {stage.kind} stage
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-medium text-slate-800">
                  Name
                  <input
                    className={inputClass}
                    onChange={(event) =>
                      updateStage(stage.id, { name: event.target.value })
                    }
                    value={stage.name}
                  />
                </label>
                <label className="text-sm font-medium text-slate-800">
                  Kind
                  <select
                    className={inputClass}
                    onChange={(event) =>
                      updateStage(stage.id, {
                        kind: event.target.value as RoutingStage["kind"],
                      })
                    }
                    value={stage.kind}
                  >
                    {STAGE_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {kind}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-medium text-slate-800">
                  Projected status
                  <select
                    className={inputClass}
                    onChange={(event) =>
                      updateStage(stage.id, {
                        statusId: event.target.value || null,
                      })
                    }
                    value={stage.statusId ?? ""}
                  >
                    <option value="">No status change</option>
                    {options.statuses.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-medium text-slate-800">
                  Sort order
                  <input
                    className={inputClass}
                    min={0}
                    onChange={(event) =>
                      updateStage(stage.id, {
                        sortOrder: Number(event.target.value),
                      })
                    }
                    type="number"
                    value={stage.sortOrder}
                  />
                </label>
              </div>

              {stage.kind === "TASK" && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-medium text-slate-800">
                    Action key
                    <select
                      className={inputClass}
                      onChange={(event) =>
                        updateStage(stage.id, {
                          actionKey: event.target
                            .value as RoutingStage["actionKey"],
                        })
                      }
                      value={stage.actionKey ?? ""}
                    >
                      {ACTION_VALUES.map((action) => (
                        <option key={action} value={action}>
                          {action}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-medium text-slate-800">
                    Assignee order
                    <select
                      className={inputClass}
                      onChange={(event) =>
                        updateStage(stage.id, {
                          assigneeMode: event.target
                            .value as RoutingStage["assigneeMode"],
                        })
                      }
                      value={stage.assigneeMode}
                    >
                      {ASSIGNEE_MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {mode}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-medium text-slate-800">
                    Required approvals
                    <input
                      className={inputClass}
                      min={1}
                      onChange={(event) =>
                        updateStage(stage.id, {
                          requiredApprovals: Number(event.target.value),
                        })
                      }
                      type="number"
                      value={stage.requiredApprovals ?? 1}
                    />
                  </label>
                </div>
              )}

              {stage.kind === "JOIN" && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-medium text-slate-800">
                    Join mode
                    <select
                      className={inputClass}
                      onChange={(event) =>
                        updateStage(stage.id, {
                          joinMode: event.target
                            .value as RoutingStage["joinMode"],
                        })
                      }
                      value={stage.joinMode ?? "ALL"}
                    >
                      {JOIN_MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {mode}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-medium text-slate-800">
                    Quorum
                    <input
                      className={inputClass}
                      min={1}
                      onChange={(event) =>
                        updateStage(stage.id, {
                          quorum: Number(event.target.value),
                        })
                      }
                      type="number"
                      value={stage.quorum ?? 1}
                    />
                  </label>
                </div>
              )}

              <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-700">
                {[
                  ["requiresRemarks", "Remarks"],
                  ["requiresClosureDocument", "Closure document"],
                  ["requiresSupportingDocument", "Supporting document"],
                  ["isActive", "Active"],
                ].map(([field, label]) => (
                  <label
                    className="inline-flex items-center gap-1.5"
                    key={field}
                  >
                    <input
                      checked={Boolean(stage[field as keyof RoutingStage])}
                      onChange={(event) =>
                        updateStage(stage.id, {
                          [field]: event.target.checked,
                        } as Partial<RoutingStage>)
                      }
                      type="checkbox"
                    />
                    {label}
                  </label>
                ))}
              </div>

              {stage.kind === "TASK" && (
                <div className="mt-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                      Assignees
                    </h3>
                    <button
                      className="text-xs font-medium text-teal-800"
                      onClick={() => addAssignee(stage.id)}
                      type="button"
                    >
                      + Add assignee
                    </button>
                  </div>
                  <div className="mt-2 space-y-2">
                    {[...stage.assignees]
                      .sort((left, right) => left.order - right.order)
                      .map((assignee, index) => (
                        <div
                          className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 sm:grid-cols-[9rem_1fr_auto]"
                          key={assignee.id}
                        >
                          <select
                            aria-label={`Assignee kind ${index + 1}`}
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                            onChange={(event) => {
                              const kind = event.target
                                .value as RoutingAssignee["kind"];
                              updateAssignee(stage.id, assignee.id, {
                                kind,
                                systemRoleId: null,
                                customRoleId: null,
                                departmentId: null,
                                userId: null,
                              });
                            }}
                            value={assignee.kind}
                          >
                            {ASSIGNEE_KINDS.map((kind) => (
                              <option key={kind} value={kind}>
                                {kind}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={`Assignee target ${index + 1}`}
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                            onChange={(event) => {
                              const value = event.target.value || null;
                              updateAssignee(stage.id, assignee.id, {
                                systemRoleId:
                                  assignee.kind === "SYSTEM_ROLE"
                                    ? value
                                    : null,
                                customRoleId:
                                  assignee.kind === "CUSTOM_ROLE"
                                    ? value
                                    : null,
                                departmentId:
                                  assignee.kind === "DEPARTMENT" ? value : null,
                                userId: assignee.kind === "USER" ? value : null,
                              });
                            }}
                            value={
                              assignee.systemRoleId ??
                              assignee.customRoleId ??
                              assignee.departmentId ??
                              assignee.userId ??
                              ""
                            }
                          >
                            <option value="">Select target</option>
                            {(assignee.kind === "SYSTEM_ROLE"
                              ? options.roles
                              : assignee.kind === "CUSTOM_ROLE"
                                ? options.customRoles
                                : assignee.kind === "DEPARTMENT"
                                  ? options.departments
                                  : options.users
                            ).map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center gap-1">
                            <button
                              aria-label={`Insert assignee before ${index + 1}`}
                              className="rounded p-1 text-slate-500 hover:bg-slate-200"
                              onClick={() => addAssignee(stage.id, index)}
                              type="button"
                            >
                              <Plus size={14} />
                            </button>
                            <button
                              aria-label={`Move assignee ${index + 1} up`}
                              className="rounded p-1 text-slate-500 hover:bg-slate-200"
                              onClick={() =>
                                moveAssignee(stage.id, assignee.id, -1)
                              }
                              type="button"
                            >
                              <ArrowUp size={14} />
                            </button>
                            <button
                              aria-label={`Move assignee ${index + 1} down`}
                              className="rounded p-1 text-slate-500 hover:bg-slate-200"
                              onClick={() =>
                                moveAssignee(stage.id, assignee.id, 1)
                              }
                              type="button"
                            >
                              <ArrowDown size={14} />
                            </button>
                            <button
                              aria-label={`Remove assignee ${index + 1}`}
                              className="rounded p-1 text-red-600 hover:bg-red-50"
                              onClick={() =>
                                removeAssignee(stage.id, assignee.id)
                              }
                              type="button"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    {stage.assignees.length === 0 && (
                      <p className="text-xs text-slate-500">
                        No assignees yet; add a system role, custom role,
                        department or named user.
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    Outgoing routes
                  </h3>
                  <button
                    className="text-xs font-medium text-teal-800"
                    onClick={() => addRoute(stage.id)}
                    type="button"
                  >
                    + Add route
                  </button>
                </div>
                <div className="mt-2 space-y-2">
                  {routes.map((route) => (
                    <div
                      className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2"
                      key={route.id}
                    >
                      <div className="grid gap-2 sm:grid-cols-3">
                        <select
                          aria-label="Route target"
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                          onChange={(event) =>
                            updateRoute(route.id, {
                              toStageId: event.target.value,
                            })
                          }
                          value={route.toStageId}
                        >
                          {stageOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Route kind"
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                          onChange={(event) =>
                            updateRoute(route.id, {
                              kind: event.target.value as RoutingRoute["kind"],
                            })
                          }
                          value={route.kind}
                        >
                          {ROUTE_KINDS.map((kind) => (
                            <option key={kind} value={kind}>
                              {kind}
                            </option>
                          ))}
                        </select>
                        <input
                          aria-label="Route order"
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                          min={0}
                          onChange={(event) =>
                            updateRoute(route.id, {
                              order: Number(event.target.value),
                            })
                          }
                          type="number"
                          value={route.order}
                        />
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className="text-[11px] font-medium text-slate-600">
                          Project conditions
                          <select
                            aria-label="Route projects"
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                            multiple
                            onChange={(event) =>
                              updateRoute(route.id, {
                                condition: {
                                  projectIds: [
                                    ...event.target.selectedOptions,
                                  ].map((option) => option.value),
                                  documentTypeIds:
                                    route.condition?.documentTypeIds ?? [],
                                },
                              })
                            }
                            value={route.condition?.projectIds ?? []}
                          >
                            {options.projects.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="text-[11px] font-medium text-slate-600">
                          Document type conditions
                          <select
                            aria-label="Route document types"
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                            multiple
                            onChange={(event) =>
                              updateRoute(route.id, {
                                condition: {
                                  projectIds: route.condition?.projectIds ?? [],
                                  documentTypeIds: [
                                    ...event.target.selectedOptions,
                                  ].map((option) => option.value),
                                },
                              })
                            }
                            value={route.condition?.documentTypeIds ?? []}
                          >
                            {options.documentTypes.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            checked={route.isDefault}
                            onChange={(event) =>
                              updateRoute(route.id, {
                                isDefault: event.target.checked,
                              })
                            }
                            type="checkbox"
                          />
                          Default / fallback
                        </label>
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            checked={route.isActive}
                            onChange={(event) =>
                              updateRoute(route.id, {
                                isActive: event.target.checked,
                              })
                            }
                            type="checkbox"
                          />
                          Active
                        </label>
                        <button
                          className="ml-auto inline-flex items-center gap-1 text-red-700"
                          onClick={() =>
                            setRouting({
                              ...routing,
                              routes: routing.routes.filter(
                                (item) => item.id !== route.id,
                              ),
                            })
                          }
                          type="button"
                        >
                          <Trash2 size={13} /> Remove route
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                <button
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                  onClick={() => moveStage(stage.id, -1)}
                  type="button"
                >
                  <ArrowUp className="inline" size={12} /> Move up
                </button>
                <button
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                  onClick={() => moveStage(stage.id, 1)}
                  type="button"
                >
                  <ArrowDown className="inline" size={12} /> Move down
                </button>
                <button
                  className="ml-auto rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-700"
                  onClick={() => removeStage(stage.id)}
                  type="button"
                >
                  Remove stage
                </button>
              </div>
            </fieldset>
          );
        })}
      </div>

      <div
        aria-label="Semantic routing graph"
        className="rounded-xl border border-slate-200 bg-slate-50 p-3"
      >
        <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
          Semantic graph
        </h3>
        <ol className="mt-2 space-y-1 text-sm text-slate-800">
          {orderedStages.map((stage) => {
            const routes = routing.routes.filter(
              (route) => route.fromStageId === stage.id,
            );
            return (
              <li key={stage.id}>
                <span className="font-medium">{stage.kind}</span>{" "}
                <span>{stage.name}</span>
                {routes.length > 0 ? (
                  <span className="text-slate-600">
                    {" → "}
                    {routes
                      .map(
                        (route) =>
                          `${routing.stages.find((item) => item.id === route.toStageId)?.name ?? route.toStageId} (${route.kind}${route.isDefault ? ", default" : ""})`,
                      )
                      .join(", ")}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>

      <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4">
        <form action={saveAction}>
          <input name="routing" type="hidden" value={JSON.stringify(routing)} />
          <button className={primaryButtonClasses} disabled={savePending}>
            {savePending ? "Saving…" : "Save routing draft"}
          </button>
        </form>
        <form action={validateAction}>
          <button
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800"
            disabled={validatePending}
          >
            {validatePending ? "Validating…" : "Validate routing"}
          </button>
        </form>
        <form action={publishAction}>
          <button
            className="rounded-lg border border-teal-700 bg-teal-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            disabled={publishPending || savePending || dirty}
            title={
              dirty ? "Save the routing draft before publishing." : undefined
            }
          >
            {publishPending ? "Publishing…" : "Publish validated configuration"}
          </button>
        </form>
        <form action={convertAction}>
          <button
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800"
            disabled={convertPending}
          >
            {convertPending ? "Converting…" : "Convert transition matrix"}
          </button>
        </form>
      </div>
      <FormState state={saveState} />
      <FormState state={validateState} />
      <FormState state={publishState} />
      <FormState state={convertState} />
    </section>
  );
}

function FormState({ state }: { state: ConfigFormState }) {
  if (!state.message && (!state.warnings || state.warnings.length === 0)) {
    return null;
  }
  return (
    <div aria-live="polite" className="space-y-1 text-sm" role="status">
      {state.message ? (
        <p
          className={
            state.message.toLowerCase().includes("invalid") ||
            state.message.toLowerCase().includes("failed")
              ? "text-red-700"
              : "text-slate-700"
          }
        >
          {state.message}
        </p>
      ) : null}
      {state.warnings?.map((warning) => (
        <p className="text-xs text-amber-800" key={warning}>
          {warning}
        </p>
      ))}
    </div>
  );
}
