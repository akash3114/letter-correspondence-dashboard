"use server";

import { requireUser } from "@/lib/auth";
import { can, mergeEffectiveAccess, scopeWhere } from "@/lib/authz";
import { loadPublishImpact } from "@/lib/workflow-publish-server";
import {
  routingStatuses,
  plainValidationMessages,
  type WorkflowDesignerOptions,
  type WorkflowPersonOption,
  type WorkflowStatusOption,
} from "@/lib/workflow-usability";
import {
  simulateWorkflow,
  type WorkflowSimulationResult,
} from "@/lib/workflow-simulation";
import {
  workflowRoutingSchema,
  type RoutingStatus,
} from "@/lib/workflow-routing";

/**
 * Read-only Server Actions for the guided editor. They load real server-side
 * users, roles, grants, claims and clean documents, and never write workflow,
 * matter, audit or configuration state.
 */

export type WorkflowTestActionResult =
  | {
      ok: true;
      result: WorkflowSimulationResult;
      context: {
        claim: string;
        project: string;
        claimType: string;
        status: string;
        cleanDocuments: number;
      };
    }
  | { ok: false; message: string; errors?: string[] };

export type WorkflowPublishPreview =
  | {
      ok: true;
      canPublish: boolean;
      errors: string[];
      publishedVersion: number | null;
      continuing: string[];
      restarting: string[];
    }
  | { ok: false; message: string };

async function requireConfiguratorForRead() {
  const user = await requireUser().catch(() => null);
  if (!user || user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) {
    return null;
  }
  return user;
}

function parseRouting(value: unknown) {
  const parsed = workflowRoutingSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

type UserRow = {
  id: string;
  displayName: string;
  isActive: boolean;
  role: {
    id: string;
    key: string;
    name: string;
    permissions: { action: WorkflowPersonOption["actions"][number] }[];
  };
  customRoleId: string | null;
  departmentId: string | null;
  scopeGrants: WorkflowPersonOption["scopeGrants"];
  customRole: {
    id: string;
    isActive: boolean;
    permissions: { action: WorkflowPersonOption["actions"][number] }[];
    scopeGrants: WorkflowPersonOption["scopeGrants"];
  } | null;
};

function toPerson(row: UserRow): WorkflowPersonOption {
  const effective = mergeEffectiveAccess({
    rolePermissions: row.role.permissions,
    personalScopeGrants: row.scopeGrants,
    customRole: row.customRole
      ? {
          id: row.customRole.id,
          isActive: row.customRole.isActive,
          permissions: row.customRole.permissions,
          scopeGrants: row.customRole.scopeGrants,
        }
      : null,
  });
  return {
    value: row.id,
    label: row.displayName,
    roleId: row.role.id,
    roleKey: row.role.key,
    roleName: row.role.name,
    customRoleId: row.customRoleId,
    departmentId: row.departmentId,
    isActive: row.isActive,
    actions: effective.permissions.map((permission) => permission.action),
    scopeGrants: effective.scopeGrants,
  };
}

async function loadDesignerContext() {
  const { db } = await import("@/lib/db");
  const [
    statuses,
    roles,
    customRoles,
    departments,
    users,
    projects,
    documentTypes,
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
      select: { id: true, key: true, name: true, permissions: true },
    }),
    db.customRole.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        isActive: true,
        permissions: true,
        scopeGrants: true,
      },
    }),
    db.department.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, isActive: true },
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
  ]);

  const people = users.map(toPerson);
  const options: WorkflowDesignerOptions = {
    statuses: statuses.map((status): WorkflowStatusOption => ({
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
    users: users.map((user) => ({
      value: user.id,
      label: user.displayName,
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
  return { db, options, statuses: options.statuses, people };
}

export async function runWorkflowTestAction(input: {
  routing: unknown;
  matterId?: string;
  actorId?: string;
  mode?: "new" | "reopen";
}): Promise<WorkflowTestActionResult> {
  const user = await requireConfiguratorForRead();
  if (!user) {
    return {
      ok: false,
      message: "You do not have permission to test workflow configuration.",
    };
  }
  const routing = parseRouting(input.routing);
  if (!routing) {
    return {
      ok: false,
      message:
        "The workflow on screen is not valid. Fix the problems in Build first.",
    };
  }
  if (!input.matterId) {
    return {
      ok: false,
      message: "Choose a claim to test this workflow against.",
    };
  }

  const { db, options, statuses, people } = await loadDesignerContext();
  const validationErrors = plainValidationMessages(
    routing,
    routingStatuses(options),
  );
  if (validationErrors.length > 0) {
    return {
      ok: false,
      message: `Fix the ${validationErrors.length} problem${
        validationErrors.length === 1 ? "" : "s"
      } in Build before testing.`,
      errors: validationErrors,
    };
  }
  const matter = await db.matter.findFirst({
    where: { AND: [{ id: input.matterId }, scopeWhere(user, "view")] },
    select: {
      id: true,
      number: true,
      subject: true,
      entityId: true,
      projectId: true,
      project: { select: { name: true } },
      claimTypeId: true,
      claimType: { select: { name: true } },
      statusId: true,
      status: { select: { name: true, category: true } },
    },
  });
  if (!matter) {
    return {
      ok: false,
      message: "That claim was not found or is outside your access.",
    };
  }
  const [documents, lastSubmit] = await Promise.all([
    db.document.findMany({
      where: { correspondence: { matterId: matter.id } },
      select: {
        id: true,
        documentTypeId: true,
        scanStatus: true,
        documentType: { select: { isClosureDocument: true } },
      },
    }),
    db.workflowEvent.findFirst({
      where: { matterId: matter.id, actionKey: "submit" },
      orderBy: [{ at: "desc" }, { id: "desc" }],
      select: { userId: true },
    }),
  ]);
  const result = simulateWorkflow({
    routing,
    statuses,
    people,
    options,
    matter: {
      label: `${matter.number} — ${matter.subject}`,
      entityId: matter.entityId,
      projectId: matter.projectId,
      projectName: matter.project.name,
      claimTypeId: matter.claimTypeId,
      claimTypeName: matter.claimType.name,
      statusId: matter.statusId,
      statusName: matter.status.name,
      statusCategory: matter.status.category,
      cleanDocumentTypeIds: [
        ...new Set(
          documents
            .filter((document) => document.scanStatus === "CLEAN")
            .map((document) => document.documentTypeId),
        ),
      ],
      cleanDocumentIds: documents
        .filter((document) => document.scanStatus === "CLEAN")
        .map((document) => document.id),
      closureDocumentIds: documents
        .filter((document) => document.documentType.isClosureDocument)
        .map((document) => document.id),
      lastSubmitUserId: lastSubmit?.userId ?? null,
    },
    ...(input.actorId ? { actorId: input.actorId } : {}),
    mode: input.mode ?? "new",
  });
  return {
    ok: true,
    result,
    context: {
      claim: `${matter.number} — ${matter.subject}`,
      project: matter.project.name,
      claimType: matter.claimType.name,
      status: matter.status.name,
      cleanDocuments: new Set(
        documents
          .filter((document) => document.scanStatus === "CLEAN")
          .map((document) => document.documentTypeId),
      ).size,
    },
  };
}

export async function previewWorkflowPublishAction(input: {
  routing: unknown;
}): Promise<WorkflowPublishPreview> {
  const user = await requireConfiguratorForRead();
  if (!user) {
    return {
      ok: false,
      message: "You do not have permission to review workflow changes.",
    };
  }
  const routing = parseRouting(input.routing);
  if (!routing) {
    return {
      ok: false,
      message:
        "The workflow on screen is not valid. Fix the problems in Build first.",
    };
  }
  const { db, statuses } = await loadDesignerContext();
  const routingStatuses: RoutingStatus[] = statuses.map((status) => ({
    id: status.value,
    category: status.category,
    isInitial: status.isInitial,
    isActive: status.isActive ?? true,
  }));
  const errors = plainValidationMessages(routing, routingStatuses);
  const [published, impact] = await Promise.all([
    db.workflowConfigVersion.findFirst({
      where: { status: "PUBLISHED" },
      orderBy: { version: "desc" },
      select: { version: true },
    }),
    loadPublishImpact(db, routing),
  ]);
  return {
    ok: true,
    canPublish: errors.length === 0,
    errors,
    publishedVersion: published?.version ?? null,
    continuing: impact.continuing,
    restarting: impact.restarting,
  };
}
