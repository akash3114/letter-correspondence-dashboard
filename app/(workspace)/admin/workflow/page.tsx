import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageLoading } from "@/components/page-header";
import { GuidedWorkflowDesigner } from "@/components/workflow/guided-workflow-designer";
import { requireUser } from "@/lib/auth";
import { can, mergeEffectiveAccess } from "@/lib/authz";
import { workflowRoutingFromSnapshot } from "@/lib/workflow-config";
import type {
  WorkflowDesignerOptions,
  WorkflowPersonOption,
} from "@/lib/workflow-usability";

export default function WorkflowPage() {
  return (
    <div className="mx-auto max-w-[96rem]">
      <Suspense fallback={<PageLoading />}>
        <GuidedWorkflow />
      </Suspense>
    </div>
  );
}

async function GuidedWorkflow() {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) notFound();

  const { db } = await import("@/lib/db");
  const [
    statuses,
    roles,
    customRoles,
    departments,
    users,
    projects,
    documentTypes,
    draft,
    published,
    matters,
  ] = await Promise.all([
    db.status.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        category: true,
        isInitial: true,
        isActive: true,
      },
    }),
    db.role.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        key: true,
        name: true,
        permissions: { select: { action: true } },
      },
    }),
    db.customRole.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        isActive: true,
        permissions: { select: { action: true } },
        scopeGrants: {
          select: {
            effect: true,
            entityId: true,
            projectId: true,
            claimTypeId: true,
            actions: true,
          },
        },
      },
    }),
    db.department.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.user.findMany({
      orderBy: { displayName: "asc" },
      select: {
        id: true,
        displayName: true,
        isActive: true,
        role: {
          select: {
            id: true,
            key: true,
            name: true,
            permissions: { select: { action: true } },
          },
        },
        customRoleId: true,
        departmentId: true,
        scopeGrants: {
          select: {
            effect: true,
            entityId: true,
            projectId: true,
            claimTypeId: true,
            actions: true,
          },
        },
        customRole: {
          select: {
            id: true,
            isActive: true,
            permissions: { select: { action: true } },
            scopeGrants: {
              select: {
                effect: true,
                entityId: true,
                projectId: true,
                claimTypeId: true,
                actions: true,
              },
            },
          },
        },
      },
    }),
    db.project.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.documentType.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.workflowConfigVersion.findFirst({
      where: { status: "DRAFT" },
      orderBy: { version: "desc" },
      select: { version: true, snapshot: true },
    }),
    db.workflowConfigVersion.findFirst({
      where: { status: "PUBLISHED" },
      orderBy: { version: "desc" },
      select: { version: true, snapshot: true },
    }),
    db.matter.findMany({
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: 50,
      select: {
        id: true,
        number: true,
        subject: true,
        status: { select: { category: true } },
      },
    }),
  ]);

  const people: WorkflowPersonOption[] = users.map((person) => {
    const effective = mergeEffectiveAccess({
      rolePermissions: person.role.permissions,
      personalScopeGrants: person.scopeGrants,
      customRole: person.customRole
        ? {
            id: person.customRole.id,
            isActive: person.customRole.isActive,
            permissions: person.customRole.permissions,
            scopeGrants: person.customRole.scopeGrants,
          }
        : null,
    });
    return {
      value: person.id,
      label: person.displayName,
      roleId: person.role.id,
      roleKey: person.role.key,
      roleName: person.role.name,
      customRoleId: person.customRoleId,
      departmentId: person.departmentId,
      isActive: person.isActive,
      actions: effective.permissions.map((permission) => permission.action),
      scopeGrants: effective.scopeGrants,
    };
  });

  const options: WorkflowDesignerOptions = {
    statuses: statuses.map((status) => ({
      value: status.id,
      label: status.name,
      category: status.category,
      isInitial: status.isInitial,
      isActive: status.isActive,
    })),
    roles: roles.map((role) => ({
      value: role.id,
      label: role.name,
      key: role.key,
    })),
    customRoles: customRoles.map((role) => ({
      value: role.id,
      label: role.name,
    })),
    departments: departments.map((department) => ({
      value: department.id,
      label: department.name,
    })),
    users: users.map((person) => ({
      value: person.id,
      label: person.displayName,
    })),
    projects: projects.map((project) => ({
      value: project.id,
      label: project.name,
    })),
    documentTypes: documentTypes.map((documentType) => ({
      value: documentType.id,
      label: documentType.name,
    })),
    people,
  };

  const draftRouting = draft
    ? workflowRoutingFromSnapshot(draft.snapshot)
    : null;
  const publishedRouting = published
    ? workflowRoutingFromSnapshot(published.snapshot)
    : null;
  const initialRouting = draftRouting ?? publishedRouting ?? null;

  return (
    <GuidedWorkflowDesigner
      draftVersion={draft?.version ?? null}
      initialRouting={initialRouting}
      matters={matters.map((matter) => ({
        id: matter.id,
        label: `${matter.number} — ${matter.subject}`,
        statusCategory: matter.status.category,
      }))}
      options={options}
      publishedVersion={published?.version ?? null}
    />
  );
}
