import "server-only";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { Action, RoleKey } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import {
  clearSessionCookie,
  readSessionId,
  setSessionCookie,
} from "@/lib/auth/session";
import {
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/auth/password";
import { getFailedLoginState } from "@/lib/auth/lockout";
import { getAuthPolicy } from "@/lib/auth/settings";

type LoginRow = {
  id: string;
  passwordHash: string;
  isActive: boolean;
  failedLoginCount: number;
  lockedUntil: Date | null;
};

export type CurrentUser = {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  mustChangePassword: boolean;
  role: {
    id: string;
    key: RoleKey;
    name: string;
    permissions: { action: Action }[];
  };
  /** Phase 3 context used by dynamic workflow targets and custom role scopes. */
  departmentId?: string | null;
  customRoleId?: string | null;
  systemPermissions?: { action: Action }[];
  personalScopeGrants?: {
    effect: "ALLOW" | "DENY";
    entityId: string | null;
    projectId: string | null;
    claimTypeId: string | null;
    actions: Action[];
  }[];
  scopeGrants: {
    effect: "ALLOW" | "DENY";
    entityId: string | null;
    projectId: string | null;
    claimTypeId: string | null;
    actions: Action[];
  }[];
};

export type LoginResult =
  { ok: true } | { ok: false; reason: "invalid_credentials" | "locked" };

type LoginTransactionResult =
  | { ok: true; sessionId: string }
  | { ok: false; reason: "invalid_credentials" | "locked" };

export async function login(
  usernameInput: string,
  password: string,
  metadata: { ip?: string | null; userAgent?: string | null } = {},
): Promise<LoginResult> {
  const username = usernameInput.trim();
  const now = new Date();
  const policy = await getAuthPolicy();
  const { db } = await import("@/lib/db");

  const result = await db.$transaction(
    async (tx): Promise<LoginTransactionResult> => {
      const [user] = username
        ? await tx.$queryRaw<LoginRow[]>`
          SELECT "id", "passwordHash", "isActive", "failedLoginCount", "lockedUntil"
          FROM "User"
          WHERE "username" = ${username}
          FOR UPDATE
        `
        : [];

      if (!user) {
        await logAudit(tx, {
          action: "auth.login.failed",
          entityType: "User",
          ip: metadata.ip,
          meta: { reason: "invalid_credentials" },
        });
        return { ok: false, reason: "invalid_credentials" };
      }

      if (!user.isActive) {
        await logAudit(tx, {
          userId: user.id,
          action: "auth.login.failed",
          entityType: "User",
          entityId: user.id,
          ip: metadata.ip,
          meta: { reason: "inactive_user" },
        });
        return { ok: false, reason: "invalid_credentials" };
      }

      if (user.lockedUntil && user.lockedUntil > now) {
        await logAudit(tx, {
          userId: user.id,
          action: "auth.login.locked",
          entityType: "User",
          entityId: user.id,
          ip: metadata.ip,
          meta: { lockedUntil: user.lockedUntil.toISOString() },
        });
        return { ok: false, reason: "locked" };
      }

      if (!(await verifyPassword(user.passwordHash, password))) {
        const { failedLoginCount, lockedUntil } = getFailedLoginState(
          user.failedLoginCount,
          now,
          policy,
        );

        await tx.user.update({
          where: { id: user.id },
          data: { failedLoginCount, lockedUntil },
        });
        await logAudit(tx, {
          userId: user.id,
          action: lockedUntil ? "auth.login.locked" : "auth.login.failed",
          entityType: "User",
          entityId: user.id,
          ip: metadata.ip,
          meta: {
            failedLoginCount,
            ...(lockedUntil ? { lockedUntil: lockedUntil.toISOString() } : {}),
          },
        });
        return {
          ok: false,
          reason: lockedUntil ? "locked" : "invalid_credentials",
        };
      }

      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null },
      });

      const sessionId = randomUUID();
      await tx.session.create({
        data: {
          id: sessionId,
          userId: user.id,
          lastSeenAt: now,
          expiresAt: new Date(
            now.getTime() + policy.sessionIdleTimeoutSeconds * 1000,
          ),
          ip: metadata.ip,
          userAgent: metadata.userAgent,
        },
      });
      await logAudit(tx, {
        userId: user.id,
        action: "auth.login.succeeded",
        entityType: "User",
        entityId: user.id,
        ip: metadata.ip,
      });
      return { ok: true, sessionId };
    },
  );

  if (!result.ok) return result;
  await setSessionCookie(result.sessionId);
  return { ok: true };
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  await connection();
  const sessionId = await readSessionId();
  if (!sessionId) return null;

  const now = new Date();
  const policy = await getAuthPolicy();
  const { db } = await import("@/lib/db");
  const timeoutMs = policy.sessionIdleTimeoutSeconds * 1000;
  const session = await db.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      expiresAt: true,
      lastSeenAt: true,
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          email: true,
          isActive: true,
          mustChangePassword: true,
          departmentId: true,
          customRoleId: true,
          department: { select: { isActive: true } },
          role: {
            select: {
              id: true,
              key: true,
              name: true,
              permissions: { select: { action: true } },
            },
          },
          // Custom roles keep the stable system role identity. Their
          // permissions and scopes are additive, never able to grant
          // `configure`, which remains a Super Admin capability.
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
  });

  if (!session || !session.user.isActive) return null;
  const idleCutoff = new Date(now.getTime() - timeoutMs);
  const refreshed = await db.session.updateMany({
    where: {
      id: session.id,
      expiresAt: { gt: now },
      lastSeenAt: { gt: idleCutoff },
    },
    data: {
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + timeoutMs),
    },
  });
  if (refreshed.count !== 1) {
    await db.session.deleteMany({
      where: {
        id: session.id,
        OR: [{ expiresAt: { lte: now } }, { lastSeenAt: { lte: idleCutoff } }],
      },
    });
    return null;
  }

  const customRole = session.user.customRole?.isActive
    ? session.user.customRole
    : null;
  const customPermissions = (customRole?.permissions ?? []).filter(
    (permission) => permission.action !== "configure",
  );
  const permissions = [...session.user.role.permissions];
  for (const permission of customPermissions) {
    if (
      !permissions.some((existing) => existing.action === permission.action)
    ) {
      permissions.push(permission);
    }
  }
  const customGrants = (customRole?.scopeGrants ?? []).map((grant) => ({
    effect: grant.effect,
    entityId: grant.entityId,
    projectId: grant.projectId,
    claimTypeId: grant.claimTypeId,
    actions: grant.actions.filter((action) => action !== "configure"),
  }));

  return {
    id: session.user.id,
    username: session.user.username,
    displayName: session.user.displayName,
    email: session.user.email,
    mustChangePassword: session.user.mustChangePassword,
    role: { ...session.user.role, permissions },
    systemPermissions: session.user.role.permissions,
    departmentId: session.user.department?.isActive
      ? session.user.departmentId
      : null,
    customRoleId: customRole?.id ?? null,
    scopeGrants: [...session.user.scopeGrants, ...customGrants],
    personalScopeGrants: session.user.scopeGrants,
  };
}

export async function requireUser(
  options: { allowPasswordChange?: boolean } = {},
): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword && !options.allowPasswordChange) {
    redirect("/change-password");
  }
  return user;
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: true } | { ok: false; reason: "invalid" | "policy" }> {
  const sessionId = await readSessionId();
  const user = await getCurrentUser();
  if (!user || !sessionId) return { ok: false, reason: "invalid" };

  const policyError = validatePasswordPolicy(newPassword);
  if (policyError) return { ok: false, reason: "policy" };

  const newPasswordHash = await hashPassword(newPassword);
  const now = new Date();
  const policy = await getAuthPolicy();
  const { db } = await import("@/lib/db");
  const changed = await db.$transaction(async (tx) => {
    const [record] = await tx.$queryRaw<
      { id: string; passwordHash: string; isActive: boolean }[]
    >`
      SELECT "id", "passwordHash", "isActive"
      FROM "User"
      WHERE "id" = ${user.id}
      FOR UPDATE
    `;
    const activeSession = await tx.session.findFirst({
      where: {
        id: sessionId,
        userId: user.id,
        expiresAt: { gt: now },
        lastSeenAt: {
          gt: new Date(now.getTime() - policy.sessionIdleTimeoutSeconds * 1000),
        },
      },
      select: { id: true },
    });
    if (
      !record?.isActive ||
      !activeSession ||
      !(await verifyPassword(record.passwordHash, currentPassword))
    ) {
      return false;
    }

    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newPasswordHash,
        passwordChangedAt: now,
        mustChangePassword: false,
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    await tx.session.deleteMany({
      where: { userId: user.id, id: { not: sessionId } },
    });
    await logAudit(tx, {
      userId: user.id,
      action: "auth.password.changed",
      entityType: "User",
      entityId: user.id,
    });
    return true;
  });

  return changed ? { ok: true } : { ok: false, reason: "invalid" };
}

export async function logout() {
  const sessionId = await readSessionId();
  await clearSessionCookie();
  if (!sessionId) return;

  const { db } = await import("@/lib/db");
  await db.$transaction(async (tx) => {
    const session = await tx.session.findUnique({
      where: { id: sessionId },
      select: { id: true, userId: true },
    });
    if (!session) return;

    await tx.session.delete({ where: { id: session.id } });
    await logAudit(tx, {
      userId: session.userId,
      action: "auth.logout",
      entityType: "User",
      entityId: session.userId,
    });
  });
}

export { validatePasswordPolicy };
