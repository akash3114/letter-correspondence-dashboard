"use server";

import { refresh } from "next/cache";
import type { Action, Prisma } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import {
  createCredentialAccount,
  updateCredentialPassword,
} from "@/lib/auth/credential-account";
import { hashPassword, validatePasswordPolicy } from "@/lib/auth/password";
import {
  convertEntraToLocal,
  convertLocalToEntra,
  provisionEntraUser,
  relinkEntraAccount,
  SsoLinkError,
  validateApprovalJustification,
} from "@/lib/auth/sso-link";
import { ACTIONS, canManageUsers } from "@/lib/authz";

export type FormState = { error?: string; ok?: boolean };

class UserFacingError extends Error {}

function field(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function rawField(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string) {
  return UUID_PATTERN.test(value);
}

function projectIdsField(formData: FormData) {
  const values = formData
    .getAll("projectIds")
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (values.some((value) => !isUuid(value))) {
    throw new UserFacingError("Select an existing project.");
  }
  return [...new Set(values)];
}

type CreateAccessInput = {
  roleId: string;
  customRoleId: string | null;
  departmentId: string | null;
  projectIds: string[];
};

/**
 * Validates every role-context and project reference before the account write.
 * Inactive optional records are not assignable during creation, and inactive
 * projects are never valid access targets.
 */
async function validateCreateAccess(
  tx: Prisma.TransactionClient,
  input: CreateAccessInput,
) {
  if (!isUuid(input.roleId)) throw new UserFacingError("Select a system role.");
  if (input.customRoleId) {
    if (!isUuid(input.customRoleId)) {
      throw new UserFacingError("Select an existing custom role.");
    }
    const customRole = await tx.customRole.findUnique({
      where: { id: input.customRoleId },
      select: { id: true, isActive: true },
    });
    if (!customRole) {
      throw new UserFacingError("Select an existing custom role.");
    }
    if (!customRole.isActive) {
      throw new UserFacingError("Select an active custom role.");
    }
  }
  if (input.departmentId) {
    if (!isUuid(input.departmentId)) {
      throw new UserFacingError("Select an existing department.");
    }
    const department = await tx.department.findUnique({
      where: { id: input.departmentId },
      select: { id: true, isActive: true },
    });
    if (!department) {
      throw new UserFacingError("Select an existing department.");
    }
    if (!department.isActive) {
      throw new UserFacingError("Select an active department.");
    }
  }
  if (input.projectIds.length > 0) {
    const projects = await tx.project.findMany({
      where: { id: { in: input.projectIds } },
      select: { id: true, isActive: true },
    });
    if (projects.length !== input.projectIds.length) {
      throw new UserFacingError("Select an existing project.");
    }
    if (projects.some((project) => !project.isActive)) {
      throw new UserFacingError("Select an active project.");
    }
  }
}

/**
 * Project assignments are personal ALLOW grants with no extra actions, so they
 * scope the role's existing permissions without widening them.
 */
async function createProjectGrants(
  tx: Prisma.TransactionClient,
  actorId: string,
  userId: string,
  projectIds: readonly string[],
) {
  for (const projectId of projectIds) {
    const grant = await tx.userScopeGrant.create({
      data: { userId, effect: "ALLOW", projectId, actions: [] },
    });
    await logAudit(tx, {
      userId: actorId,
      action: "user.scope_grant_created",
      entityType: "UserScopeGrant",
      entityId: grant.id,
      after: {
        userId,
        effect: "ALLOW",
        projectId,
        actions: [],
      },
    });
  }
}

function selectedActions(formData: FormData): Action[] {
  const values = formData
    .getAll("actions")
    .filter((value): value is string => typeof value === "string");
  const invalid = values.find(
    (value) => !ACTIONS.some((action) => action === value),
  );
  if (invalid) throw new UserFacingError(`Unknown permission: ${invalid}.`);
  return [...new Set(values)] as Action[];
}

function hasPrismaCode(error: unknown, code: string) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

function duplicateTargets(error: unknown) {
  if (!hasPrismaCode(error, "P2002")) return [];
  const found: string[] = [];
  const visit = (value: unknown) => {
    if (typeof value === "string") {
      found.push(value);
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (typeof value === "object" && value !== null) {
      Object.values(value).forEach(visit);
    }
  };
  visit((error as { meta?: unknown }).meta);
  return found;
}

async function requireConfigurator() {
  const actor = await requireUser();
  if (!canManageUsers(actor)) {
    throw new Error("You are not allowed to manage user access.");
  }
  return actor;
}

async function submit(
  work: () => Promise<void>,
  duplicateMessage = "That record already exists.",
): Promise<FormState> {
  try {
    await work();
  } catch (error) {
    if (error instanceof UserFacingError) return { error: error.message };
    if (error instanceof SsoLinkError) return { error: error.message };
    if (hasPrismaCode(error, "P2002")) {
      if (
        duplicateTargets(error).some((target) => target.includes("authEmail"))
      ) {
        return { error: "That email is already in use." };
      }
      return { error: duplicateMessage };
    }
    if (hasPrismaCode(error, "P2025")) {
      return { error: "That record no longer exists. Refresh and try again." };
    }
    throw error;
  }
  refresh();
  return { ok: true };
}

export async function createUserAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const username = field(formData, "username").toLowerCase();
  const displayName = field(formData, "displayName");
  const email = field(formData, "email") || null;
  const roleId = field(formData, "roleId");
  const customRoleId = field(formData, "customRoleId") || null;
  const departmentId = field(formData, "departmentId") || null;
  const password = rawField(formData, "password");
  const exceptionJustification = field(formData, "exceptionJustification");

  return submit(async () => {
    if (!/^[a-z0-9._-]{3,64}$/.test(username)) {
      throw new UserFacingError(
        "Username must be 3–64 characters: letters, numbers, . _ -",
      );
    }
    if (!displayName) throw new UserFacingError("Display name is required.");
    const validatedJustification = validateApprovalJustification(
      exceptionJustification,
    );
    const policyError = validatePasswordPolicy(password);
    if (policyError) throw new UserFacingError(policyError);
    const projectIds = projectIdsField(formData);

    const passwordHash = await hashPassword(password);
    await db.$transaction(async (tx) => {
      await validateCreateAccess(tx, {
        roleId,
        customRoleId,
        departmentId,
        projectIds,
      });
      const role = await tx.role.findUniqueOrThrow({ where: { id: roleId } });
      const user = await tx.user.create({
        data: {
          username,
          displayName,
          email,
          authEmail: email,
          authSource: "LOCAL",
          roleId: role.id,
          customRoleId,
          departmentId,
          passwordHash,
          mustChangePassword: true,
        },
      });
      await createCredentialAccount(tx, user.id, passwordHash);
      await logAudit(tx, {
        userId: actor.id,
        action: "user.created",
        entityType: "User",
        entityId: user.id,
        after: {
          username,
          displayName,
          role: role.key,
          authSource: "LOCAL",
          isActive: true,
          mustChangePassword: true,
          exceptionJustification: validatedJustification,
        },
      });
      await createProjectGrants(tx, actor.id, user.id, projectIds);
    });
  }, "That username is already taken.");
}

export async function addEntraUserAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const username = field(formData, "username").toLowerCase();
  const displayName = field(formData, "displayName");
  const email = field(formData, "email") || null;
  const roleId = field(formData, "roleId");
  const customRoleId = field(formData, "customRoleId") || null;
  const departmentId = field(formData, "departmentId") || null;
  const oid = field(formData, "oid");

  return submit(async () => {
    if (!/^[a-z0-9._-]{3,64}$/.test(username)) {
      throw new UserFacingError(
        "Username must be 3–64 characters: letters, numbers, . _ -",
      );
    }
    if (!displayName) throw new UserFacingError("Display name is required.");
    if (!isUuid(roleId)) throw new UserFacingError("Select a system role.");
    const projectIds = projectIdsField(formData);
    await db.$transaction(async (tx) => {
      await validateCreateAccess(tx, {
        roleId,
        customRoleId,
        departmentId,
        projectIds,
      });
      const user = await provisionEntraUser(tx, {
        actorId: actor.id,
        username,
        displayName,
        email,
        roleId,
        oid,
        customRoleId,
        departmentId,
      });
      await createProjectGrants(tx, actor.id, user.id, projectIds);
    });
  }, "That username or Microsoft Entra identity is already in use.");
}

export async function relinkEntraUserAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const userId = field(formData, "userId");
  const oid = field(formData, "oid");
  const justification = field(formData, "justification");

  return submit(async () => {
    if (!isUuid(userId)) throw new UserFacingError("Select a user.");
    if (!justification) {
      throw new UserFacingError(
        "Record why the Entra identity is being changed.",
      );
    }
    await db.$transaction((tx) =>
      relinkEntraAccount(tx, {
        actorId: actor.id,
        userId,
        oid,
        justification,
      }),
    );
  }, "That Microsoft Entra identity is already in use.");
}

export async function convertUserToEntraAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const userId = field(formData, "userId");
  const oid = field(formData, "oid");
  const justification = field(formData, "justification");

  return submit(async () => {
    if (!isUuid(userId)) throw new UserFacingError("Select a user.");
    if (!justification) {
      throw new UserFacingError("Record the conversion justification.");
    }
    await db.$transaction((tx) =>
      convertLocalToEntra(tx, {
        actorId: actor.id,
        userId,
        oid,
        justification,
      }),
    );
  }, "That Microsoft Entra identity is already in use.");
}

export async function convertUserToLocalAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const userId = field(formData, "userId");
  const password = rawField(formData, "password");
  const confirmPassword = rawField(formData, "confirmPassword");
  const justification = field(formData, "justification");

  return submit(async () => {
    if (!isUuid(userId)) throw new UserFacingError("Select a user.");
    if (!justification) {
      throw new UserFacingError("Record the local exception justification.");
    }
    if (password !== confirmPassword) {
      throw new UserFacingError("The passwords do not match.");
    }
    await db.$transaction((tx) =>
      convertEntraToLocal(tx, {
        actorId: actor.id,
        userId,
        password,
        justification,
      }),
    );
  });
}

export async function updateUserAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const userId = field(formData, "userId");
  const roleId = field(formData, "roleId");
  const customRoleId = field(formData, "customRoleId") || null;
  const departmentId = field(formData, "departmentId") || null;
  const isActive = formData.get("isActive") === "on";

  return submit(() =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "User"."id"
        FROM "User"
        INNER JOIN "Role" ON "Role"."id" = "User"."roleId"
        WHERE "Role"."key" = 'SUPER_ADMIN' AND "User"."isActive" = TRUE
        FOR UPDATE OF "User"
      `;
      if (!isUuid(userId)) throw new UserFacingError("Select a user.");
      if (!isUuid(roleId)) throw new UserFacingError("Select a system role.");
      if (customRoleId && !isUuid(customRoleId)) {
        throw new UserFacingError("Select an existing custom role.");
      }
      if (departmentId && !isUuid(departmentId)) {
        throw new UserFacingError("Select an existing department.");
      }

      const [target, nextRole] = await Promise.all([
        tx.user.findUniqueOrThrow({
          where: { id: userId },
          include: { role: true },
        }),
        tx.role.findUniqueOrThrow({ where: { id: roleId } }),
      ]);
      if (customRoleId) {
        const customRole = await tx.customRole.findUnique({
          where: { id: customRoleId },
          select: { id: true },
        });
        if (!customRole) {
          throw new UserFacingError("Select an existing custom role.");
        }
      }
      if (departmentId) {
        const department = await tx.department.findUnique({
          where: { id: departmentId },
          select: { id: true },
        });
        if (!department) {
          throw new UserFacingError("Select an existing department.");
        }
      }

      const removesActiveLocalAdmin =
        target.isActive &&
        target.authSource === "LOCAL" &&
        target.role.key === "SUPER_ADMIN" &&
        (!isActive || nextRole.key !== "SUPER_ADMIN");
      if (removesActiveLocalAdmin) {
        const otherActiveLocalAdmins = await tx.user.count({
          where: {
            isActive: true,
            authSource: "LOCAL",
            role: { key: "SUPER_ADMIN" },
            id: { not: target.id },
          },
        });
        if (otherActiveLocalAdmins === 0) {
          throw new UserFacingError(
            "At least one active local Super Admin must remain.",
          );
        }
      }

      await tx.user.update({
        where: { id: target.id },
        data: { roleId: nextRole.id, isActive, customRoleId, departmentId },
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
      await logAudit(tx, {
        userId: actor.id,
        action: "user.context_updated",
        entityType: "User",
        entityId: target.id,
        before: {
          id: target.id,
          customRoleId: target.customRoleId,
          departmentId: target.departmentId,
        },
        after: {
          id: target.id,
          customRoleId,
          departmentId,
        },
      });
    }),
  );
}

export async function resetUserPasswordAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const userId = field(formData, "userId");
  const password = rawField(formData, "password");

  return submit(async () => {
    const policyError = validatePasswordPolicy(password);
    if (policyError) throw new UserFacingError(policyError);
    const target = await db.user.findUnique({
      where: { id: userId },
      select: { authSource: true },
    });
    if (!target) throw new UserFacingError("Select a user.");
    if (target.authSource === "ENTRA") {
      throw new UserFacingError(
        "Microsoft Entra users sign in with Microsoft and have no local password to reset.",
      );
    }
    const passwordHash = await hashPassword(password);

    await db.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (user.authSource === "ENTRA") {
        throw new UserFacingError(
          "Microsoft Entra users sign in with Microsoft and have no local password to reset.",
        );
      }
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
      await updateCredentialPassword(tx, user.id, passwordHash);
      await tx.session.deleteMany({ where: { userId } });
      await logAudit(tx, {
        userId: actor.id,
        action: "user.password_reset",
        entityType: "User",
        entityId: user.id,
        after: { mustChangePassword: true, activeSessionsRevoked: true },
      });
    });
  });
}

export async function updateRolePermissionsAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const roleId = field(formData, "roleId");

  return submit(async () => {
    const actions = selectedActions(formData);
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
  });
}

export async function createScopeGrantAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const userId = field(formData, "userId");
  const effect = field(formData, "effect");
  const entityId = field(formData, "entityId") || null;
  const projectId = field(formData, "projectId") || null;
  const claimTypeId = field(formData, "claimTypeId") || null;

  return submit(async () => {
    const actions = selectedActions(formData);
    if (effect !== "ALLOW" && effect !== "DENY") {
      throw new UserFacingError("Choose Allow or Deny.");
    }
    if (actions.length === 0) {
      throw new UserFacingError("Choose at least one action.");
    }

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
        throw new UserFacingError(
          "The selected project does not belong to that entity.",
        );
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
  });
}

export async function deleteScopeGrantAction(
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireConfigurator();
  const { db } = await import("@/lib/db");
  const grantId = field(formData, "grantId");

  return submit(() =>
    db.$transaction(async (tx) => {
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
    }),
  );
}
