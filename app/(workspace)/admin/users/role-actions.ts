"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { ACTIONS, canManageUsers } from "@/lib/authz";
import {
  customRoleSchema,
  customRoleScopeGrantsSchema,
  departmentSchema,
} from "@/lib/workflow-config";

export type RoleFormState = {
  message?: string;
  errors?: Record<string, string>;
  values?: Record<string, string>;
};

class InvalidReferenceError extends Error {}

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
    errors[String(issue.path[0] ?? "")] ??= issue.message;
  }
  return errors;
}

async function requireConfigurator() {
  const user = await requireUser();
  if (!canManageUsers(user)) {
    throw new Error("You do not have permission to manage roles.");
  }
  return user;
}

function jsonSafe(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function mapWriteError(
  error: unknown,
  values?: Record<string, string>,
): RoleFormState {
  if (error instanceof InvalidReferenceError)
    return { message: error.message, values };
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return { message: "That key or name is already in use.", values };
    }
    if (error.code === "P2025") return { message: "Record not found." };
    if (error.code === "P2003") {
      return {
        message: "This record is referenced and cannot be changed that way.",
        values,
      };
    }
  }
  throw error;
}

export async function saveDepartment(
  _previous: RoleFormState,
  formData: FormData,
): Promise<RoleFormState> {
  const user = await requireConfigurator();
  const values = valuesOf(formData);
  const parsed = departmentSchema.safeParse({
    id: formData.get("id") || undefined,
    name: formData.get("name"),
    code: formData.get("code") || undefined,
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
      const before = parsed.data.id
        ? await tx.department.findUnique({ where: { id: parsed.data.id } })
        : null;
      if (parsed.data.id && !before) {
        throw new InvalidReferenceError("Department not found.");
      }
      const data = {
        name: parsed.data.name,
        code: parsed.data.code ?? null,
        isActive: parsed.data.isActive,
      };
      const after = parsed.data.id
        ? await tx.department.update({ where: { id: parsed.data.id }, data })
        : await tx.department.create({ data });
      await logAudit(tx, {
        userId: user.id,
        action: "config.department_saved",
        entityType: "Department",
        entityId: after.id,
        before: before ? jsonSafe(before) : undefined,
        after: jsonSafe(after),
      });
    });
  } catch (error) {
    return mapWriteError(error, values);
  }
  revalidatePath("/admin/users");
  return { message: "Department saved." };
}

export async function saveCustomRole(
  _previous: RoleFormState,
  formData: FormData,
): Promise<RoleFormState> {
  const user = await requireConfigurator();
  const values = valuesOf(formData);
  const actionKeys = formData
    .getAll("actionKeys")
    .filter(
      (value): value is (typeof ACTIONS)[number] =>
        typeof value === "string" &&
        (ACTIONS as readonly string[]).includes(value) &&
        value !== "configure",
    );
  const parsed = customRoleSchema.safeParse({
    id: formData.get("id") || undefined,
    key: formData.get("key"),
    name: formData.get("name"),
    isActive: formData.get("isActive") === "on",
    actionKeys,
  });
  let scopeGrantInput: unknown;
  try {
    scopeGrantInput = JSON.parse(String(formData.get("scopeGrants") || "[]"));
  } catch {
    return {
      message: "Scope grants must be valid JSON.",
      errors: { scopeGrants: "Enter a valid JSON array of scope grants." },
      values,
    };
  }
  const parsedScopeGrants =
    customRoleScopeGrantsSchema.safeParse(scopeGrantInput);
  if (!parsed.success || !parsedScopeGrants.success) {
    return {
      message: "Please correct the highlighted fields.",
      errors: {
        ...(parsed.success ? {} : fieldErrors(parsed.error.issues)),
        ...(parsedScopeGrants.success
          ? {}
          : { scopeGrants: parsedScopeGrants.error.issues[0]?.message }),
      },
      values,
    };
  }
  const { db } = await import("@/lib/db");
  try {
    await db.$transaction(async (tx) => {
      const before = parsed.data.id
        ? await tx.customRole.findUnique({
            where: { id: parsed.data.id },
            include: {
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
          })
        : null;
      if (parsed.data.id && !before) {
        throw new InvalidReferenceError("Custom role not found.");
      }
      const data = {
        key: parsed.data.key,
        name: parsed.data.name,
        isActive: parsed.data.isActive,
      };
      const after = parsed.data.id
        ? await tx.customRole.update({ where: { id: parsed.data.id }, data })
        : await tx.customRole.create({ data });
      if (parsed.data.id) {
        await tx.customRolePermission.deleteMany({
          where: { roleId: after.id },
        });
      }
      if (parsed.data.actionKeys.length > 0) {
        await tx.customRolePermission.createMany({
          data: parsed.data.actionKeys.map((action) => ({
            roleId: after.id,
            action,
          })),
        });
      }
      if (parsed.data.id) {
        await tx.customRoleScopeGrant.deleteMany({
          where: { roleId: after.id },
        });
      }
      if (parsedScopeGrants.data.length > 0) {
        await tx.customRoleScopeGrant.createMany({
          data: parsedScopeGrants.data.map((grant) => ({
            roleId: after.id,
            effect: grant.effect,
            entityId: grant.entityId ?? null,
            projectId: grant.projectId ?? null,
            claimTypeId: grant.claimTypeId ?? null,
            actions: grant.actions,
          })),
        });
      }
      await logAudit(tx, {
        userId: user.id,
        action: "config.custom_role_saved",
        entityType: "CustomRole",
        entityId: after.id,
        before: before ? jsonSafe(before) : undefined,
        after: jsonSafe({
          ...after,
          actionKeys: parsed.data.actionKeys,
          scopeGrants: parsedScopeGrants.data,
        }),
      });
    });
  } catch (error) {
    return mapWriteError(error, values);
  }
  revalidatePath("/admin/users");
  return { message: "Custom role saved." };
}
