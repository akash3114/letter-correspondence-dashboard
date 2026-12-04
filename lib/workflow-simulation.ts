import type { Action, RoleKey } from "@/generated/prisma/client";
import { can } from "@/lib/authz";
import {
  activeAssignees,
  evaluateJoin,
  routingInboundRoutes,
  routingOutboundRoutes,
  routingStageById,
  selectRoutes,
  targetMatchesAssignee,
  type RoutingAssignee,
  type RoutingStage,
  type WorkflowRouting,
} from "@/lib/workflow-routing";
import {
  plainActionLabel,
  plainAssigneeLabel,
  plainConditionLabel,
  plainJoinLabel,
  type WorkflowDesignerOptions,
  type WorkflowPersonOption,
  type WorkflowStatusOption,
} from "@/lib/workflow-usability";

/**
 * Pure, read-only walk through a draft workflow. It never imports the database
 * or writes state; the admin Server Action loads real records and passes them
 * in. This is the same graph the runtime engine executes.
 */

export type SimulationMatter = {
  label: string;
  entityId: string;
  projectId: string;
  projectName: string;
  claimTypeId: string;
  claimTypeName: string;
  statusId: string;
  statusName: string;
  statusCategory: "OPEN" | "CLOSED";
  cleanDocumentTypeIds: string[];
  cleanDocumentIds: string[];
  closureDocumentIds: string[];
  lastSubmitUserId?: string | null;
};

export type WorkflowSimulationInput = {
  routing: WorkflowRouting;
  statuses: WorkflowStatusOption[];
  people: WorkflowPersonOption[];
  matter: SimulationMatter;
  /** Optional labels for roles, teams, projects and document types. */
  options?: WorkflowDesignerOptions;
  actorId?: string;
  mode?: "new" | "reopen";
};

export type WorkflowSimulationEventKind =
  | "start"
  | "step"
  | "approval"
  | "branch"
  | "wait"
  | "finish"
  | "blocker"
  | "note";

export type WorkflowSimulationEvent = {
  kind: WorkflowSimulationEventKind;
  title: string;
  detail?: string;
  people?: string[];
  statusName?: string;
};

export type WorkflowSimulationResult = {
  ok: boolean;
  events: WorkflowSimulationEvent[];
  blockers: string[];
  finalStatusName: string;
  usedDraft: true;
};

const SELF_VERIFY_BLOCKED: ReadonlySet<Action> = new Set([
  "verify",
  "approve",
  "close",
]);

const REOPEN_ACTIONS: ReadonlySet<Action> = new Set([
  "reopen",
  "reopen_request",
]);

function candidateMatcher(
  assignee: RoutingAssignee,
  person: WorkflowPersonOption,
): boolean {
  return targetMatchesAssignee(assignee, {
    id: person.value,
    roleId: person.roleId,
    customRoleId: person.customRoleId,
    departmentId: person.departmentId,
  });
}

function eligiblePeople(
  stage: RoutingStage,
  assignee: RoutingAssignee,
  input: WorkflowSimulationInput,
): WorkflowPersonOption[] {
  const action = stage.actionKey;
  if (!action) return [];
  const scope = {
    entityId: input.matter.entityId,
    projectId: input.matter.projectId,
    claimTypeId: input.matter.claimTypeId,
  };
  return input.people.filter((person) => {
    if (!person.isActive || !candidateMatcher(assignee, person)) return false;
    if (
      SELF_VERIFY_BLOCKED.has(action) &&
      input.matter.lastSubmitUserId === person.value
    ) {
      return false;
    }
    return can(
      {
        role: {
          key: person.roleKey as RoleKey,
          permissions: person.actions.map((permission) => ({
            action: permission,
          })),
        },
        scopeGrants: person.scopeGrants,
      },
      action,
      scope,
    );
  });
}

function allMatchingPeople(
  stage: RoutingStage,
  input: WorkflowSimulationInput,
): { assignee: RoutingAssignee; people: WorkflowPersonOption[] }[] {
  return activeAssignees(stage).map((assignee) => ({
    assignee,
    people: eligiblePeople(stage, assignee, input),
  }));
}

export function simulateWorkflow(
  input: WorkflowSimulationInput,
): WorkflowSimulationResult {
  const events: WorkflowSimulationEvent[] = [];
  const blockers: string[] = [];
  const arrivals = new Map<string, Set<string>>();
  const advancedJoins = new Set<string>();
  const labels: WorkflowDesignerOptions = input.options ?? {
    statuses: input.statuses,
    roles: [],
    customRoles: [],
    departments: [],
    users: [],
    projects: [
      { value: input.matter.projectId, label: input.matter.projectName },
    ],
    documentTypes: [],
    people: input.people,
  };
  let finalStatusName = input.matter.statusName;

  function statusName(stage: RoutingStage): string {
    return (
      input.statuses.find((status) => status.value === stage.statusId)?.label ??
      input.matter.statusName
    );
  }

  function routeContext() {
    return {
      matter: { projectId: input.matter.projectId },
      cleanDocumentTypeIds: input.matter.cleanDocumentTypeIds,
    };
  }

  function walk(
    stageId: string,
    viaRouteId: string | null,
    trail: Set<string>,
  ) {
    if (trail.has(stageId)) return;
    const stage = routingStageById(input.routing, stageId);
    if (!stage || !stage.isActive) return;
    const nextTrail = new Set(trail).add(stageId);

    if (stage.kind === "START") {
      events.push({
        kind: "start",
        title: "Claim starts",
        detail: `${input.matter.label} · ${input.matter.projectName} · ${statusName(stage)}`,
        statusName: statusName(stage),
      });
      for (const route of routingOutboundRoutes(input.routing, stage.id)) {
        walk(route.toStageId, route.id, nextTrail);
      }
      return;
    }

    if (stage.kind === "END") {
      finalStatusName = statusName(stage);
      events.push({
        kind: "finish",
        title: "Finished",
        detail: `${input.matter.label} becomes ${finalStatusName}.`,
        statusName: finalStatusName,
      });
      return;
    }

    if (stage.kind === "SPLIT") {
      const selected = selectRoutes(input.routing, stage.id, routeContext());
      if (selected.length === 0) {
        const blocker = `“${stage.name}” has no path that matches this claim.`;
        blockers.push(blocker);
        events.push({
          kind: "blocker",
          title: "Path blocked",
          detail: blocker,
        });
        return;
      }
      const exclusive = selected[0]?.kind === "EXCLUSIVE";
      if (exclusive) {
        const chosen = selected[0]!;
        const target = routingStageById(input.routing, chosen.toStageId);
        const condition = plainConditionLabel(chosen.condition, labels);
        events.push({
          kind: "branch",
          title: `Decision: ${stage.name}`,
          detail: `Took “${target?.name ?? "next step"}” because ${condition}.`,
        });
        walk(chosen.toStageId, chosen.id, nextTrail);
      } else {
        events.push({
          kind: "branch",
          title: `Decision: ${stage.name}`,
          detail: `At the same time: ${selected
            .map(
              (route) => routingStageById(input.routing, route.toStageId)?.name,
            )
            .filter(Boolean)
            .join(", ")}.`,
        });
        for (const route of selected) {
          walk(route.toStageId, route.id, nextTrail);
        }
      }
      return;
    }

    if (stage.kind === "JOIN") {
      const inbound = routingInboundRoutes(input.routing, stage.id);
      const arrived = arrivals.get(stage.id) ?? new Set<string>();
      if (viaRouteId) arrived.add(viaRouteId);
      arrivals.set(stage.id, arrived);
      const evaluation = evaluateJoin(
        stage.joinMode ?? "ALL",
        stage.quorum,
        inbound.map((route) => route.id),
        [...arrived],
      );
      events.push({
        kind: "wait",
        title: `Wait for paths: ${stage.name}`,
        detail: `${evaluation.arrived} of ${evaluation.required} needed. ${plainJoinLabel(
          stage.joinMode,
          stage.quorum,
        )}.`,
      });
      if (!evaluation.satisfied) return;
      if (advancedJoins.has(stage.id)) return;
      advancedJoins.add(stage.id);
      for (const route of routingOutboundRoutes(input.routing, stage.id)) {
        walk(route.toStageId, route.id, nextTrail);
      }
      return;
    }

    // TASK
    const action = stage.actionKey;
    if (!action) {
      blockers.push(`“${stage.name}” does not say what happens.`);
      events.push({
        kind: "blocker",
        title: "Step blocked",
        detail: `“${stage.name}” does not say what happens.`,
      });
      return;
    }
    if (
      stage.requiresClosureDocument &&
      input.matter.closureDocumentIds.length === 0
    ) {
      blockers.push(
        `“${stage.name}” needs a closing document, but this claim has none.`,
      );
      events.push({
        kind: "blocker",
        title: "Step blocked",
        detail: `“${stage.name}” needs a closing document, but this claim has none.`,
      });
      return;
    }
    if (
      stage.requiresSupportingDocument &&
      input.matter.cleanDocumentIds.length === 0
    ) {
      blockers.push(
        `“${stage.name}” needs a clean supporting document on the claim.`,
      );
      events.push({
        kind: "blocker",
        title: "Step blocked",
        detail: `“${stage.name}” needs a clean supporting document on the claim.`,
      });
      return;
    }
    const matches = allMatchingPeople(stage, input);
    if (matches.length === 0) {
      blockers.push(`“${stage.name}” has no people or teams assigned.`);
      events.push({
        kind: "blocker",
        title: "Step blocked",
        detail: `“${stage.name}” has no people or teams assigned.`,
      });
      return;
    }
    const required = Math.min(
      Math.max(stage.requiredApprovals ?? matches.length, 1),
      matches.length,
    );
    const used = new Set<string>();
    const approved: WorkflowPersonOption[] = [];
    if (stage.assigneeMode === "SEQUENTIAL") {
      for (const match of matches.slice(0, required)) {
        const person = match.people.find(
          (candidate) => !used.has(candidate.value),
        );
        if (!person) {
          blockers.push(
            `No one can ${plainActionLabel(action).toLowerCase()} “${stage.name}”. The next person or team in the order has no eligible member.`,
          );
          break;
        }
        used.add(person.value);
        approved.push(person);
      }
    } else {
      // Parallel approvals may be satisfied by any eligible assignee entries,
      // so search every group instead of stopping at the first empty one.
      for (const match of matches) {
        if (approved.length >= required) break;
        const person = match.people.find(
          (candidate) => !used.has(candidate.value),
        );
        if (person) {
          used.add(person.value);
          approved.push(person);
        }
      }
      if (approved.length < required) {
        blockers.push(
          `No one can ${plainActionLabel(action).toLowerCase()} “${stage.name}”. There are not enough eligible people to meet the number who must approve.`,
        );
      }
    }
    events.push({
      kind: "step",
      title: `Step: ${stage.name}`,
      detail: `${plainActionLabel(action)} · ${matches
        .map((match) => plainAssigneeLabel(match.assignee, labels))
        .join(", ")} · ${
        stage.assigneeMode === "SEQUENTIAL"
          ? "one after another"
          : "at the same time"
      } · ${required} ${required === 1 ? "approval" : "approvals"} needed.`,
      people: matches.flatMap((match) =>
        match.people.map((person) => person.label),
      ),
    });
    if (input.actorId) {
      const actor = input.people.find(
        (person) => person.value === input.actorId,
      );
      const actorCanAct = matches.some((match) =>
        match.people.some((person) => person.value === input.actorId),
      );
      if (actor && !actorCanAct) {
        events.push({
          kind: "note",
          title: `${actor.label} cannot act at this step`,
          detail:
            "They are not an eligible approver here, or they submitted the claim and cannot approve their own submission.",
        });
      }
    }
    if (approved.length < required) {
      events.push({
        kind: "blocker",
        title: "Step blocked",
        detail: `“${stage.name}” still needs ${required - approved.length} more ${
          required - approved.length === 1 ? "approval" : "approvals"
        }.`,
      });
      return;
    }
    events.push({
      kind: "approval",
      title: `Approved: ${stage.name}`,
      detail: `${approved.map((person) => person.label).join(", ")} · ${approved.length} of ${required} approvals.`,
      people: approved.map((person) => person.label),
    });

    const next = routingOutboundRoutes(input.routing, stage.id);
    if (next.length === 0) {
      blockers.push(`“${stage.name}” has no next step.`);
      events.push({
        kind: "blocker",
        title: "Step blocked",
        detail: `“${stage.name}” has no next step.`,
      });
      return;
    }
    if (next.length > 1) {
      events.push({
        kind: "note",
        title: "Multiple next steps",
        detail: `“${stage.name}” leads to more than one step. The first path is used.`,
      });
    }
    walk(next[0]!.toStageId, next[0]!.id, nextTrail);
  }

  if (input.mode === "reopen") {
    if (input.matter.statusCategory !== "CLOSED") {
      blockers.push("This claim is not closed, so it cannot be reopened.");
    } else {
      const reopenStage = input.routing.stages.find(
        (stage) =>
          stage.kind === "TASK" &&
          stage.isActive &&
          stage.statusId === input.matter.statusId &&
          Boolean(stage.actionKey) &&
          REOPEN_ACTIONS.has(stage.actionKey!),
      );
      if (!reopenStage) {
        blockers.push("There is no reopen step for this closed claim.");
      } else {
        events.push({
          kind: "start",
          title: "Closed claim",
          detail: `${input.matter.label} is closed. ${plainActionLabel(reopenStage.actionKey ?? "reopen")}.`,
          statusName: input.matter.statusName,
        });
        walk(reopenStage.id, null, new Set());
      }
    }
  } else {
    walk(input.routing.entryStageId, null, new Set());
  }

  if (
    blockers.length === 0 &&
    !events.some((event) => event.kind === "finish")
  ) {
    blockers.push("The workflow did not reach a finish.");
  }

  return {
    ok: blockers.length === 0,
    events,
    blockers: [...new Set(blockers)],
    finalStatusName,
    usedDraft: true,
  };
}
