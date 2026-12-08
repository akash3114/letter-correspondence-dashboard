import type { Action, RoleKey } from "@/generated/prisma/client";
import { canAny } from "@/lib/authz";
import {
  routingInboundRoutes,
  routingOutboundRoutes,
  routingStageById,
  validateWorkflowRouting,
  type RoutingAssignee,
  type RoutingRoute,
  type RoutingStage,
  type RoutingStatus,
  type WorkflowRouting,
} from "@/lib/workflow-routing";

/**
 * Client-safe plain-language layer for the guided workflow editor. The runtime
 * engine continues to use lib/workflow-routing.ts unchanged.
 */

export type WorkflowOption = {
  value: string;
  label: string;
  key?: string;
};

export type WorkflowStatusOption = WorkflowOption & {
  category: "OPEN" | "CLOSED";
  isInitial: boolean;
  isActive?: boolean;
};

export type WorkflowPersonOption = {
  value: string;
  label: string;
  roleId: string;
  roleKey: string;
  roleName: string;
  customRoleId: string | null;
  departmentId: string | null;
  isActive: boolean;
  actions: Action[];
  scopeGrants: {
    effect: "ALLOW" | "DENY";
    entityId: string | null;
    projectId: string | null;
    claimTypeId: string | null;
    actions: Action[];
  }[];
};

export type WorkflowDesignerOptions = {
  statuses: WorkflowStatusOption[];
  roles: WorkflowOption[];
  customRoles: WorkflowOption[];
  departments: WorkflowOption[];
  users: WorkflowOption[];
  projects: WorkflowOption[];
  documentTypes: WorkflowOption[];
  people: WorkflowPersonOption[];
};

export type WorkflowTemplate = {
  id:
    | "submit-review-close"
    | "simple-approval"
    | "parallel-sign-off"
    | "ordered-approvals"
    | "project-document-branch"
    | "reopen";
  title: string;
  description: string;
  bestFor: string;
  build: (options: WorkflowDesignerOptions) => WorkflowRouting;
};

const ACTION_LABELS: Record<Action, string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  upload: "Upload",
  download: "Download",
  submit: "Submit for review",
  verify: "Verify",
  approve: "Approve",
  close: "Close claim",
  reopen: "Reopen claim",
  reopen_request: "Ask to reopen",
  export: "Export",
  view_audit: "View history",
  configure: "Configure",
};

export function plainActionLabel(action: Action): string {
  return ACTION_LABELS[action] ?? "Continue";
}

export function plainJoinLabel(
  mode: "ALL" | "ANY" | "QUORUM" | null | undefined,
  quorum: number | null | undefined,
): string {
  if (mode === "ANY") return "Wait for any one path";
  if (mode === "QUORUM") {
    return `Wait for ${Math.max(quorum ?? 1, 1)} path${(quorum ?? 1) === 1 ? "" : "s"}`;
  }
  return "Wait for every path";
}

export function plainAssigneeLabel(
  assignee: RoutingAssignee,
  options: WorkflowDesignerOptions,
): string {
  if (assignee.kind === "SYSTEM_ROLE") {
    return `${optionLabel(options.roles, assignee.systemRoleId)} role`;
  }
  if (assignee.kind === "CUSTOM_ROLE") {
    return `${optionLabel(options.customRoles, assignee.customRoleId)} role`;
  }
  if (assignee.kind === "DEPARTMENT") {
    return `${optionLabel(options.departments, assignee.departmentId)} team`;
  }
  return optionLabel(options.users, assignee.userId);
}

export function plainConditionLabel(
  condition: RoutingRoute["condition"],
  options: WorkflowDesignerOptions,
): string {
  const projects = (condition?.projectIds ?? []).map((id) =>
    optionLabel(options.projects, id),
  );
  const documents = (condition?.documentTypeIds ?? []).map((id) =>
    optionLabel(options.documentTypes, id),
  );
  const parts = [...projects, ...documents];
  return parts.length > 0 ? parts.join(" · ") : "Every claim (fallback path)";
}

function optionLabel(
  options: readonly WorkflowOption[],
  value: string | null | undefined,
): string {
  if (!value) return "Not selected";
  return options.find((option) => option.value === value)?.label ?? "Removed";
}

function statusById(
  options: WorkflowDesignerOptions,
  value: string | null | undefined,
): WorkflowStatusOption | undefined {
  return value
    ? options.statuses.find((status) => status.value === value)
    : undefined;
}

function pickStatuses(options: WorkflowDesignerOptions) {
  const open = options.statuses.filter((status) => status.category === "OPEN");
  const closed = options.statuses.filter(
    (status) => status.category === "CLOSED",
  );
  const initial =
    open.find((status) => status.isInitial) ?? open[0] ?? options.statuses[0];
  const review =
    open.find((status) => status.value !== initial?.value) ?? initial;
  const closedStatus = closed[0] ?? options.statuses.at(-1);
  return { initial, review, closed: closedStatus };
}

function targetList(
  options: WorkflowDesignerOptions,
  count: number,
): RoutingAssignee[] {
  const roleHasMember = (roleId: string) =>
    options.people.some(
      (person) => person.isActive && person.roleId === roleId,
    );
  const orderedRoles = [
    ...options.roles.filter((role) => role.key !== "SUPER_ADMIN"),
    ...options.roles.filter((role) => role.key === "SUPER_ADMIN"),
  ];
  const rolesWithMembers = orderedRoles.filter((role) =>
    roleHasMember(role.value),
  );
  const roles = rolesWithMembers.length > 0 ? rolesWithMembers : orderedRoles;
  const candidates: {
    kind: RoutingAssignee["kind"];
    id: string;
    label: string;
  }[] = [
    ...roles.map((role) => ({
      kind: "SYSTEM_ROLE" as const,
      id: role.value,
      label: role.label,
    })),
    ...options.departments.map((team) => ({
      kind: "DEPARTMENT" as const,
      id: team.value,
      label: team.label,
    })),
    ...options.users.map((user) => ({
      kind: "USER" as const,
      id: user.value,
      label: user.label,
    })),
  ];
  return candidates.slice(0, Math.max(count, 1)).map((candidate, index) => ({
    id: `assignee-${candidate.kind.toLowerCase()}-${index}`,
    kind: candidate.kind,
    systemRoleId: candidate.kind === "SYSTEM_ROLE" ? candidate.id : null,
    customRoleId: null,
    departmentId: candidate.kind === "DEPARTMENT" ? candidate.id : null,
    userId: candidate.kind === "USER" ? candidate.id : null,
    order: index,
    isActive: true,
  }));
}

function stageBase(
  kind: RoutingStage["kind"],
  id: string,
  key: string,
  name: string,
  sortOrder: number,
  statusId: string | null,
): RoutingStage {
  return {
    id,
    key,
    kind,
    name,
    statusId,
    sortOrder,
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
  };
}

function taskStage(
  id: string,
  key: string,
  name: string,
  sortOrder: number,
  statusId: string | null,
  actionKey: Action,
  assignees: RoutingAssignee[],
  overrides: Partial<RoutingStage> = {},
): RoutingStage {
  return {
    ...stageBase("TASK", id, key, name, sortOrder, statusId),
    actionKey,
    assignees,
    ...overrides,
  };
}

function route(
  id: string,
  fromStageId: string,
  toStageId: string,
  kind: RoutingRoute["kind"] = "SEQUENTIAL",
  order = 0,
  condition: RoutingRoute["condition"] = null,
): RoutingRoute {
  return {
    id,
    fromStageId,
    toStageId,
    kind,
    order,
    isDefault: kind === "EXCLUSIVE" && !condition,
    isActive: true,
    condition,
  };
}

function linearTemplate(
  options: WorkflowDesignerOptions,
  mode: "simple" | "parallel" | "ordered" | "submit-review-close",
): WorkflowRouting {
  const { initial, review, closed } = pickStatuses(options);
  const start = stageBase(
    "START",
    "start",
    "start",
    "Start here",
    0,
    initial?.value ?? null,
  );
  const submitAssignees = targetList(options, 1);
  const submitRoleId = submitAssignees[0]?.systemRoleId ?? null;
  const submit = taskStage(
    "submit",
    "submit",
    "Submit",
    1,
    initial?.value ?? null,
    "submit",
    submitAssignees,
    {
      requiresRemarks: true,
      requiresSupportingDocument: true,
    },
  );
  const reviewerPool = targetList(
    options,
    mode === "parallel" || mode === "ordered" ? 3 : 2,
  ).filter((assignee) => assignee.systemRoleId !== submitRoleId);
  const approveAssignees = (
    reviewerPool.length > 0 ? reviewerPool : targetList(options, 1)
  ).slice(0, mode === "parallel" || mode === "ordered" ? 2 : 1);
  const approve = taskStage(
    "approve",
    "approve",
    mode === "parallel" ? "Sign off" : "Review",
    2,
    review?.value ?? initial?.value ?? null,
    "approve",
    approveAssignees,
    {
      assigneeMode: mode === "ordered" ? "SEQUENTIAL" : "PARALLEL",
      requiredApprovals: mode === "simple" ? 1 : null,
    },
  );
  const stages = [start, submit, approve];
  const routes = [
    route("route-start", start.id, submit.id),
    route("route-submit", submit.id, approve.id),
  ];
  if (mode === "submit-review-close") {
    const close = taskStage(
      "close",
      "close",
      "Close",
      3,
      review?.value ?? initial?.value ?? null,
      "close",
      reviewerPool.length > 0
        ? reviewerPool.slice(0, 1)
        : targetList(options, 1),
      { requiresRemarks: true, requiresClosureDocument: true },
    );
    stages.push(close);
    routes.push(route("route-approve", approve.id, close.id));
    const end = stageBase(
      "END",
      "finish",
      "finish",
      "Finished",
      4,
      closed?.value ?? null,
    );
    stages.push(end);
    routes.push(route("route-close", close.id, end.id));
  } else {
    const end = stageBase(
      "END",
      "finish",
      "finish",
      "Finished",
      3,
      closed?.value ?? null,
    );
    stages.push(end);
    routes.push(route("route-approve", approve.id, end.id));
  }
  return { version: 1, entryStageId: start.id, stages, routes };
}

function branchTemplate(options: WorkflowDesignerOptions): WorkflowRouting {
  const { initial, review, closed } = pickStatuses(options);
  const start = stageBase(
    "START",
    "start",
    "start",
    "Start here",
    0,
    initial?.value ?? null,
  );
  const submit = taskStage(
    "submit",
    "submit",
    "Submit",
    1,
    initial?.value ?? null,
    "submit",
    targetList(options, 1),
    { requiresRemarks: true, requiresSupportingDocument: true },
  );
  const split = stageBase(
    "SPLIT",
    "decision",
    "decision",
    "Choose a path",
    2,
    null,
  );
  const pathOne = taskStage(
    "path-project",
    "path-project",
    "Project review",
    3,
    review?.value ?? initial?.value ?? null,
    "approve",
    targetList(options, 1),
    { requiredApprovals: 1 },
  );
  const secondPathAssignees = targetList(options, 2).slice(1);
  const pathTwo = taskStage(
    "path-document",
    "path-document",
    "Document review",
    4,
    review?.value ?? initial?.value ?? null,
    "approve",
    secondPathAssignees.length > 0
      ? secondPathAssignees
      : targetList(options, 1),
    { requiredApprovals: 1 },
  );
  const join = {
    ...stageBase("JOIN", "wait", "wait", "Wait for the chosen path", 5, null),
    joinMode: "ANY" as const,
    quorum: 1,
  };
  const end = stageBase(
    "END",
    "finish",
    "finish",
    "Finished",
    6,
    closed?.value ?? null,
  );
  const projectId = options.projects[0]?.value;
  const documentTypeId = options.documentTypes[0]?.value;
  return {
    version: 1,
    entryStageId: start.id,
    stages: [start, submit, split, pathOne, pathTwo, join, end],
    routes: [
      route("route-start", start.id, submit.id),
      route("route-submit", submit.id, split.id),
      route("route-path-project", split.id, pathOne.id, "EXCLUSIVE", 0, {
        projectIds: projectId ? [projectId] : [],
        documentTypeIds: documentTypeId ? [documentTypeId] : [],
      }),
      route("route-path-document", split.id, pathTwo.id, "EXCLUSIVE", 1, null),
      route("route-project-wait", pathOne.id, join.id),
      route("route-document-wait", pathTwo.id, join.id),
      route("route-wait-end", join.id, end.id),
    ],
  };
}

function reopenTemplate(options: WorkflowDesignerOptions): WorkflowRouting {
  const base = linearTemplate(options, "simple");
  const { review, closed } = pickStatuses(options);
  const reopen = taskStage(
    "reopen",
    "reopen",
    "Reopen claim",
    20,
    closed?.value ?? null,
    "reopen",
    targetList(options, 2).slice(1),
    { requiresRemarks: true },
  );
  const requestReopen = taskStage(
    "reopen-request",
    "reopen-request",
    "Ask to reopen",
    21,
    closed?.value ?? null,
    "reopen_request",
    targetList(options, 1),
    { requiresRemarks: true },
  );
  const reviewAfterReopen = taskStage(
    "reopen-review",
    "reopen-review",
    "Review after reopen",
    22,
    review?.value ?? base.stages[0]?.statusId ?? null,
    "approve",
    targetList(options, 1),
    { requiredApprovals: 1 },
  );
  const finish = base.stages.find((stage) => stage.kind === "END")!;
  return {
    ...base,
    stages: [...base.stages, reopen, requestReopen, reviewAfterReopen],
    routes: [
      ...base.routes,
      route("route-reopen", reopen.id, reviewAfterReopen.id),
      route("route-reopen-review", reviewAfterReopen.id, finish.id),
      route("route-request-reopen", requestReopen.id, finish.id),
    ],
  };
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "submit-review-close",
    title: "Submit, review and close",
    description:
      "A person submits, a manager reviews, and the claim is closed.",
    bestFor: "The full completion and closure path.",
    build: (options) => linearTemplate(options, "submit-review-close"),
  },
  {
    id: "simple-approval",
    title: "Simple approval",
    description: "One group approves, then the claim moves on.",
    bestFor: "A short, single approval.",
    build: (options) => linearTemplate(options, "simple"),
  },
  {
    id: "parallel-sign-off",
    title: "Parallel sign-off",
    description:
      "Two or more groups review at the same time. The claim waits for all of them.",
    bestFor: "Legal, finance or other teams reviewing together.",
    build: (options) => linearTemplate(options, "parallel"),
  },
  {
    id: "ordered-approvals",
    title: "Ordered approvals",
    description: "Approvers act one after another in a set order.",
    bestFor: "A manager, then a director, then head office.",
    build: (options) => linearTemplate(options, "ordered"),
  },
  {
    id: "project-document-branch",
    title: "Project/document branch",
    description: "The path depends on the claim's project or document type.",
    bestFor: "Different reviewers for different projects or documents.",
    build: branchTemplate,
  },
  {
    id: "reopen",
    title: "Reopen",
    description:
      "Lets the right people ask to reopen and approve a closed claim.",
    bestFor: "Claims that sometimes need to come back after closure.",
    build: reopenTemplate,
  },
];

export function createRoutingFromTemplate(
  templateId: WorkflowTemplate["id"],
  options: WorkflowDesignerOptions,
): WorkflowRouting {
  const template =
    WORKFLOW_TEMPLATES.find((item) => item.id === templateId) ??
    WORKFLOW_TEMPLATES[1]!;
  return template.build(options);
}

export function workflowRoutingSignature(routing: WorkflowRouting): string {
  const stages = [...routing.stages]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((stage) => ({
      ...stage,
      assignees: [...stage.assignees]
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((assignee) => ({
          ...assignee,
        })),
    }));
  const routes = [...routing.routes]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((item) => ({
      ...item,
      condition: item.condition
        ? {
            projectIds: [...item.condition.projectIds].sort(),
            documentTypeIds: [...item.condition.documentTypeIds].sort(),
          }
        : item.condition,
    }));
  return JSON.stringify({
    version: routing.version,
    entryStageId: routing.entryStageId,
    stages,
    routes,
  });
}

export function routingStatuses(
  options: WorkflowDesignerOptions,
): RoutingStatus[] {
  return options.statuses.map((status) => ({
    id: status.value,
    category: status.category,
    isInitial: status.isInitial,
    isActive: status.isActive ?? true,
  }));
}

function stageNameFromMessage(message: string): string | null {
  const match = message.match(
    /stage (.+?) (?:needs|has|must|is|cannot|mixes|leaves|references)/i,
  );
  return match?.[1] ?? null;
}

function nameOrStep(message: string): string {
  const name = stageNameFromMessage(message);
  return name ? `“${name}”` : "This step";
}

/**
 * Translate the routing validator's implementation messages into plain terms.
 * Unknown messages are sanitized so no engine vocabulary reaches the default UI.
 */
export function plainValidationMessages(
  routing: WorkflowRouting,
  statuses: readonly RoutingStatus[],
): string[] {
  return validateWorkflowRouting(routing, statuses).map(({ message }) => {
    if (/needs at least one active assignee/i.test(message)) {
      return `Add at least one person or team to ${nameOrStep(message)}.`;
    }
    if (/needs an action key/i.test(message)) {
      return `Choose what happens at ${nameOrStep(message)}.`;
    }
    if (/has no active outgoing route/i.test(message)) {
      return `${nameOrStep(message)} has no next step.`;
    }
    if (/is not reachable/i.test(message)) {
      return `${nameOrStep(message)} is not connected to the start.`;
    }
    if (/exactly one active START/i.test(message)) {
      return "The workflow needs exactly one starting point.";
    }
    if (/at least one active END/i.test(message)) {
      return "The workflow needs a finish.";
    }
    if (/must be an active START/i.test(message)) {
      return "The first part of the workflow must be the starting point.";
    }
    if (/cannot have outgoing routes/i.test(message)) {
      return `${nameOrStep(message)} must be the last part of the path.`;
    }
    if (/must have exactly one active outgoing route/i.test(message)) {
      return `${nameOrStep(message)} can only lead to one next step.`;
    }
    if (/mixes route kinds/i.test(message)) {
      return `${nameOrStep(message)} cannot mix different path styles.`;
    }
    if (/needs an unconditional default route/i.test(message)) {
      return `${nameOrStep(message)} needs a fallback path that always continues.`;
    }
    if (/invalid required approval count/i.test(message)) {
      return `The number who must approve at ${nameOrStep(message)} is more than the people or teams assigned.`;
    }
    if (/invalid quorum/i.test(message)) {
      return `${nameOrStep(message)} needs a valid number of paths to wait for.`;
    }
    if (/needs a join mode/i.test(message)) {
      return `${nameOrStep(message)} needs to say how many paths to wait for.`;
    }
    if (/has no inbound routes/i.test(message)) {
      return `${nameOrStep(message)} has no paths leading to it.`;
    }
    if (/must use a closed status/i.test(message)) {
      return `${nameOrStep(message)} must finish with a closed status.`;
    }
    if (/leaves a closed status/i.test(message)) {
      return `${nameOrStep(message)} can only reopen a closed claim.`;
    }
    if (/references a missing status/i.test(message)) {
      return `${nameOrStep(message)} uses a status that no longer exists.`;
    }
    if (/references an inactive status/i.test(message)) {
      return `${nameOrStep(message)} uses a status that is no longer active.`;
    }
    if (/Duplicate/i.test(message)) {
      return "Two parts of the workflow use the same internal name. Remove or rename one.";
    }
    if (/must target task stages/i.test(message)) {
      return "This ordered path can only lead to a step.";
    }
    return sanitizeEngineWords(message);
  });
}

function sanitizeEngineWords(message: string): string {
  return message
    .replace(/\bSTART\b/g, "starting point")
    .replace(/\bEND\b/g, "finish")
    .replace(/\bSPLIT\b/g, "decision")
    .replace(/\bJOIN\b/g, "wait for paths")
    .replace(/\bTASK\b/g, "step")
    .replace(/\bSEQUENTIAL\b/g, "one after another")
    .replace(/\bPARALLEL\b/g, "at the same time")
    .replace(/\bEXCLUSIVE\b/g, "choose one path")
    .replace(/\bQUORUM\b/g, "specific number")
    .replace(/\bstage\b/gi, "step")
    .replace(/\broute\b/gi, "path")
    .replace(/\bassignee\b/gi, "person or team")
    .replace(/\brequired approvals?\b/gi, "number who must approve");
}

export type GuidedMoment = {
  id: string;
  kind: "start" | "step" | "decision" | "wait" | "finish";
  title: string;
  detail: string;
  stage: RoutingStage;
  branches?: { id: string; label: string; condition: string }[];
};

export function guidedMoments(
  routing: WorkflowRouting,
  options: WorkflowDesignerOptions,
): GuidedMoment[] {
  return [...routing.stages]
    .sort(
      (left, right) =>
        left.sortOrder - right.sortOrder || left.name.localeCompare(right.name),
    )
    .map((stage) => {
      if (stage.kind === "START") {
        return {
          id: stage.id,
          kind: "start" as const,
          title: "Start here",
          detail: `When a claim is in ${statusById(options, stage.statusId)?.label ?? "the starting status"}.`,
          stage,
        };
      }
      if (stage.kind === "END") {
        return {
          id: stage.id,
          kind: "finish" as const,
          title: "Finished",
          detail: `The claim becomes ${statusById(options, stage.statusId)?.label ?? "closed"}.`,
          stage,
        };
      }
      if (stage.kind === "SPLIT") {
        const outbound = routingOutboundRoutes(routing, stage.id);
        return {
          id: stage.id,
          kind: "decision" as const,
          title: stage.name,
          detail:
            outbound[0]?.kind === "EXCLUSIVE"
              ? "Choose one path, based on the claim."
              : outbound[0]?.kind === "SEQUENTIAL"
                ? "Paths run one after another."
                : "Paths run at the same time.",
          stage,
          branches: outbound.map((branch, index) => ({
            id: branch.id,
            label: `${branch.kind === "EXCLUSIVE" ? "Path" : "Branch"} ${index + 1}`,
            condition: plainConditionLabel(branch.condition, options),
          })),
        };
      }
      if (stage.kind === "JOIN") {
        return {
          id: stage.id,
          kind: "wait" as const,
          title: stage.name,
          detail: plainJoinLabel(stage.joinMode, stage.quorum),
          stage,
        };
      }
      const assignees = stage.assignees
        .filter((assignee) => assignee.isActive)
        .map((assignee) => plainAssigneeLabel(assignee, options));
      const mode =
        stage.assigneeMode === "SEQUENTIAL"
          ? "one after another"
          : "at the same time";
      const approvals =
        stage.requiredApprovals === null ||
        stage.requiredApprovals === undefined
          ? "Everyone assigned must approve"
          : `${stage.requiredApprovals} must approve`;
      return {
        id: stage.id,
        kind: "step" as const,
        title: stage.name,
        detail: `${plainActionLabel(stage.actionKey ?? "edit")} · ${assignees.join(", ") || "No people assigned"} · ${mode} · ${approvals}`,
        stage,
      };
    });
}

export type AssigneeSummary = {
  label: string;
  memberCount: number;
  permittedCount: number;
  warning?: string;
};

export function assigneeSummary(
  assignee: RoutingAssignee,
  action: Action,
  people: readonly WorkflowPersonOption[],
): AssigneeSummary {
  const active = people.filter((person) => person.isActive);
  const members = active.filter((person) => {
    if (assignee.kind === "SYSTEM_ROLE") {
      return person.roleId === assignee.systemRoleId;
    }
    if (assignee.kind === "CUSTOM_ROLE") {
      return person.customRoleId === assignee.customRoleId;
    }
    if (assignee.kind === "DEPARTMENT") {
      return person.departmentId === assignee.departmentId;
    }
    return person.value === assignee.userId;
  });
  const label =
    assignee.kind === "SYSTEM_ROLE"
      ? "Role"
      : assignee.kind === "CUSTOM_ROLE"
        ? "Custom role"
        : assignee.kind === "DEPARTMENT"
          ? "Team"
          : "Person";
  const permittedCount = members.filter((person) =>
    canAny(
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
    ),
  ).length;
  let warning: string | undefined;
  if (members.length === 0) {
    warning =
      assignee.kind === "USER"
        ? "This person is inactive or no longer exists. Any step assigned to them cannot be approved."
        : `No active people are in this ${label.toLowerCase()}. Any step assigned to it cannot be approved.`;
  } else if (permittedCount === 0) {
    warning = `People in this ${label.toLowerCase()} cannot ${plainActionLabel(action).toLowerCase()} claims.`;
  } else if (assignee.kind !== "USER" && members.length === 1) {
    warning = `Only one active person is in this ${label.toLowerCase()}. If they are away, this step will wait.`;
  }
  return {
    label,
    memberCount: members.length,
    permittedCount,
    ...(warning ? { warning } : {}),
  };
}

export type WorkflowPeopleGroup = {
  stageId: string;
  stageName: string;
  assignee: RoutingAssignee;
  summary: AssigneeSummary;
};

export function workflowPeopleSummary(
  routing: WorkflowRouting,
  options: WorkflowDesignerOptions,
): WorkflowPeopleGroup[] {
  return routing.stages.flatMap((stage) =>
    stage.kind === "TASK"
      ? stage.assignees
          .filter((assignee) => assignee.isActive)
          .map((assignee) => ({
            stageId: stage.id,
            stageName: stage.name,
            assignee,
            summary: assigneeSummary(
              assignee,
              stage.actionKey ?? "approve",
              options.people,
            ),
          }))
      : [],
  );
}

function uniqueStageId(
  routing: WorkflowRouting,
  base: string,
  prefix = "step",
): string {
  const ids = new Set(routing.stages.map((stage) => stage.id));
  const keys = new Set(routing.stages.map((stage) => stage.key));
  let index = 1;
  while (ids.has(`${prefix}-${index}`) || keys.has(`${prefix}-${index}`)) {
    index += 1;
  }
  return `${prefix}-${index}`;
}

function uniqueRouteId(routing: WorkflowRouting, prefix: string): string {
  const ids = new Set(routing.routes.map((route) => route.id));
  let index = 1;
  while (ids.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

function activeOutbound(routing: WorkflowRouting, stageId: string) {
  return routingOutboundRoutes(routing, stageId);
}

function activeInbound(routing: WorkflowRouting, stageId: string) {
  return routingInboundRoutes(routing, stageId);
}

export type StepInsertResult = {
  routing: WorkflowRouting;
  stageId: string;
  message?: string;
};

export function addStep(
  routing: WorkflowRouting,
  options: WorkflowDesignerOptions,
  afterStageId?: string,
): StepInsertResult {
  const stageId = uniqueStageId(routing, "", "step");
  const key = stageId;
  const stage = taskStage(
    stageId,
    key,
    "New step",
    routing.stages.length,
    pickStatuses(options).review?.value ?? null,
    "approve",
    targetList(options, 1),
    { requiredApprovals: 1 },
  );
  const insertion = insertionPoint(routing, afterStageId);
  if (!insertion) {
    return {
      routing: { ...routing, stages: [...routing.stages, stage] },
      stageId,
      message: "Add a finish before adding another step.",
    };
  }
  const { replaceRoute, targetStageId } = insertion;
  const routes = routing.routes.filter((item) => item.id !== replaceRoute.id);
  routes.push(
    route(
      uniqueRouteId({ ...routing, routes }, "route-insert"),
      replaceRoute.fromStageId,
      stage.id,
      replaceRoute.kind,
      replaceRoute.order,
    ),
    route(
      uniqueRouteId({ ...routing, routes: [...routes] }, "route-insert-next"),
      stage.id,
      targetStageId,
    ),
  );
  return {
    routing: {
      ...routing,
      stages: [...routing.stages, stage],
      routes,
    },
    stageId,
  };
}

function insertionPoint(
  routing: WorkflowRouting,
  afterStageId?: string,
): { replaceRoute: RoutingRoute; targetStageId: string } | null {
  if (afterStageId) {
    const outbound = activeOutbound(routing, afterStageId);
    if (outbound.length === 1) {
      return {
        replaceRoute: outbound[0]!,
        targetStageId: outbound[0]!.toStageId,
      };
    }
    return null;
  }
  const end = [...routing.stages]
    .filter((stage) => stage.kind === "END")
    .sort((left, right) => left.sortOrder - right.sortOrder)[0];
  if (!end) return null;
  const inbound = activeInbound(routing, end.id);
  if (inbound.length !== 1) return null;
  return { replaceRoute: inbound[0]!, targetStageId: end.id };
}

export function updateStep(
  routing: WorkflowRouting,
  stage: RoutingStage,
): WorkflowRouting {
  return {
    ...routing,
    stages: routing.stages.map((item) =>
      item.id === stage.id ? { ...stage, id: item.id, key: item.key } : item,
    ),
  };
}

export type StepMutationResult = {
  routing: WorkflowRouting;
  stageId?: string;
  removed?: boolean;
  moved?: boolean;
  message?: string;
};

export function duplicateStep(
  routing: WorkflowRouting,
  stageId: string,
  options: WorkflowDesignerOptions,
): StepMutationResult {
  const original = routingStageById(routing, stageId);
  if (!original || original.kind !== "TASK") {
    return { routing, message: "Only a step can be duplicated." };
  }
  const inserted = addStep(routing, options, stageId);
  if (!inserted.stageId) return { routing, message: inserted.message };
  const clone: RoutingStage = {
    ...original,
    id: inserted.stageId,
    key: inserted.stageId,
    name: `${original.name} copy`,
    sortOrder: original.sortOrder + 0.5,
    assignees: original.assignees.map((assignee, index) => ({
      ...assignee,
      id: `assignee-${inserted.stageId}-${index}`,
      order: index,
    })),
  };
  return {
    routing: {
      ...inserted.routing,
      stages: inserted.routing.stages.map((stage) =>
        stage.id === clone.id ? clone : stage,
      ),
    },
    stageId: clone.id,
  };
}

export function removeStep(
  routing: WorkflowRouting,
  stageId: string,
): StepMutationResult {
  const stage = routingStageById(routing, stageId);
  if (!stage) return { routing, removed: false };
  if (stage.kind !== "TASK") {
    return {
      routing,
      removed: false,
      message: "Use Advanced to remove a decision or wait.",
    };
  }
  const inbound = activeInbound(routing, stageId);
  const outbound = activeOutbound(routing, stageId);
  if (inbound.length !== 1 || outbound.length !== 1) {
    return {
      routing,
      removed: false,
      message:
        "This step is connected to more than one path. Use Advanced to remove it.",
    };
  }
  const before = inbound[0]!;
  const after = outbound[0]!;
  if (before.fromStageId === stageId) {
    return {
      routing,
      removed: false,
      message: "This step cannot remove itself.",
    };
  }
  const routes = routing.routes
    .filter((item) => item.id !== before.id && item.id !== after.id)
    .concat(
      route(
        uniqueRouteId(routing, "route-reconnect"),
        before.fromStageId,
        after.toStageId,
        before.kind,
        before.order,
        before.condition ?? null,
      ),
    );
  return {
    routing: {
      ...routing,
      stages: routing.stages.filter((item) => item.id !== stageId),
      routes,
    },
    removed: true,
  };
}

export function moveStep(
  routing: WorkflowRouting,
  stageId: string,
  direction: -1 | 1,
): StepMutationResult {
  const stage = routingStageById(routing, stageId);
  if (!stage || stage.kind !== "TASK") {
    return { routing, moved: false, message: "Only a step can be moved." };
  }
  const inbound = activeInbound(routing, stageId);
  const outbound = activeOutbound(routing, stageId);
  if (inbound.length !== 1 || outbound.length !== 1) {
    return {
      routing,
      moved: false,
      message:
        "This step is inside a branch. Use Advanced to reorder branches.",
    };
  }
  const previousRoute = inbound[0]!;
  const nextRoute = outbound[0]!;
  const siblingRoute =
    direction === -1
      ? activeInbound(routing, previousRoute.fromStageId)[0]
      : activeOutbound(routing, nextRoute.toStageId)[0];
  const siblingId =
    direction === -1 ? previousRoute.fromStageId : nextRoute.toStageId;
  const sibling = routingStageById(routing, siblingId);
  if (
    !sibling ||
    sibling.kind !== "TASK" ||
    !siblingRoute ||
    previousRoute.condition ||
    nextRoute.condition ||
    siblingRoute.condition
  ) {
    return {
      routing,
      moved: false,
      message:
        direction === -1
          ? "This step is already first, or it is part of a branch."
          : "This step is already last, or it is part of a branch.",
    };
  }
  // Swap two adjacent steps in the chain. Direction -1 is
  // before -> sibling -> stage -> after; direction 1 is
  // before -> stage -> sibling -> after.
  const beforeId =
    direction === -1 ? siblingRoute.fromStageId : previousRoute.fromStageId;
  const afterId =
    direction === -1 ? nextRoute.toStageId : siblingRoute.toStageId;
  const firstStageId = direction === -1 ? stage.id : sibling.id;
  const secondStageId = direction === -1 ? sibling.id : stage.id;
  const routes = routing.routes.filter(
    (item) =>
      item.id !== previousRoute.id &&
      item.id !== nextRoute.id &&
      item.id !== siblingRoute.id,
  );
  const addRoute = (
    prefix: string,
    fromStageId: string,
    toStageId: string,
    template: RoutingRoute,
  ) => {
    routes.push(
      route(
        uniqueRouteId({ ...routing, routes }, `route-move-${prefix}`),
        fromStageId,
        toStageId,
        template.kind,
        template.order,
        template.condition ?? null,
      ),
    );
  };
  addRoute("before", beforeId, firstStageId, siblingRoute);
  addRoute("middle", firstStageId, secondStageId, previousRoute);
  addRoute("after", secondStageId, afterId, nextRoute);

  return {
    routing: {
      ...routing,
      stages: routing.stages.map((item) =>
        item.id === stage.id
          ? { ...item, sortOrder: sibling.sortOrder }
          : item.id === sibling.id
            ? { ...item, sortOrder: stage.sortOrder }
            : item,
      ),
      routes,
    },
    moved: true,
  };
}

export type DecisionKind = "choose-one" | "parallel";

export type DecisionResult = {
  routing: WorkflowRouting;
  splitId: string;
  branchStageIds: string[];
  joinId: string;
};

export function addDecision(
  routing: WorkflowRouting,
  options: WorkflowDesignerOptions,
  kind: DecisionKind,
  afterStageId?: string,
): DecisionResult {
  const splitId = uniqueStageId(routing, "", "decision");
  const joinId = uniqueStageId(
    {
      ...routing,
      stages: [
        ...routing.stages,
        { ...stageBase("JOIN", splitId, splitId, "", 0, null) },
      ],
    },
    "",
    "wait",
  );
  const branchOneId = uniqueStageId(
    {
      ...routing,
      stages: [
        ...routing.stages,
        { ...stageBase("TASK", splitId, splitId, "", 0, null) },
      ],
    },
    "",
    "path",
  );
  const branchTwoId = uniqueStageId(
    {
      ...routing,
      stages: [
        ...routing.stages,
        { ...stageBase("TASK", splitId, splitId, "", 0, null) },
        { ...stageBase("TASK", branchOneId, branchOneId, "", 0, null) },
      ],
    },
    "",
    "path",
  );
  const insertion = insertionPoint(routing, afterStageId);
  const targetStageId = insertion?.targetStageId;
  const split = stageBase(
    "SPLIT",
    splitId,
    splitId,
    "Choose a path",
    routing.stages.length,
    null,
  );
  const branchOne = taskStage(
    branchOneId,
    branchOneId,
    "Path one review",
    routing.stages.length + 1,
    pickStatuses(options).review?.value ?? null,
    "approve",
    targetList(options, 1),
    { requiredApprovals: 1 },
  );
  const secondBranchAssignees = targetList(options, 2).slice(1);
  const branchTwo = taskStage(
    branchTwoId,
    branchTwoId,
    "Path two review",
    routing.stages.length + 2,
    pickStatuses(options).review?.value ?? null,
    "approve",
    secondBranchAssignees.length > 0
      ? secondBranchAssignees
      : targetList(options, 1),
    { requiredApprovals: 1 },
  );
  const join = {
    ...stageBase(
      "JOIN",
      joinId,
      joinId,
      "Wait for paths",
      routing.stages.length + 3,
      null,
    ),
    joinMode: kind === "choose-one" ? ("ANY" as const) : ("ALL" as const),
    quorum: 1,
  };
  const routeKind = kind === "choose-one" ? "EXCLUSIVE" : "PARALLEL";
  const projectId = options.projects[0]?.value;
  const documentTypeId = options.documentTypes[0]?.value;
  const routes = insertion
    ? routing.routes.filter((item) => item.id !== insertion.replaceRoute.id)
    : [...routing.routes];
  const prefix = insertion
    ? insertion.replaceRoute.fromStageId
    : routing.entryStageId;
  const add = (item: RoutingRoute) => {
    routes.push(item);
  };
  add(
    route(
      uniqueRouteId({ ...routing, routes }, "route-decision"),
      prefix,
      split.id,
      insertion?.replaceRoute.kind ?? "SEQUENTIAL",
      insertion?.replaceRoute.order ?? 0,
    ),
  );
  add(
    route(
      uniqueRouteId({ ...routing, routes }, "route-path-one"),
      split.id,
      branchOne.id,
      routeKind,
      0,
      kind === "choose-one"
        ? {
            projectIds: projectId ? [projectId] : [],
            documentTypeIds: documentTypeId ? [documentTypeId] : [],
          }
        : null,
    ),
  );
  add(
    route(
      uniqueRouteId({ ...routing, routes }, "route-path-two"),
      split.id,
      branchTwo.id,
      routeKind,
      1,
      null,
    ),
  );
  add(
    route(
      uniqueRouteId({ ...routing, routes }, "route-branch-one-wait"),
      branchOne.id,
      join.id,
      "SEQUENTIAL",
    ),
  );
  add(
    route(
      uniqueRouteId({ ...routing, routes }, "route-branch-two-wait"),
      branchTwo.id,
      join.id,
      "SEQUENTIAL",
    ),
  );
  if (targetStageId) {
    add(
      route(
        uniqueRouteId({ ...routing, routes }, "route-wait-next"),
        join.id,
        targetStageId,
      ),
    );
  }
  return {
    routing: {
      ...routing,
      stages: [...routing.stages, split, branchOne, branchTwo, join],
      routes,
    },
    splitId,
    branchStageIds: [branchOne.id, branchTwo.id],
    joinId,
  };
}

export type DecisionUpdate = {
  name?: string;
  mode?: DecisionKind;
  branches: {
    routeId: string;
    projectId: string | null;
    documentTypeId: string | null;
  }[];
};

export function updateDecision(
  routing: WorkflowRouting,
  splitId: string,
  update: DecisionUpdate,
  _options: WorkflowDesignerOptions,
): WorkflowRouting | null {
  void _options;
  const split = routingStageById(routing, splitId);
  if (!split || split.kind !== "SPLIT") return null;
  const branchRoutes = activeOutbound(routing, splitId);
  const updatedRoutes = routing.routes.map((item) => {
    const branch = update.branches.find(
      (candidate) => candidate.routeId === item.id,
    );
    if (!branch) return item;
    const condition =
      branch.projectId || branch.documentTypeId
        ? {
            projectIds: branch.projectId ? [branch.projectId] : [],
            documentTypeIds: branch.documentTypeId
              ? [branch.documentTypeId]
              : [],
          }
        : null;
    return {
      ...item,
      condition,
      isDefault: !condition,
      ...(update.mode
        ? {
            kind:
              update.mode === "choose-one"
                ? ("EXCLUSIVE" as const)
                : ("PARALLEL" as const),
          }
        : {}),
    };
  });
  const joinIds = branchRoutes
    .map((branch) => activeOutbound(routing, branch.toStageId)[0]?.toStageId)
    .filter((id): id is string => Boolean(id))
    .filter((id) => routingStageById(routing, id)?.kind === "JOIN");
  const uniqueJoinIds = [...new Set(joinIds)];
  return {
    ...routing,
    stages: routing.stages.map((stage) => {
      if (stage.id === splitId) {
        return update.name ? { ...stage, name: update.name } : stage;
      }
      if (uniqueJoinIds.includes(stage.id)) {
        return {
          ...stage,
          joinMode:
            update.mode === "choose-one"
              ? ("ANY" as const)
              : update.mode === "parallel"
                ? ("ALL" as const)
                : stage.joinMode,
          quorum:
            update.mode === "choose-one"
              ? 1
              : update.mode === "parallel"
                ? (stage.quorum ?? 1)
                : stage.quorum,
        };
      }
      return stage;
    }),
    routes: updatedRoutes,
  };
}

export function updateWait(
  routing: WorkflowRouting,
  stageId: string,
  update: { mode: "ALL" | "ANY" | "QUORUM"; quorum?: number | null },
): WorkflowRouting {
  return {
    ...routing,
    stages: routing.stages.map((stage) =>
      stage.id === stageId && stage.kind === "JOIN"
        ? {
            ...stage,
            joinMode: update.mode,
            quorum:
              update.mode === "QUORUM" ? Math.max(update.quorum ?? 1, 1) : null,
          }
        : stage,
    ),
  };
}

export function updateStart(
  routing: WorkflowRouting,
  stageId: string,
  update: { name?: string; statusId?: string | null },
): WorkflowRouting {
  return {
    ...routing,
    stages: routing.stages.map((stage) =>
      stage.id === stageId && stage.kind === "START"
        ? { ...stage, ...update }
        : stage,
    ),
  };
}

export function updateFinish(
  routing: WorkflowRouting,
  stageId: string,
  update: { name?: string; statusId?: string | null },
): WorkflowRouting {
  return {
    ...routing,
    stages: routing.stages.map((stage) =>
      stage.id === stageId && stage.kind === "END"
        ? { ...stage, ...update }
        : stage,
    ),
  };
}

export function blankRouting(
  options: WorkflowDesignerOptions,
): WorkflowRouting {
  return createRoutingFromTemplate("simple-approval", options);
}
