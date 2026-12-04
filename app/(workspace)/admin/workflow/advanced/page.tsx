import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { PageHeader, PageLoading } from "@/components/page-header";
import {
  WorkflowBuilder,
  type WorkflowBuilderProps,
} from "@/components/workflow/workflow-builder";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import {
  parsePublishedWorkflowSnapshot,
  workflowLayoutFromSnapshot,
  workflowRoutingFromSnapshot,
} from "@/lib/workflow-config";
import { RoutingDesigner } from "@/components/workflow/routing-designer";
import { EMPTY_WORKFLOW_LAYOUT } from "@/lib/workflow-graph";
import type {
  ConfigKind,
  ConfigOption,
} from "@/components/workflow/config-editor";

const advancedEditors: { kind: ConfigKind; label: string }[] = [
  { kind: "statuses", label: "Statuses" },
  { kind: "transitions", label: "Transition matrix" },
  { kind: "approval-targets", label: "Approval rules" },
  { kind: "conditions", label: "Project/document conditions" },
  { kind: "ageing-buckets", label: "Ageing buckets" },
];

export default function WorkflowPage() {
  return (
    <div className="mx-auto max-w-[108rem] space-y-6">
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center gap-2 text-sm"
      >
        <Link
          className="inline-flex min-h-11 items-center gap-2 font-medium text-teal-800 hover:underline"
          href="/admin/workflow"
        >
          <ArrowLeft aria-hidden="true" size={16} /> Back to the standard editor
        </Link>
        <span aria-hidden="true" className="text-slate-400">
          /
        </span>
        <span className="text-slate-600">Advanced settings</span>
      </nav>
      <PageHeader
        title="Advanced settings"
        description="These screens change the workflow at a low level. A wrong change can stop claims or leave them with nobody able to approve."
      />
      <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        <strong>Warning:</strong> Use the standard editor unless you have been
        trained on these settings. Changes here are not part of the guided
        editor.
      </p>
      <div className="flex flex-wrap gap-2">
        {advancedEditors.map((editor) => (
          <Link
            className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
            href={`/admin/workflow/advanced/${editor.kind}`}
            key={editor.kind}
          >
            {editor.label}
          </Link>
        ))}
      </div>
      <Suspense fallback={<PageLoading />}>
        <AdvancedWorkflowEditors />
      </Suspense>
    </div>
  );
}

async function AdvancedWorkflowEditors() {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) notFound();

  const { db } = await import("@/lib/db");
  const [
    statuses,
    transitions,
    targets,
    conditions,
    roles,
    projects,
    documentTypes,
    departments,
    customRoles,
    users,
    versions,
  ] = await Promise.all([
    db.status.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
    db.statusTransition.findMany({
      orderBy: [{ fromStatusId: "asc" }, { label: "asc" }],
      include: {
        allowedRoles: { select: { id: true, key: true, name: true } },
        approvalTargets: {
          where: { isActive: true },
          select: { id: true },
        },
        conditions: { where: { isActive: true }, select: { id: true } },
      },
    }),
    db.workflowApprovalTarget.findMany({
      include: {
        systemRole: { select: { id: true, name: true } },
        customRole: { select: { id: true, name: true, isActive: true } },
        department: { select: { id: true, name: true, isActive: true } },
        user: { select: { id: true, displayName: true, isActive: true } },
      },
    }),
    db.workflowCondition.findMany({
      where: { isActive: true },
      select: { id: true },
    }),
    db.role.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.project.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.documentType.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.department.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.customRole.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.user.findMany({
      select: {
        id: true,
        displayName: true,
        isActive: true,
        roleId: true,
        customRoleId: true,
        departmentId: true,
      },
    }),
    db.workflowConfigVersion.findMany({
      orderBy: { version: "desc" },
      select: {
        id: true,
        version: true,
        status: true,
        snapshot: true,
        publishedAt: true,
      },
      take: 10,
    }),
  ]);

  const draft = versions.find((version) => version.status === "DRAFT");
  const published = versions.find((version) => version.status === "PUBLISHED");
  const publishedSnapshot = published
    ? parsePublishedWorkflowSnapshot(published.snapshot)
    : null;
  const initialLayout =
    (draft ? workflowLayoutFromSnapshot(draft.snapshot) : null) ??
    publishedSnapshot?.layout ??
    EMPTY_WORKFLOW_LAYOUT;
  const initialRouting =
    (draft ? workflowRoutingFromSnapshot(draft.snapshot) : null) ??
    publishedSnapshot?.routing ??
    null;

  const eligibleCount = (target: (typeof targets)[number]) =>
    users.filter((candidate) => {
      if (!candidate.isActive || !target.isActive) return false;
      if (target.kind === "SYSTEM_ROLE") {
        return (
          target.systemRole !== null && candidate.roleId === target.systemRoleId
        );
      }
      if (target.kind === "CUSTOM_ROLE") {
        return (
          target.customRole?.isActive === true &&
          candidate.customRoleId === target.customRoleId
        );
      }
      if (target.kind === "DEPARTMENT") {
        return (
          target.department?.isActive === true &&
          candidate.departmentId === target.departmentId
        );
      }
      return target.user?.isActive === true && candidate.id === target.userId;
    }).length;

  const targetLabel = (target: (typeof targets)[number]) =>
    target.kind === "SYSTEM_ROLE"
      ? (target.systemRole?.name ?? "Missing system role")
      : target.kind === "CUSTOM_ROLE"
        ? (target.customRole?.name ?? "Missing custom role")
        : target.kind === "DEPARTMENT"
          ? (target.department?.name ?? "Missing department")
          : (target.user?.displayName ?? "Missing user");

  const source: WorkflowBuilderProps["source"] = {
    statuses: statuses.map((status) => ({
      id: status.id,
      name: status.name,
      category: status.category,
      isInitial: status.isInitial,
      isActive: status.isActive,
      sortOrder: status.sortOrder,
    })),
    transitions: transitions.map((transition) => ({
      id: transition.id,
      fromStatusId: transition.fromStatusId,
      toStatusId: transition.toStatusId,
      actionKey: transition.actionKey,
      label: transition.label,
      approvalMode: transition.approvalMode,
      isActive: transition.isActive,
      requiresRemarks: transition.requiresRemarks,
      requiresClosureDocument: transition.requiresClosureDocument,
      requiresSupportingDocument: transition.requiresSupportingDocument,
      roleIds: transition.allowedRoles.map((role) => role.id),
      targetIds: transition.approvalTargets.map((target) => target.id),
      conditionCount: transition.conditions.length,
    })),
    targets: targets.map((target) => ({
      id: target.id,
      transitionId: target.transitionId,
      kind: target.kind,
      label: targetLabel(target),
      isActive: target.isActive,
      eligibleCount: eligibleCount(target),
    })),
  };

  const toOptions = (items: { id: string; name: string }[]): ConfigOption[] =>
    items.map((item) => ({ value: item.id, label: item.name }));
  const records: WorkflowBuilderProps["records"] = {
    statuses: Object.fromEntries(
      statuses.map((status) => [
        status.id,
        {
          id: status.id,
          name: status.name,
          category: status.category,
          isInitial: String(status.isInitial),
          isActive: String(status.isActive),
          sortOrder: String(status.sortOrder),
        },
      ]),
    ),
    transitions: Object.fromEntries(
      transitions.map((transition) => [
        transition.id,
        {
          id: transition.id,
          label: transition.label,
          fromStatusId: transition.fromStatusId,
          toStatusId: transition.toStatusId,
          actionKey: transition.actionKey,
          approvalMode: transition.approvalMode,
          roleIds: transition.allowedRoles.map((role) => role.id).join(","),
          requiresRemarks: String(transition.requiresRemarks),
          requiresClosureDocument: String(transition.requiresClosureDocument),
          requiresSupportingDocument: String(
            transition.requiresSupportingDocument,
          ),
          isActive: String(transition.isActive),
        },
      ]),
    ),
    targets: Object.fromEntries(
      targets.map((target) => [
        target.id,
        {
          id: target.id,
          kind: target.kind,
          transitionId: target.transitionId,
          systemRoleId: target.systemRoleId ?? "",
          customRoleId: target.customRoleId ?? "",
          departmentId: target.departmentId ?? "",
          userId: target.userId ?? "",
          isActive: String(target.isActive),
        },
      ]),
    ),
  };

  const currentSignature = JSON.stringify({
    statuses: source.statuses,
    transitions: source.transitions.map((transition) => ({
      ...transition,
      roleIds: [...transition.roleIds].sort(),
      targetIds: [...transition.targetIds].sort(),
    })),
    targets: source.targets.map((target) => ({
      id: target.id,
      transitionId: target.transitionId,
      kind: target.kind,
      isActive: target.isActive,
    })),
  });
  const publishedSignature = publishedSnapshot
    ? JSON.stringify({
        statuses: publishedSnapshot.statuses.map((status) => ({
          id: status.id,
          name: status.name,
          category: status.category,
          isInitial: status.isInitial,
          isActive: status.isActive,
          sortOrder: status.sortOrder,
        })),
        transitions: publishedSnapshot.transitions.map((transition) => ({
          id: transition.id,
          fromStatusId: transition.fromStatusId,
          toStatusId: transition.toStatusId,
          actionKey: transition.actionKey,
          label: transition.label,
          approvalMode: transition.approvalMode,
          isActive: transition.isActive,
          requiresRemarks: transition.requiresRemarks,
          requiresClosureDocument: transition.requiresClosureDocument,
          requiresSupportingDocument: transition.requiresSupportingDocument,
          roleIds: transition.allowedRoles.map((role) => role.id).sort(),
          targetIds: publishedSnapshot.targets
            .filter((target) => target.transitionId === transition.id)
            .map((target) => publishedTargetId(target))
            .sort(),
          conditionCount: publishedSnapshot.conditions.filter(
            (condition) =>
              condition.transitionId === transition.id && condition.isActive,
          ).length,
        })),
        targets: publishedSnapshot.targets.map((target) => ({
          id: publishedTargetId(target),
          transitionId: target.transitionId,
          kind: target.kind,
          isActive: target.isActive,
        })),
      })
    : null;
  const hasUnpublishedChanges =
    Boolean(draft) ||
    (publishedSignature === null
      ? transitions.length > 0
      : currentSignature !== publishedSignature);

  return (
    <>
      <RoutingDesigner
        draftVersion={draft?.version ?? null}
        initialRouting={initialRouting ?? null}
        key={JSON.stringify(initialRouting)}
        options={{
          statuses: toOptions(statuses),
          roles: toOptions(roles),
          customRoles: toOptions(customRoles),
          departments: toOptions(departments),
          users: users.map((item) => ({
            value: item.id,
            label: item.displayName,
          })),
          projects: toOptions(projects),
          documentTypes: toOptions(documentTypes),
        }}
        publishedVersion={published?.version ?? null}
      />
      <WorkflowBuilder
        conditionCount={conditions.length}
        hasUnpublishedChanges={hasUnpublishedChanges}
        initialLayout={initialLayout}
        key={currentSignature}
        options={{
          statuses: toOptions(statuses),
          roles: toOptions(roles),
          projects: toOptions(projects),
          documentTypes: toOptions(documentTypes),
          departments: toOptions(departments),
          customRoles: toOptions(customRoles),
          users: users.map((item) => ({
            value: item.id,
            label: item.displayName,
          })),
          transitions: transitions.map((item) => ({
            value: item.id,
            label: item.label,
          })),
        }}
        records={records}
        source={source}
        versions={versions.map((version) => ({
          id: version.id,
          version: version.version,
          status: version.status,
          publishedAt: version.publishedAt?.toISOString() ?? null,
        }))}
      />
    </>
  );
}

function publishedTargetId(target: {
  id?: string;
  kind: string;
  systemRoleId: string | null;
  customRoleId: string | null;
  departmentId: string | null;
  userId: string | null;
}) {
  return (
    target.id ??
    `${target.kind}:${target.systemRoleId ?? target.customRoleId ?? target.departmentId ?? target.userId}`
  );
}
