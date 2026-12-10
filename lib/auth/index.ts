import "server-only";

import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { Action, AuthSource, RoleKey } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { mergeEffectiveAccess } from "@/lib/authz";
import {
  getProviderSession,
  revokeProviderSession,
  signInWithUsername,
} from "@/lib/auth/provider";
import { clearSessionCookie } from "@/lib/auth/session";
import {
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/auth/password";
import { getFailedLoginState } from "@/lib/auth/lockout";
import { getAuthPolicy } from "@/lib/auth/settings";
import {
  entraIdentityBinding,
  SSO_SESSION_MAX_AGE_SECONDS,
} from "@/lib/auth/sso";

type LoginRow = {
  id: string;
  passwordHash: string;
  isActive: boolean;
  authSource: AuthSource;
  failedLoginCount: number;
  lockedUntil: Date | null;
};

export type CurrentUser = {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  authSource: AuthSource;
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
  | { ok: true; user: CurrentUser }
  | { ok: false; reason: "invalid_credentials" | "locked" };

type LoginTransactionResult =
  | { ok: true; userId: string }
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

  // The application owns lockout and password verification. The provider is
  // only asked to issue a session once this transaction has committed.
  const result = await db.$transaction(
    async (tx): Promise<LoginTransactionResult> => {
      const [user] = username
        ? await tx.$queryRaw<LoginRow[]>`
          SELECT "id", "passwordHash", "isActive", "authSource", "failedLoginCount", "lockedUntil"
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

      if (user.authSource === "ENTRA") {
        await logAudit(tx, {
          userId: user.id,
          action: "auth.login.failed",
          entityType: "User",
          entityId: user.id,
          ip: metadata.ip,
          meta: { reason: "sso_only" },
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

      return { ok: true, userId: user.id };
    },
  );

  if (!result.ok) return result;

  try {
    await signInWithUsername({ username, password });
  } catch {
    await db.$transaction(async (tx) => {
      await logAudit(tx, {
        userId: result.userId,
        action: "auth.login.failed",
        entityType: "User",
        entityId: result.userId,
        ip: metadata.ip,
        meta: { reason: "provider_rejected" },
      });
    });
    return { ok: false, reason: "invalid_credentials" };
  }

  await db.$transaction(async (tx) => {
    await logAudit(tx, {
      userId: result.userId,
      action: "auth.login.succeeded",
      entityType: "User",
      entityId: result.userId,
      ip: metadata.ip,
    });
  });

  const user = await loadCurrentUser(result.userId);
  if (!user) return { ok: false, reason: "invalid_credentials" };
  return { ok: true, user };
}

/**
 * Shared loader for the database-owned identity, role and grants. Provider
 * metadata never supplies authorization data; every field here is read from
 * the application tables.
 */
async function loadCurrentUser(userId: string): Promise<CurrentUser | null> {
  const { db } = await import("@/lib/db");
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      displayName: true,
      email: true,
      authSource: true,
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
      // Custom roles keep the stable system role identity. Their permissions
      // and scopes are additive, never able to grant `configure`, which
      // remains a Super Admin capability.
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
  });

  if (!user || !user.isActive) return null;

  const effectiveAccess = mergeEffectiveAccess({
    rolePermissions: user.role.permissions,
    personalScopeGrants: user.scopeGrants,
    customRole: user.customRole,
  });

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    authSource: user.authSource,
    mustChangePassword: user.mustChangePassword,
    role: { ...user.role, permissions: effectiveAccess.permissions },
    systemPermissions: user.role.permissions,
    departmentId: user.department?.isActive ? user.departmentId : null,
    customRoleId: effectiveAccess.customRoleId,
    scopeGrants: effectiveAccess.scopeGrants,
    personalScopeGrants: user.scopeGrants,
  };
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  await connection();
  const providerSession = await getProviderSession();
  if (!providerSession) return null;

  const now = new Date();
  const policy = await getAuthPolicy();
  const { db } = await import("@/lib/db");
  const timeoutMs = policy.sessionIdleTimeoutSeconds * 1000;
  const session = await db.session.findUnique({
    where: { id: providerSession.sessionId },
    select: {
      id: true,
      userId: true,
      authIdentity: true,
      createdAt: true,
      expiresAt: true,
      lastSeenAt: true,
      user: { select: { authSource: true } },
    },
  });

  if (!session || session.userId !== providerSession.userId) return null;

  if (session.user.authSource === "ENTRA") {
    const accounts = await db.account.findMany({
      where: {
        userId: session.userId,
        providerId: { in: ["microsoft", "credential"] },
      },
      select: { providerId: true, accountId: true, entraTenantId: true },
    });
    const microsoft = accounts.filter(
      (account) => account.providerId === "microsoft",
    );
    const credential = accounts.filter(
      (account) => account.providerId === "credential",
    );
    const expected =
      microsoft.length === 1 && credential.length === 0
        ? entraIdentityBinding(
            microsoft[0].accountId,
            microsoft[0].entraTenantId ?? "",
          )
        : null;
    if (
      !expected ||
      !microsoft[0].entraTenantId ||
      session.authIdentity !== expected
    ) {
      await db.session.deleteMany({
        where: { id: session.id, userId: providerSession.userId },
      });
      return null;
    }
  } else if (session.authIdentity !== null) {
    await db.session.deleteMany({
      where: { id: session.id, userId: providerSession.userId },
    });
    return null;
  }

  const absoluteCap =
    session.user.authSource === "ENTRA"
      ? new Date(
          session.createdAt.getTime() + SSO_SESSION_MAX_AGE_SECONDS * 1000,
        )
      : null;
  if (absoluteCap && now.getTime() >= absoluteCap.getTime()) {
    await db.session.deleteMany({
      where: { id: session.id, userId: providerSession.userId },
    });
    return null;
  }

  const idleCutoff = new Date(now.getTime() - timeoutMs);
  const nextExpiry = absoluteCap
    ? new Date(Math.min(now.getTime() + timeoutMs, absoluteCap.getTime()))
    : new Date(now.getTime() + timeoutMs);
  const refreshed = await db.session.updateMany({
    where: {
      id: session.id,
      userId: providerSession.userId,
      expiresAt: { gt: now },
      lastSeenAt: { gt: idleCutoff },
    },
    data: {
      lastSeenAt: now,
      expiresAt: nextExpiry,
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

  return loadCurrentUser(providerSession.userId);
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
  const providerSession = await getProviderSession();
  const user = await getCurrentUser();
  if (!user || !providerSession || providerSession.userId !== user.id) {
    return { ok: false, reason: "invalid" };
  }
  if (user.authSource === "ENTRA") {
    return { ok: false, reason: "invalid" };
  }

  const policyError = validatePasswordPolicy(newPassword);
  if (policyError) return { ok: false, reason: "policy" };

  const newPasswordHash = await hashPassword(newPassword);
  const now = new Date();
  const policy = await getAuthPolicy();
  const { db } = await import("@/lib/db");
  const changed = await db.$transaction(async (tx) => {
    const [record] = await tx.$queryRaw<
      {
        id: string;
        passwordHash: string;
        isActive: boolean;
        authSource: AuthSource;
      }[]
    >`
      SELECT "id", "passwordHash", "isActive", "authSource"
      FROM "User"
      WHERE "id" = ${user.id}
      FOR UPDATE
    `;
    const activeSession = await tx.session.findFirst({
      where: {
        id: providerSession.sessionId,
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
      record.authSource === "ENTRA" ||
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
    // Keep the provider credential in lockstep with the canonical app hash.
    await tx.account.upsert({
      where: {
        providerId_accountId: {
          providerId: "credential",
          accountId: user.id,
        },
      },
      create: {
        providerId: "credential",
        accountId: user.id,
        userId: user.id,
        password: newPasswordHash,
      },
      update: { password: newPasswordHash },
    });
    await tx.session.deleteMany({
      where: { userId: user.id, id: { not: providerSession.sessionId } },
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
  const providerSession = await getProviderSession();
  if (!providerSession) {
    await clearSessionCookie();
    return;
  }

  await revokeProviderSession(providerSession);
  await clearSessionCookie();

  const { db } = await import("@/lib/db");
  await db.$transaction(async (tx) => {
    await logAudit(tx, {
      userId: providerSession.userId,
      action: "auth.logout",
      entityType: "User",
      entityId: providerSession.userId,
    });
  });
}

export { validatePasswordPolicy };
