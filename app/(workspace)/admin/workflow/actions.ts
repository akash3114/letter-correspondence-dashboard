"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import {
  ageingBucketSchema,
  approvalTargetSchema,
  SETTING_DEFINITIONS,
  statusSchema,
  targetMatchesUser,
  transitionSchema,
  validateApprovalConfiguration,
  validateStatusHistoryProtection,
  workflowConditionSchema,
  workflowRoutingFromSnapshot,
  type ApprovalTargetIdentity,
} from "@/lib/workflow-config";
import { validateTransitionConfiguration } from "@/lib/workflow";
import {
  routingErrorMessages,
  routingFromTransitionMatrix,
  validateWorkflowRouting,
  workflowRoutingSchema,
} from "@/lib/workflow-routing";
import { migrateActiveRoutingMatters } from "@/lib/workflow-routing-engine";
import { loadPublishImpact } from "@/lib/workflow-publish-server";
import { plainValidationMessages } from "@/lib/workflow-usability";
import {
  EMPTY_WORKFLOW_LAYOUT,
  workflowLayoutSchema,
  type WorkflowLayout,
} from "@/lib/workflow-graph";
import { z } from "zod";

export type ConfigFormState = {
  message?: string;
  errors?: Record<string, string>;
  values?: Record<string, string>;
  warnings?: string[];
};

class InvalidReferenceError extends Error {}

class RestartConfirmationRequiredError extends Error {
  constructor(
    readonly restarting: string[],
    readonly continuing: string[],
  ) {
    super("Some claims will restart.");
  }
}

function valuesOf(formData: FormData): Record<string, string> {
  return Object.fromEntries(
    [...formData.entries()].filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "");
    errors[key] ??= issue.message;
  }
  return errors;
}

async function requireConfigurator() {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) {
    throw new Error(
      "You do not have permission to manage workflow configuration.",
    );
  }
  return user;
}

function jsonSafe(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function mapWriteError(error: unknown, values?: Record<string, string>) {
  if (error instanceof InvalidReferenceError) {
    return {
      message: error.message,
      values,
    } satisfies ConfigFormState;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return {
        message: "A record with that key already exists. Use a unique value.",
        values,
      } satisfies ConfigFormState;
    }
    if (error.code === "P2025") {
      return {
        message: "This record no longer exists. Refresh and try again.",
      };
    }
    if (error.code === "P2003") {
      return {
        message: "This change conflicts with an existing record.",
        values,
      } satisfies ConfigFormState;
    }
  }
  throw error;
}

async function configurationMessages(
  tx: Prisma.TransactionClient,
): Promise<string[]> {
  const [statuses, transitions] = await Promise.all([
    tx.status.findMany({
      select: { id: true, category: true, isInitial: true, isActive: true },
    }),
    tx.statusTransition.findMany({
      select: {
        id: true,
        fromStatusId: true,
        toStatusId: true,
        actionKey: true,
        approvalMode: true,
        isActive: true,
        approvalTargets: {
          where: { isActive: true },
          select: {
            kind: true,
            systemRoleId: true,
            customRoleId: true,
            departmentId: true,
            userId: true,
          },
        },
      },
    }),
  ]);
  const messages = validateTransitionConfiguration(transitions, statuses);
  for (const transition of transitions) {
    if (
      transition.approvalTargets.length > 0 ||
      transition.approvalMode !== "ONE"
    ) {
      messages.push(
        ...validateApprovalConfiguration(
          transition.approvalMode,
          transition.approvalTargets,
        ).map(
          (message) =>
            `Transition ${transition.actionKey} (${transition.id}): ${message}`,
        ),
      );
    }
  }
  return messages;
}

export async function saveStatus(
  _previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  const user = await requireConfigurator();
  const values = valuesOf(formData);
  const parsed = statusSchema.safeParse({
    id: formData.get("id") || undefined,
    name: formData.get("name"),
    category: formData.get("category"),
    isInitial: formData.get("isInitial") === "on",
    isActive: formData.get("isActive") === "on",
    sortOrder: formData.get("sortOrder") ?? "0",
  });
  if (!parsed.success) {
    return {
      message: "Please correct the highlighted fields.",
      errors: fieldErrors(parsed.error.issues),
      values,
    };
  }

  const { db } = await import("@/lib/db");
  try {
    await db.$transaction(async (tx) => {
      const before = parsed.data.id
        ? await tx.status.findUnique({
            where: { id: parsed.data.id },
            select: {
              id: true,
              name: true,
              category: true,
              isInitial: true,
              isActive: true,
              sortOrder: true,
              _count: {
                select: {
                  matters: true,
                  workflowFrom: true,
                  workflowTo: true,
                },
              },
            },
          })
        : null;
      if (parsed.data.id && !before)
        throw new InvalidReferenceError("Status not found.");
      if (before) {
        const protection = validateStatusHistoryProtection(
          { name: parsed.data.name, category: parsed.data.category },
          before,
          {
            matterCount: before._count.matters,
            workflowEventCount:
              before._count.workflowFrom + before._count.workflowTo,
          },
        );
        if (protection.length > 0) {
          throw new InvalidReferenceError(protection.join(" "));
        }
      }
      const data = {
        name: parsed.data.name,
        category: parsed.data.category,
        isInitial: parsed.data.isInitial,
        isActive: parsed.data.isActive,
        sortOrder: parsed.data.sortOrder,
      };
      const after = parsed.data.id
        ? await tx.status.update({ where: { id: parsed.data.id }, data })
        : await tx.status.create({ data });
      await logAudit(tx, {
        userId: user.id,
        action: "config.status_saved",
        entityType: "Status",
        entityId: after.id,
        before: before ? jsonSafe(before) : undefined,
        after: jsonSafe(after),
      });
    });
  } catch (error) {
    return mapWriteError(error, values);
  }
  revalidatePath("/admin/workflow");
  return { message: "Status saved." };
}

export async function saveTransition(
  _previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  const user = await requireConfigurator();
  const values = valuesOf(formData);
  const roleIds = formData
    .getAll("roleIds")
    .filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
  const parsed = transitionSchema.safeParse({
    id: formData.get("id") || undefined,
    fromStatusId: formData.get("fromStatusId"),
    toStatusId: formData.get("toStatusId"),
    actionKey: formData.get("actionKey"),
    label: formData.get("label"),
    requiresRemarks: formData.get("requiresRemarks") === "on",
    requiresClosureDocument: formData.get("requiresClosureDocument") === "on",
    requiresSupportingDocument:
      formData.get("requiresSupportingDocument") === "on",
    approvalMode: formData.get("approvalMode") ?? "ONE",
    isActive: formData.get("isActive") === "on",
    roleIds,
  });
  if (!parsed.success) {
    return {
      message: "Please correct the highlighted fields.",
      errors: fieldErrors(parsed.error.issues),
      values,
    };
  }
  if (parsed.data.fromStatusId === parsed.data.toStatusId) {
    return {
      message: "The from and to statuses must be different.",
      values,
    };
  }

  const { db } = await import("@/lib/db");
  try {
    await db.$transaction(async (tx) => {
      const [statuses, roles] = await Promise.all([
        tx.status.findMany({
          where: {
            id: { in: [parsed.data.fromStatusId, parsed.data.toStatusId] },
          },
          select: { id: true },
        }),
        tx.role.findMany({
          where: { id: { in: roleIds } },
          select: { id: true },
        }),
      ]);
      if (
        statuses.length !== 2 ||
        roles.length !== roleIds.length ||
        roleIds.length === 0
      ) {
        throw new InvalidReferenceError(
          "Select valid statuses and at least one role.",
        );
      }
      const before = parsed.data.id
        ? await tx.statusTransition.findUnique({
            where: { id: parsed.data.id },
            include: { allowedRoles: { select: { id: true } } },
          })
        : null;
      if (parsed.data.id && !before) {
        throw new InvalidReferenceError("Transition not found.");
      }
      const data = {
        fromStatusId: parsed.data.fromStatusId,
        toStatusId: parsed.data.toStatusId,
        actionKey: parsed.data.actionKey,
        label: parsed.data.label,
        requiresRemarks: parsed.data.requiresRemarks,
        requiresClosureDocument: parsed.data.requiresClosureDocument,
        requiresSupportingDocument: parsed.data.requiresSupportingDocument,
        approvalMode: parsed.data.approvalMode,
        isActive: parsed.data.isActive,
      };
      const after = parsed.data.id
        ? await tx.statusTransition.update({
            where: { id: parsed.data.id },
            data: {
              ...data,
              allowedRoles: { set: roleIds.map((id) => ({ id })) },
            },
          })
        : await tx.statusTransition.create({
            data: {
              ...data,
              allowedRoles: { connect: roleIds.map((id) => ({ id })) },
            },
          });
      const approvalTargets = await tx.workflowApprovalTarget.findMany({
        where: { transitionId: after.id, isActive: true },
        select: {
          kind: true,
          systemRoleId: true,
          customRoleId: true,
          departmentId: true,
          userId: true,
        },
      });
      if (approvalTargets.length > 0 || parsed.data.approvalMode !== "ONE") {
        const approvalMessages = validateApprovalConfiguration(
          parsed.data.approvalMode,
          approvalTargets,
        );
        if (approvalMessages.length > 0) {
          throw new InvalidReferenceError(approvalMessages.join(" "));
        }
      }
      await logAudit(tx, {
        userId: user.id,
        action: "config.transition_saved",
        entityType: "StatusTransition",
        entityId: after.id,
        before: before ? jsonSafe(before) : undefined,
        after: jsonSafe({ ...after, roleIds }),
      });
      const messages = await configurationMessages(tx);
      if (messages.some((message) => !message.startsWith("Warning:"))) {
        throw new InvalidReferenceError(
          `Configuration is invalid: ${messages
            .filter((message) => !message.startsWith("Warning:"))
            .join(" ")}`,
        );
      }
    });
  } catch (error) {
    return mapWriteError(error, values);
  }
  revalidatePath("/admin/workflow");
  return { message: "Transition saved." };
}

export async function saveAgeingBucket(
  _previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  const user = await requireConfigurator();
  const values = valuesOf(formData);
  const parsed = ageingBucketSchema.safeParse({
    id: formData.get("id") || undefined,
    label: formData.get("label"),
    minDays: formData.get("minDays") ?? "0",
    maxDays: formData.get("maxDays") || null,
    sortOrder: formData.get("sortOrder") ?? "0",
  });
  if (!parsed.success) {
    return {
      message: "Please correct the highlighted fields.",
      errors: fieldErrors(parsed.error.issues),
      values,
    };
  }
  const { db } = await import("@/lib/db");
  try {
    await db.$transaction(async (tx) => {
      const before = parsed.data.id
        ? await tx.ageingBucket.findUnique({ where: { id: parsed.data.id } })
        : null;
      if (parsed.data.id && !before) {
        throw new InvalidReferenceError("Ageing bucket not found.");
      }
      const data = {
        label: parsed.data.label,
        minDays: parsed.data.minDays,
        maxDays: parsed.data.maxDays,
        sortOrder: parsed.data.sortOrder,
      };
      const after = parsed.data.id
        ? await tx.ageingBucket.update({ where: { id: parsed.data.id }, data })
        : await tx.ageingBucket.create({ data });
      await logAudit(tx, {
        userId: user.id,
        action: "config.ageing_bucket_saved",
        entityType: "AgeingBucket",
        entityId: after.id,
        before: before ? jsonSafe(before) : undefined,
        after: jsonSafe(after),
      });
    });
  } catch (error) {
    return mapWriteError(error, values);
  }
  revalidatePath("/admin/workflow");
  return { message: "Ageing bucket saved." };
}

export async function saveApprovalTarget(
  _previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  const user = await requireConfigurator();
  const values = valuesOf(formData);
  const parsed = approvalTargetSchema.safeParse({
    id: formData.get("id") || undefined,
    transitionId: formData.get("transitionId"),
    kind: formData.get("kind"),
    systemRoleId: formData.get("systemRoleId") || undefined,
    customRoleId: formData.get("customRoleId") || undefined,
    departmentId: formData.get("departmentId") || undefined,
    userId: formData.get("userId") || undefined,
    isActive: formData.get("isActive") === "on",
  });
  if (!parsed.success) {
    return {
      message: "Please correct the highlighted fields.",
      errors: fieldErrors(parsed.error.issues),
      values,
    };
  }
  const { db } = await import("@/lib/db");
  try {
    await db.$transaction(async (tx) => {
      const transitionCount = await tx.statusTransition.count({
        where: { id: parsed.data.transitionId },
      });
      if (transitionCount !== 1) {
        throw new InvalidReferenceError("Select a valid transition.");
      }
      const targets = await tx.workflowApprovalTarget.findMany({
        where: { transitionId: parsed.data.transitionId, isActive: true },
        select: {
          id: true,
          kind: true,
          systemRoleId: true,
          customRoleId: true,
          departmentId: true,
          userId: true,
        },
      });
      const modeRow = await tx.statusTransition.findUniqueOrThrow({
        where: { id: parsed.data.transitionId },
        select: { approvalMode: true },
      });
      const asIdentity = (target: {
        kind: "SYSTEM_ROLE" | "CUSTOM_ROLE" | "DEPARTMENT" | "USER";
        systemRoleId?: string | null;
        customRoleId?: string | null;
        departmentId?: string | null;
        userId?: string | null;
      }) => ({
        kind: target.kind,
        systemRoleId: target.systemRoleId ?? null,
        customRoleId: target.customRoleId ?? null,
        departmentId: target.departmentId ?? null,
        userId: target.userId ?? null,
      });
      const retainedTargets = targets
        .filter((target) => target.id !== parsed.data.id)
        .map(asIdentity);
      if (parsed.data.isActive) {
        retainedTargets.push(asIdentity(parsed.data));
      }
      const messages = validateApprovalConfiguration(
        modeRow.approvalMode,
        retainedTargets,
      );
      if (messages.length > 0) {
        throw new InvalidReferenceError(messages.join(" "));
      }
      const before = parsed.data.id
        ? await tx.workflowApprovalTarget.findUnique({
            where: { id: parsed.data.id },
          })
        : null;
      const data = {
        transitionId: parsed.data.transitionId,
        kind: parsed.data.kind,
        systemRoleId: parsed.data.systemRoleId ?? null,
        customRoleId: parsed.data.customRoleId ?? null,
        departmentId: parsed.data.departmentId ?? null,
        userId: parsed.data.userId ?? null,
        isActive: parsed.data.isActive,
      };
      const after = parsed.data.id
        ? await tx.workflowApprovalTarget.update({
            where: { id: parsed.data.id },
            data,
          })
        : await tx.workflowApprovalTarget.create({ data });
      await logAudit(tx, {
        userId: user.id,
        action: "config.approval_target_saved",
        entityType: "WorkflowApprovalTarget",
        entityId: after.id,
        before: before ? jsonSafe(before) : undefined,
        after: jsonSafe(after),
      });
    });
  } catch (error) {
    return mapWriteError(error, values);
  }
  revalidatePath("/admin/workflow");
  return { message: "Approval target saved." };
}

export async function deleteApprovalTarget(
  previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  return removeConfigRow(
    previous,
    formData,
    "workflowApprovalTarget",
    "config.approval_target_deleted",
  );
}

export async function saveWorkflowCondition(
  _previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  const user = await requireConfigurator();
  const values = valuesOf(formData);
  const parsed = workflowConditionSchema.safeParse({
    id: formData.get("id") || undefined,
    transitionId: formData.get("transitionId"),
    projectId: formData.get("projectId") || undefined,
    documentTypeId: formData.get("documentTypeId") || undefined,
    isActive: formData.get("isActive") === "on",
  });
  if (!parsed.success) {
    return {
      message: "Please correct the highlighted fields.",
      errors: fieldErrors(parsed.error.issues),
      values,
    };
  }
  if (!parsed.data.projectId && !parsed.data.documentTypeId) {
    return { message: "Select a project or a document type.", values };
  }
  const { db } = await import("@/lib/db");
  try {
    await db.$transaction(async (tx) => {
      const before = parsed.data.id
        ? await tx.workflowCondition.findUnique({
            where: { id: parsed.data.id },
          })
        : null;
      const data = {
        transitionId: parsed.data.transitionId,
        projectId: parsed.data.projectId ?? null,
        documentTypeId: parsed.data.documentTypeId ?? null,
        isActive: parsed.data.isActive,
      };
      const after = parsed.data.id
        ? await tx.workflowCondition.update({
            where: { id: parsed.data.id },
            data,
          })
        : await tx.workflowCondition.create({ data });
      await logAudit(tx, {
        userId: user.id,
        action: "config.condition_saved",
        entityType: "WorkflowCondition",
        entityId: after.id,
        before: before ? jsonSafe(before) : undefined,
        after: jsonSafe(after),
      });
    });
  } catch (error) {
    return mapWriteError(error, values);
  }
  revalidatePath("/admin/workflow");
  return { message: "Condition saved." };
}

export async function deleteWorkflowCondition(
  previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  return removeConfigRow(
    previous,
    formData,
    "workflowCondition",
    "config.condition_deleted",
  );
}

type RemovableConfigTable = "workflowApprovalTarget" | "workflowCondition";

async function removeConfigRow(
  _previous: ConfigFormState,
  formData: FormData,
  table: RemovableConfigTable,
  action: string,
): Promise<ConfigFormState> {
  const user = await requireConfigurator();
  const id = formData.get("id");
  const parsed = statusSchema.shape.id.safeParse(id || undefined);
  if (!parsed.success || !parsed.data) {
    return { message: "Invalid record." };
  }
  const recordId = parsed.data;
  const { db } = await import("@/lib/db");
  try {
    await db.$transaction(async (tx) => {
      if (table === "workflowApprovalTarget") {
        const before = await tx.workflowApprovalTarget.findUnique({
          where: { id: recordId },
          select: {
            id: true,
            transitionId: true,
            kind: true,
            systemRoleId: true,
            customRoleId: true,
            departmentId: true,
            userId: true,
            isActive: true,
            transition: { select: { approvalMode: true } },
          },
        });
        if (!before) throw new InvalidReferenceError("Record not found.");
        const remaining = await tx.workflowApprovalTarget.findMany({
          where: {
            transitionId: before.transitionId,
            isActive: true,
            id: { not: recordId },
          },
          select: {
            kind: true,
            systemRoleId: true,
            customRoleId: true,
            departmentId: true,
            userId: true,
          },
        });
        if (remaining.length > 0 || before.transition.approvalMode !== "ONE") {
          const messages = validateApprovalConfiguration(
            before.transition.approvalMode,
            remaining,
          );
          if (messages.length > 0) {
            throw new InvalidReferenceError(messages.join(" "));
          }
        }
        await tx.workflowApprovalTarget.delete({ where: { id: recordId } });
        await logAudit(tx, {
          userId: user.id,
          action,
          entityType: table,
          entityId: recordId,
          before: jsonSafe(before),
        });
      } else {
        const before = await tx.workflowCondition.findUnique({
          where: { id: recordId },
        });
        if (!before) throw new InvalidReferenceError("Record not found.");
        await tx.workflowCondition.delete({ where: { id: recordId } });
        await logAudit(tx, {
          userId: user.id,
          action,
          entityType: table,
          entityId: recordId,
          before: jsonSafe(before),
        });
      }
    });
  } catch (error) {
    return mapWriteError(error);
  }
  revalidatePath("/admin/workflow");
  return { message: "Rule removed." };
}

async function publishCurrentConfiguration(
  tx: Prisma.TransactionClient,
  user: CurrentUser,
  options: { confirmRestart?: boolean } = {},
): Promise<{ version: number; id: string }> {
  const draftSnapshot = await tx.workflowConfigVersion.findFirst({
    where: { status: "DRAFT" },
    orderBy: { version: "desc" },
    select: { snapshot: true },
  });
  const draftRouting = workflowRoutingFromSnapshot(draftSnapshot?.snapshot);
  // Carry the latest published routing forward when a legacy editor
  // publishes without a routing draft, so routing cannot vanish silently.
  const currentRouting =
    draftRouting ??
    workflowRoutingFromSnapshot(
      (
        await tx.workflowConfigVersion.findFirst({
          where: { status: "PUBLISHED" },
          orderBy: { version: "desc" },
          select: { snapshot: true },
        })
      )?.snapshot,
    );
  // A dynamic routing graph replaces the legacy matrix. Legacy matrix
  // checks only gate a publish that has no routing graph.
  if (!currentRouting) {
    const messages = await configurationMessages(tx);
    const errors = messages.filter(
      (message) => !message.startsWith("Warning:"),
    );
    if (errors.length > 0) {
      throw new InvalidReferenceError(errors.join(" "));
    }
    const builderErrors = await builderPublishErrors(tx);
    if (builderErrors.length > 0) {
      throw new InvalidReferenceError(builderErrors.join(" "));
    }
  }
  const [
    statuses,
    transitions,
    targets,
    conditions,
    buckets,
    settings,
    roles,
    customRoles,
    departments,
    latest,
    currentDraft,
    previousPublished,
  ] = await Promise.all([
    tx.status.findMany({ orderBy: [{ sortOrder: "asc" }] }),
    tx.statusTransition.findMany({
      orderBy: [{ label: "asc" }],
      include: { allowedRoles: { select: { id: true, key: true } } },
    }),
    tx.workflowApprovalTarget.findMany(),
    tx.workflowCondition.findMany(),
    tx.ageingBucket.findMany({ orderBy: [{ sortOrder: "asc" }] }),
    tx.setting.findMany({
      where: { key: { in: Object.keys(SETTING_DEFINITIONS) } },
    }),
    tx.role.findMany({
      select: {
        id: true,
        key: true,
        name: true,
        permissions: { select: { action: true } },
      },
    }),
    tx.customRole.findMany({
      select: {
        id: true,
        key: true,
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
    tx.department.findMany({
      select: { id: true, name: true, code: true, isActive: true },
    }),
    tx.workflowConfigVersion.findFirst({
      orderBy: { version: "desc" },
      select: { version: true },
    }),
    tx.workflowConfigVersion.findFirst({
      where: { status: "DRAFT" },
      orderBy: { version: "desc" },
      select: { id: true, version: true, snapshot: true },
    }),
    tx.workflowConfigVersion.findFirst({
      where: { status: "PUBLISHED" },
      orderBy: { version: "desc" },
      select: { id: true, version: true },
    }),
  ]);
  const routing = currentRouting;
  if (routing) {
    const routingErrors = routingErrorMessages(
      validateWorkflowRouting(routing, statuses),
    );
    if (routingErrors.length > 0) {
      throw new InvalidReferenceError(routingErrors.join(" "));
    }
  }
  const layout =
    parseLayoutFromSnapshot(currentDraft?.snapshot) ?? EMPTY_WORKFLOW_LAYOUT;
  const version = currentDraft?.version ?? (latest?.version ?? 0) + 1;
  const snapshot = jsonSafe({
    layout,
    statuses,
    transitions,
    targets,
    conditions,
    ageingBuckets: buckets,
    settings,
    roles,
    customRoles,
    departments,
    ...(routing ? { routing } : {}),
  });
  const published = currentDraft
    ? await tx.workflowConfigVersion.update({
        where: { id: currentDraft.id },
        data: {
          status: "PUBLISHED",
          snapshot,
          publishedBy: user.id,
          publishedAt: new Date(),
        },
      })
    : await tx.workflowConfigVersion.create({
        data: {
          version,
          status: "PUBLISHED",
          snapshot,
          createdBy: user.id,
          publishedBy: user.id,
          publishedAt: new Date(),
        },
      });
  await logAudit(tx, {
    userId: user.id,
    action: "config.published",
    entityType: "WorkflowConfigVersion",
    entityId: published.id,
    after: jsonSafe({ version, status: published.status }),
  });
  if (routing) {
    const impact = await loadPublishImpact(tx, routing);
    if (impact.restarting.length > 0 && !options.confirmRestart) {
      throw new RestartConfirmationRequiredError(
        impact.restarting,
        impact.continuing,
      );
    }
    await migrateActiveRoutingMatters(
      tx,
      previousPublished?.id ?? null,
      published.id,
      routing,
      user.id,
    );
  }
  return { version, id: published.id };
}

export async function publishWorkflowConfig(
  previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  void previous;
  void formData;
  const user = await requireConfigurator();
  const { db } = await import("@/lib/db");
  try {
    const result = await db.$transaction((tx) =>
      publishCurrentConfiguration(tx, user, { confirmRestart: true }),
    );
    revalidatePath("/admin/workflow");
    void result;
    return { message: "Configuration published." };
  } catch (error) {
    return mapWriteError(error);
  }
}

export async function publishGuidedWorkflow(input: {
  routing: unknown;
  confirmRestart?: boolean;
}): Promise<ConfigFormState & { publishedVersion?: number }> {
  const user = await requireUser().catch(() => null);
  if (!user || user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) {
    return {
      message: "You do not have permission to publish workflow configuration.",
    };
  }
  const parsed = workflowRoutingSchema.safeParse(input.routing);
  if (!parsed.success) {
    return {
      message: "The workflow on screen is not valid. Fix the problems first.",
    };
  }
  const { db } = await import("@/lib/db");
  const statuses = await db.status.findMany({
    select: {
      id: true,
      category: true,
      isInitial: true,
      isActive: true,
    },
  });
  const errors = plainValidationMessages(parsed.data, statuses);
  if (errors.length > 0) {
    return {
      message: "Fix the problems before publishing.",
      warnings: errors,
    };
  }
  try {
    const result = await db.$transaction(async (tx) => {
      const impact = await loadPublishImpact(tx, parsed.data);
      if (impact.restarting.length > 0 && !input.confirmRestart) {
        throw new RestartConfirmationRequiredError(
          impact.restarting,
          impact.continuing,
        );
      }
      await persistRoutingDraft(
        tx,
        user.id,
        parsed.data,
        "config.routing_draft_saved",
      );
      return publishCurrentConfiguration(tx, user, { confirmRestart: true });
    });
    revalidatePath("/admin/workflow");
    return {
      message: `Published. New claims will use this workflow from now on. Version ${result.version} is live.`,
      publishedVersion: result.version,
    };
  } catch (error) {
    if (error instanceof RestartConfirmationRequiredError) {
      return {
        message: `${error.restarting.length} claim${
          error.restarting.length === 1 ? "" : "s"
        } will restart from the beginning. Confirm the restart to publish.`,
        warnings: [
          ...error.restarting.map((label) => `Will restart: ${label}`),
          ...error.continuing.map((label) => `Will continue: ${label}`),
        ],
      };
    }
    return mapWriteError(error);
  }
}

async function builderPublishErrors(
  tx: Prisma.TransactionClient,
): Promise<string[]> {
  const [transitions, users] = await Promise.all([
    tx.statusTransition.findMany({
      where: { isActive: true },
      select: {
        id: true,
        label: true,
        approvalMode: true,
        approvalTargets: {
          select: {
            kind: true,
            systemRoleId: true,
            customRoleId: true,
            departmentId: true,
            userId: true,
            isActive: true,
          },
        },
      },
    }),
    tx.user.findMany({
      where: { isActive: true },
      select: {
        id: true,
        roleId: true,
        customRoleId: true,
        departmentId: true,
        customRole: { select: { isActive: true } },
        department: { select: { isActive: true } },
      },
    }),
  ]);
  const errors: string[] = [];
  for (const transition of transitions) {
    const activeTargets = transition.approvalTargets.filter(
      (target) => target.isActive,
    );
    if (activeTargets.length === 0 && transition.approvalMode !== "ONE") {
      errors.push(`${transition.label} has no active approval targets.`);
      continue;
    }
    if (transition.approvalMode === "ONE" && activeTargets.length > 1) {
      errors.push(`${transition.label} needs exactly one target for ONE.`);
    }
    for (const target of activeTargets) {
      const identity: ApprovalTargetIdentity = {
        kind: target.kind,
        systemRoleId: target.systemRoleId,
        customRoleId: target.customRoleId,
        departmentId: target.departmentId,
        userId: target.userId,
      };
      const eligible = users.some(
        (candidate) =>
          (target.kind !== "CUSTOM_ROLE" ||
            candidate.customRole?.isActive === true) &&
          (target.kind !== "DEPARTMENT" ||
            candidate.department?.isActive === true) &&
          targetMatchesUser(identity, candidate),
      );
      if (!eligible) {
        errors.push(
          `${transition.label} has an approval target with no eligible user.`,
        );
      }
    }
  }
  return errors;
}

function parseLayoutFromSnapshot(value: unknown): WorkflowLayout | null {
  const parsed = z
    .object({ layout: workflowLayoutSchema.optional() })
    .passthrough()
    .safeParse(value);
  return parsed.success ? (parsed.data.layout ?? EMPTY_WORKFLOW_LAYOUT) : null;
}

export async function saveWorkflowDraft(
  _previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  const user = await requireConfigurator();
  const rawLayout = formData.get("layout");
  if (typeof rawLayout !== "string") {
    return { message: "The workflow layout is missing." };
  }
  let candidate: unknown;
  try {
    candidate = JSON.parse(rawLayout);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { message: "The workflow layout is invalid." };
    }
    throw error;
  }
  const parsed = workflowLayoutSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      message: "The workflow layout is invalid. Refresh and try again.",
    };
  }

  const { db } = await import("@/lib/db");
  try {
    await db.$transaction(async (tx) => {
      const [latest, draft] = await Promise.all([
        tx.workflowConfigVersion.findFirst({
          orderBy: { version: "desc" },
          select: { version: true },
        }),
        tx.workflowConfigVersion.findFirst({
          where: { status: "DRAFT" },
          orderBy: { version: "desc" },
          select: { id: true, version: true, snapshot: true },
        }),
      ]);
      const existing =
        draft && typeof draft.snapshot === "object" && draft.snapshot !== null
          ? (draft.snapshot as Record<string, unknown>)
          : {};
      const snapshot = jsonSafe({ ...existing, layout: parsed.data });
      const saved = draft
        ? await tx.workflowConfigVersion.update({
            where: { id: draft.id },
            data: { snapshot },
          })
        : await tx.workflowConfigVersion.create({
            data: {
              version: (latest?.version ?? 0) + 1,
              status: "DRAFT",
              snapshot,
              createdBy: user.id,
            },
          });
      await logAudit(tx, {
        userId: user.id,
        action: "config.workflow_draft_saved",
        entityType: "WorkflowConfigVersion",
        entityId: saved.id,
        before: draft ? jsonSafe(draft.snapshot) : undefined,
        after: snapshot,
      });
    });
  } catch (error) {
    return mapWriteError(error);
  }
  revalidatePath("/admin/workflow");
  return { message: "Workflow draft saved." };
}

async function persistRoutingDraft(
  tx: Prisma.TransactionClient,
  userId: string,
  routing: ReturnType<typeof workflowRoutingSchema.parse>,
  auditAction: string,
) {
  const [latest, draft] = await Promise.all([
    tx.workflowConfigVersion.findFirst({
      orderBy: { version: "desc" },
      select: { version: true },
    }),
    tx.workflowConfigVersion.findFirst({
      where: { status: "DRAFT" },
      orderBy: { version: "desc" },
      select: { id: true, version: true, snapshot: true },
    }),
  ]);
  const existing =
    draft && typeof draft.snapshot === "object" && draft.snapshot !== null
      ? (draft.snapshot as Record<string, unknown>)
      : {};
  const snapshot = jsonSafe({ ...existing, routing });
  const saved = draft
    ? await tx.workflowConfigVersion.update({
        where: { id: draft.id },
        data: { snapshot },
      })
    : await tx.workflowConfigVersion.create({
        data: {
          version: (latest?.version ?? 0) + 1,
          status: "DRAFT",
          snapshot,
          createdBy: userId,
        },
      });
  await logAudit(tx, {
    userId,
    action: auditAction,
    entityType: "WorkflowConfigVersion",
    entityId: saved.id,
    before: draft ? jsonSafe(draft.snapshot) : undefined,
    after: snapshot,
  });
  return saved;
}

async function routingValidationForClient(
  tx: Prisma.TransactionClient,
  routing: ReturnType<typeof workflowRoutingSchema.parse>,
) {
  const statuses = await tx.status.findMany({
    select: {
      id: true,
      category: true,
      isInitial: true,
      isActive: true,
    },
  });
  return validateWorkflowRouting(routing, statuses);
}

/** Save a schema-valid routing draft; semantic errors are returned as warnings. */
export async function saveWorkflowRoutingDraft(
  _previous: ConfigFormState,
  formData: FormData,
): Promise<ConfigFormState> {
  const user = await requireConfigurator();
  const raw = formData.get("routing");
  if (typeof raw !== "string") {
    return { message: "The routing draft is missing." };
  }
  let candidate: unknown;
  try {
    candidate = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { message: "The routing draft is invalid JSON." };
    }
    throw error;
  }
  const parsed = workflowRoutingSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      message: "The routing draft is invalid.",
      errors: fieldErrors(parsed.error.issues),
    };
  }

  const { db } = await import("@/lib/db");
  let messages: Awaited<ReturnType<typeof routingValidationForClient>> = [];
  try {
    await db.$transaction(async (tx) => {
      messages = await routingValidationForClient(tx, parsed.data);
      await persistRoutingDraft(
        tx,
        user.id,
        parsed.data,
        "config.routing_draft_saved",
      );
    });
  } catch (error) {
    return mapWriteError(error);
  }
  revalidatePath("/admin/workflow");
  return {
    message: messages.some((message) => message.severity === "error")
      ? "Routing draft saved with validation issues."
      : "Routing draft saved.",
    warnings: messages.map(
      (message) => `${message.severity.toUpperCase()}: ${message.message}`,
    ),
  };
}

/** Re-run routing validation against the persisted draft without saving. */
export async function validateWorkflowRoutingDraft(
  _previous: ConfigFormState,
  _formData: FormData,
): Promise<ConfigFormState> {
  void _previous;
  void _formData;
  await requireConfigurator();
  const { db } = await import("@/lib/db");
  const draft = await db.workflowConfigVersion.findFirst({
    where: { status: "DRAFT" },
    orderBy: { version: "desc" },
    select: { snapshot: true },
  });
  const routing = workflowRoutingFromSnapshot(draft?.snapshot);
  if (!routing) {
    return { message: "No routing draft exists yet." };
  }
  const messages = await db.$transaction((tx) =>
    routingValidationForClient(tx, routing),
  );
  const errors = messages.filter((message) => message.severity === "error");
  revalidatePath("/admin/workflow");
  return {
    message:
      errors.length === 0
        ? "Routing is valid and ready to publish."
        : "Routing validation failed.",
    warnings: messages.map(
      (message) => `${message.severity.toUpperCase()}: ${message.message}`,
    ),
  };
}

/** Convert the legacy transition matrix into an editable routing draft. */
export async function convertTransitionsToRoutingDraft(
  _previous: ConfigFormState,
  _formData: FormData,
): Promise<ConfigFormState> {
  void _previous;
  void _formData;
  const user = await requireConfigurator();
  const { db } = await import("@/lib/db");
  let messages: Awaited<ReturnType<typeof routingValidationForClient>> = [];
  let conversionWarnings: string[] = [];
  try {
    await db.$transaction(async (tx) => {
      const [statuses, transitions] = await Promise.all([
        tx.status.findMany({
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        }),
        tx.statusTransition.findMany({
          where: { isActive: true },
          include: {
            allowedRoles: { select: { id: true } },
            approvalTargets: {
              where: { isActive: true },
              select: {
                id: true,
                kind: true,
                systemRoleId: true,
                customRoleId: true,
                departmentId: true,
                userId: true,
                isActive: true,
              },
            },
            conditions: {
              where: { isActive: true },
              select: {
                projectId: true,
                documentTypeId: true,
                isActive: true,
              },
            },
          },
        }),
      ]);
      conversionWarnings = transitions
        .filter(
          (transition) =>
            transition.approvalTargets.length > 0 &&
            transition.allowedRoles.length > 0,
        )
        .map(
          (transition) =>
            `WARNING: ${transition.label} has both allowed roles and approval targets; review the converted assignees against the legacy role-and-target intersection.`,
        );
      if (transitions.length === 0) {
        throw new InvalidReferenceError(
          "There are no active transitions to convert.",
        );
      }
      const routing = routingFromTransitionMatrix({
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
          isActive: transition.isActive,
          approvalMode: transition.approvalMode,
          requiresRemarks: transition.requiresRemarks,
          requiresClosureDocument: transition.requiresClosureDocument,
          requiresSupportingDocument: transition.requiresSupportingDocument,
          allowedRoles: transition.allowedRoles,
          conditions: transition.conditions,
          targets: transition.approvalTargets,
        })),
      });
      messages = await routingValidationForClient(tx, routing);
      await persistRoutingDraft(
        tx,
        user.id,
        routing,
        "config.routing_converted",
      );
    });
  } catch (error) {
    return mapWriteError(error);
  }
  revalidatePath("/admin/workflow");
  return {
    message: "Converted the transition matrix into a routing draft.",
    warnings: [
      ...messages.map(
        (message) => `${message.severity.toUpperCase()}: ${message.message}`,
      ),
      ...conversionWarnings,
    ],
  };
}
