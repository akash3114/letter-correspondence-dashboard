"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Action } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { hashPassword, validatePasswordPolicy } from "@/lib/auth/password";
import { ACTIONS, can } from "@/lib/authz";

function field(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function rawField(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function ensureAllowedActions(values: string[]): Action[] {
  const invalid = values.find(
    (value) => !ACTIONS.some((action) => action === value),
  );
  if (invalid) throw new Error(`Unknown permission action: ${invalid}`);
  return [...new Set(values)] as Action[];
}

async function requireConfigurator() {
  const actor = await requireUser();
  if (!can(actor, "configure")) {
    throw new Error("You are not allowed to manage user access.");
  }
  return actor;
}

function refreshUsersPage() {
  revalidatePath("/admin/users");
  redirect("/admin/users");
}

export async function createUserAction(formData: FormData) {
  const actor = await requireConfigurator();
  const username = field(formData, "username").toLowerCase();
  const displayName = field(formData, "displayName");
  const email = field(formData, "email") || null;
  const roleId = field(formData, "roleId");
  const password = rawField(formData, "password");

  if (!/^[a-z0-9._-]{3,64}$/.test(username)) {
    throw new Error(
      "Username must be 3–64 characters: letters, numbers, . _ -",
    );
  }
  if (!displayName) throw new Error("Display name is required.");
  const policyError = validatePasswordPolicy(password);
  if (policyError) throw new Error(policyError);

  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    const role = await tx.role.findUniqueOrThrow({ where: { id: roleId } });
    const user = await tx.user.create({
      data: {
        username,
        displayName,
        email,
        roleId: role.id,
        passwordHash,
        mustChangePassword: true,
      },
    });
    await logAudit(tx, {
      userId: actor.id,
      action: "user.created",
      entityType: "User",
      entityId: user.id,
      after: {
        username,
        displayName,
        email,
        role: role.key,
        isActive: true,
        mustChangePassword: true,
      },
    });
  });
  refreshUsersPage();
}

export async function updateUserAction(formData: FormData) {
  const actor = await requireConfigurator();
  const userId = field(formData, "userId");
  const roleId = field(formData, "roleId");
  const isActive = formData.get("isActive") === "on";

  await db.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT "User"."id"
      FROM "User"
      INNER JOIN "Role" ON "Role"."id" = "User"."roleId"
      WHERE "Role"."key" = 'SUPER_ADMIN' AND "User"."isActive" = TRUE
      FOR UPDATE OF "User"
    `;
    const [target, nextRole] = await Promise.all([
      tx.user.findUniqueOrThrow({
        where: { id: userId },
        include: { role: true },
      }),
      tx.role.findUniqueOrThrow({ where: { id: roleId } }),
    ]);

    const removesActiveAdmin =
      target.isActive &&
      target.role.key === "SUPER_ADMIN" &&
      (!isActive || nextRole.key !== "SUPER_ADMIN");
    if (removesActiveAdmin) {
      const otherActiveAdmins = await tx.user.count({
        where: {
          isActive: true,
          role: { key: "SUPER_ADMIN" },
          id: { not: target.id },
        },
      });
      if (otherActiveAdmins === 0) {
        throw new Error("At least one active Super Admin must remain.");
      }
    }

    await tx.user.update({
      where: { id: target.id },
      data: { roleId: nextRole.id, isActive },
    });
    if (!isActive) {
      await tx.session.deleteMany({ where: { userId: target.id } });
    }
    await logAudit(tx, {
      userId: actor.id,
      action: "user.updated",
      entityType: "User",
      entityId: target.id,
      before: {
        role: target.role.key,
        isActive: target.isActive,
      },
      after: {
        role: nextRole.key,
        isActive,
        ...(isActive ? {} : { activeSessionsRevoked: true }),
      },
    });
  });
  refreshUsersPage();
}

export async function resetUserPasswordAction(formData: FormData) {
  const actor = await requireConfigurator();
  const userId = field(formData, "userId");
  const password = rawField(formData, "password");
  const policyError = validatePasswordPolicy(password);
  if (policyError) throw new Error(policyError);
  const passwordHash = await hashPassword(password);

  await db.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    await tx.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        passwordChangedAt: null,
        mustChangePassword: true,
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    await tx.session.deleteMany({ where: { userId } });
    await logAudit(tx, {
      userId: actor.id,
      action: "user.password_reset",
      entityType: "User",
      entityId: user.id,
      after: { mustChangePassword: true, activeSessionsRevoked: true },
    });
  });
  refreshUsersPage();
}

export async function updateRolePermissionsAction(formData: FormData) {
  const actor = await requireConfigurator();
  const roleId = field(formData, "roleId");
  const actions = ensureAllowedActions(
    formData
      .getAll("actions")
      .filter((value): value is string => typeof value === "string"),
  );

  await db.$transaction(async (tx) => {
    const role = await tx.role.findUniqueOrThrow({
      where: { id: roleId },
      include: { permissions: true },
    });
    const previousActions = role.permissions.map(({ action }) => action);
    await tx.rolePermission.deleteMany({ where: { roleId } });
    if (actions.length > 0) {
      await tx.rolePermission.createMany({
        data: actions.map((action) => ({ roleId, action })),
      });
    }
    await logAudit(tx, {
      userId: actor.id,
      action: "role.permissions_updated",
      entityType: "Role",
      entityId: roleId,
      before: previousActions,
      after: actions,
    });
  });
  refreshUsersPage();
}

export async function createScopeGrantAction(formData: FormData) {
  const actor = await requireConfigurator();
  const userId = field(formData, "userId");
  const effect = field(formData, "effect");
  const entityId = field(formData, "entityId") || null;
  const projectId = field(formData, "projectId") || null;
  const claimTypeId = field(formData, "claimTypeId") || null;
  const actions = ensureAllowedActions(
    formData
      .getAll("actions")
      .filter((value): value is string => typeof value === "string"),
  );

  if (effect !== "ALLOW" && effect !== "DENY") {
    throw new Error("Scope grant effect must be ALLOW or DENY.");
  }
  if (actions.length === 0) throw new Error("Choose at least one action.");

  await db.$transaction(async (tx) => {
    const [user, project] = await Promise.all([
      tx.user.findUniqueOrThrow({ where: { id: userId } }),
      projectId
        ? tx.project.findUniqueOrThrow({
            where: { id: projectId },
            select: { id: true, entityId: true },
          })
        : Promise.resolve(null),
    ]);
    if (project && entityId && project.entityId !== entityId) {
      throw new Error("The selected project does not belong to that entity.");
    }
    if (entityId) {
      await tx.entity.findUniqueOrThrow({ where: { id: entityId } });
    }
    if (claimTypeId) {
      await tx.claimType.findUniqueOrThrow({ where: { id: claimTypeId } });
    }
    const grant = await tx.userScopeGrant.create({
      data: { userId, effect, entityId, projectId, claimTypeId, actions },
    });
    await logAudit(tx, {
      userId: actor.id,
      action: "user.scope_grant_created",
      entityType: "UserScopeGrant",
      entityId: grant.id,
      after: {
        userId: user.id,
        effect,
        entityId,
        projectId,
        claimTypeId,
        actions,
      },
    });
  });
  refreshUsersPage();
}

export async function deleteScopeGrantAction(formData: FormData) {
  const actor = await requireConfigurator();
  const grantId = field(formData, "grantId");

  await db.$transaction(async (tx) => {
    const grant = await tx.userScopeGrant.findUniqueOrThrow({
      where: { id: grantId },
    });
    await tx.userScopeGrant.delete({ where: { id: grantId } });
    await logAudit(tx, {
      userId: actor.id,
      action: "user.scope_grant_deleted",
      entityType: "UserScopeGrant",
      entityId: grant.id,
      before: {
        userId: grant.userId,
        effect: grant.effect,
        entityId: grant.entityId,
        projectId: grant.projectId,
        claimTypeId: grant.claimTypeId,
        actions: grant.actions,
      },
    });
  });
  refreshUsersPage();
}
