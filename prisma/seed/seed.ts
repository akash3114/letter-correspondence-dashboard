import type {
  Prisma,
  PrismaClient,
  RoleKey,
} from "../../generated/prisma/client";
import { createCredentialAccount } from "../../lib/auth/credential-account";
import {
  createEntraIdentityUser,
  findEntraAccountByOid,
} from "../../lib/auth/entra-user";
import { hashPassword, validatePasswordPolicy } from "../../lib/auth/password";
import { AUTH_SETTING_DEFAULTS } from "../../lib/auth/policy";
import { DEFAULT_ALLOWED_FILE_EXTENSIONS } from "../../lib/validation/files";
import {
  resolveSeedAdminIdentity,
  type SeedAdminAuthSource,
} from "./admin-config";
import { removeHoAuditAccess } from "./ho-audit";
import { ROLE_DEFAULTS } from "./roles";
import masterData from "./projects.json";
import {
  AGEING_BUCKETS,
  CLAIM_TYPES,
  DOCUMENT_TYPES,
  PARTIES,
  STATUSES,
} from "./masters";
import { TRANSITIONS } from "./transitions";

/**
 * Non-authentication settings seeded for every environment. The Phase 4
 * migration replaces only the exact pre-Phase-4 allowedFileExtensions value;
 * an administrator-edited value is never overwritten.
 */
export const NON_AUTH_SETTING_DEFAULTS = {
  allowedFileExtensions: [...DEFAULT_ALLOWED_FILE_EXTENSIONS],
  futureDatePolicy: "warn",
  maxFileSizeBytes: 50 * 1024 * 1024,
} as const;

/** Idempotently creates the standard party list; never overwrites an edit. */
export async function seedParties(tx: Prisma.TransactionClient) {
  for (const party of PARTIES) {
    const existing = await tx.party.findFirst({ where: { name: party.name } });
    if (!existing) {
      await tx.party.create({ data: party });
    }
  }
}

/**
 * Reset-only baseline: makes the three system roles' permissions exactly the
 * defaults. A normal seed never calls this, so UI permission edits survive.
 */
export async function resetStandardRolePermissions(
  tx: Prisma.TransactionClient,
) {
  for (const [key, defaults] of Object.entries(ROLE_DEFAULTS) as [
    RoleKey,
    (typeof ROLE_DEFAULTS)[RoleKey],
  ][]) {
    const role = await tx.role.findUniqueOrThrow({ where: { key } });
    await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
    await tx.rolePermission.createMany({
      data: defaults.actions.map((action) => ({ roleId: role.id, action })),
    });
  }
}

/** Reset-only: restores the standard status categories, order and initial flag. */
export async function resetStandardStatuses(tx: Prisma.TransactionClient) {
  for (const [sortOrder, status] of STATUSES.entries()) {
    const existing = await tx.status.findUnique({
      where: { name: status.name },
    });
    if (!existing) {
      throw new Error(`The standard status ${status.name} is missing.`);
    }
    await tx.status.update({
      where: { id: existing.id },
      data: {
        category: status.category,
        isInitial: status.isInitial,
        sortOrder,
        isActive: true,
      },
    });
  }
}

/** Reset-only: restores the standard ageing bucket labels and ranges. */
export async function resetStandardAgeingBuckets(tx: Prisma.TransactionClient) {
  for (const [sortOrder, bucket] of AGEING_BUCKETS.entries()) {
    await tx.ageingBucket.upsert({
      where: { id: bucket.id },
      create: { ...bucket, sortOrder },
      update: {
        label: bucket.label,
        minDays: bucket.minDays,
        maxDays: bucket.maxDays,
        sortOrder,
      },
    });
  }
}

/**
 * Reset-only: keeps the standard transition row IDs but restores the full
 * standard definition (target, flags, approval mode and allowed roles), and
 * removes transitions outside the standard matrix.
 */
export async function resetStandardTransitions(tx: Prisma.TransactionClient) {
  const statuses = await tx.status.findMany({
    select: { id: true, name: true },
  });
  const statusIdByName = new Map(
    statuses.map((status) => [status.name, status.id]),
  );
  const roles = await tx.role.findMany({ select: { id: true, key: true } });
  const roleIdByKey = new Map(roles.map((role) => [role.key, role.id]));

  const standardKeys = new Set<string>();
  for (const transition of TRANSITIONS) {
    const fromStatusId = statusIdByName.get(transition.from);
    if (!fromStatusId) {
      throw new Error(
        `The transition ${transition.label} references a missing status.`,
      );
    }
    standardKeys.add(`${fromStatusId}:${transition.actionKey}`);
  }

  const existing = await tx.statusTransition.findMany({
    select: { id: true, fromStatusId: true, actionKey: true },
  });
  const extras = existing.filter(
    (row) => !standardKeys.has(`${row.fromStatusId}:${row.actionKey}`),
  );
  if (extras.length > 0) {
    await tx.statusTransition.deleteMany({
      where: { id: { in: extras.map((row) => row.id) } },
    });
  }

  for (const transition of TRANSITIONS) {
    const fromStatusId = statusIdByName.get(transition.from);
    const toStatusId = statusIdByName.get(transition.to);
    if (!fromStatusId || !toStatusId) {
      throw new Error(
        `The transition ${transition.label} references a missing status.`,
      );
    }
    const allowedRoleIds = transition.roles.map((key) => roleIdByKey.get(key));
    if (allowedRoleIds.some((id) => !id)) {
      throw new Error(
        `The transition ${transition.label} references a missing role.`,
      );
    }
    await tx.statusTransition.update({
      where: {
        fromStatusId_actionKey: {
          fromStatusId,
          actionKey: transition.actionKey,
        },
      },
      data: {
        toStatusId,
        label: transition.label,
        requiresRemarks: transition.requiresRemarks ?? false,
        requiresClosureDocument: transition.requiresClosureDocument ?? false,
        requiresSupportingDocument:
          transition.requiresSupportingDocument ?? false,
        approvalMode: "ONE",
        isActive: true,
        allowedRoles: {
          set: allowedRoleIds.map((id) => ({ id: id! })),
        },
      },
    });
  }
}

/**
 * Reset-only baseline: restores the standard authentication and file settings.
 * A normal seed leaves existing values untouched.
 */
export async function resetStandardSettings(tx: Prisma.TransactionClient) {
  for (const [key, value] of Object.entries(AUTH_SETTING_DEFAULTS)) {
    await tx.setting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
  for (const [key, value] of Object.entries(NON_AUTH_SETTING_DEFAULTS)) {
    await tx.setting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
}

export type SeedOptions = {
  adminUsername: string;
  adminPassword?: string;
  adminDisplayName?: string;
  /** Default LOCAL preserves the existing password bootstrap. */
  adminAuthSource?: SeedAdminAuthSource;
  /** ENTRA only: exact Microsoft Entra object ID. */
  adminOid?: string;
  /** ENTRA only: exact Microsoft Entra tenant GUID. */
  adminTenantId?: string;
  log?: (message: string) => void;
};

export type SeedResult = {
  rolesCreated: RoleKey[];
  adminCreated: boolean;
};

export function seed(db: PrismaClient, options: SeedOptions) {
  return db.$transaction((tx) => seedWith(tx, options), { timeout: 30_000 });
}

/**
 * Idempotent: creates missing roles and the Super Admin and never rewrites
 * existing role edits, apart from the narrow security correction that removes
 * legacy HO audit access (`removeHoAuditAccess`).
 */
export async function seedWith(
  tx: Prisma.TransactionClient,
  options: SeedOptions,
): Promise<SeedResult> {
  const log = options.log ?? (() => {});
  const identity = resolveSeedAdminIdentity({
    authSource: options.adminAuthSource,
    username: options.adminUsername,
    password: options.adminPassword,
    oid: options.adminOid,
    tenantId: options.adminTenantId,
  });
  const username = identity.username;

  // Fail before any write if the configured Entra oid already belongs to a
  // different username. This is a data/config mismatch, not a conversion.
  let linkedEntraAccount: Awaited<ReturnType<typeof findEntraAccountByOid>> =
    null;
  if (identity.authSource === "ENTRA") {
    linkedEntraAccount = await findEntraAccountByOid(tx, identity.oid);
    if (linkedEntraAccount) {
      const linkedUser = await tx.user.findUnique({
        where: { id: linkedEntraAccount.userId },
        select: { username: true },
      });
      if (!linkedUser || linkedUser.username.toLowerCase() !== username) {
        throw new Error(
          `The configured SEED_ADMIN_OID is already linked to another user ("${linkedUser?.username ?? "unknown"}"); refusing to seed.`,
        );
      }
    }
  }

  const rolesCreated: RoleKey[] = [];
  for (const [key, defaults] of Object.entries(ROLE_DEFAULTS) as [
    RoleKey,
    (typeof ROLE_DEFAULTS)[RoleKey],
  ][]) {
    const existing = await tx.role.findUnique({ where: { key } });
    if (existing) continue;
    await tx.role.create({
      data: {
        key,
        name: defaults.name,
        permissions: {
          create: defaults.actions.map((action) => ({ action })),
        },
      },
    });
    rolesCreated.push(key);
    log(`Created role ${key}.`);
  }

  // Correct databases whose HO role was seeded with audit access before the
  // permission was removed. This only deletes `view_audit`; every other role
  // permission and scope grant is left alone.
  await removeHoAuditAccess(tx);

  for (const [key, value] of Object.entries(AUTH_SETTING_DEFAULTS)) {
    await tx.setting.upsert({
      where: { key },
      create: { key, value },
      update: {},
    });
  }
  for (const [key, value] of Object.entries(NON_AUTH_SETTING_DEFAULTS)) {
    await tx.setting.upsert({
      where: { key },
      create: { key, value },
      update: {},
    });
  }

  for (const claimType of CLAIM_TYPES) {
    await tx.claimType.upsert({
      where: { code: claimType.code },
      create: claimType,
      update: {},
    });
  }
  for (const name of DOCUMENT_TYPES) {
    await tx.documentType.upsert({
      where: { name },
      create: { name, isClosureDocument: name === "Closure Document" },
      update: {},
    });
  }
  for (const [sortOrder, status] of STATUSES.entries()) {
    await tx.status.upsert({
      where: { name: status.name },
      create: { ...status, sortOrder },
      update: {},
    });
  }
  for (const transition of TRANSITIONS) {
    const [from, to, roles] = await Promise.all([
      tx.status.findUniqueOrThrow({ where: { name: transition.from } }),
      tx.status.findUniqueOrThrow({ where: { name: transition.to } }),
      tx.role.findMany({ where: { key: { in: transition.roles } } }),
    ]);
    if (roles.length !== transition.roles.length) {
      throw new Error(`Missing role for transition ${transition.label}.`);
    }
    await tx.statusTransition.upsert({
      where: {
        fromStatusId_actionKey: {
          fromStatusId: from.id,
          actionKey: transition.actionKey,
        },
      },
      create: {
        fromStatusId: from.id,
        toStatusId: to.id,
        actionKey: transition.actionKey,
        label: transition.label,
        requiresRemarks: transition.requiresRemarks ?? false,
        requiresClosureDocument: transition.requiresClosureDocument ?? false,
        requiresSupportingDocument:
          transition.requiresSupportingDocument ?? false,
        allowedRoles: { connect: roles.map((role) => ({ id: role.id })) },
      },
      update: {},
    });
  }
  for (const [sortOrder, bucket] of AGEING_BUCKETS.entries()) {
    const existing = await tx.ageingBucket.findFirst({
      where: { OR: [{ id: bucket.id }, { label: bucket.label }] },
    });
    if (!existing)
      await tx.ageingBucket.create({ data: { ...bucket, sortOrder } });
  }

  for (const entity of masterData.entities) {
    await tx.entity.upsert({
      where: { code: entity.code },
      create: entity,
      update: {},
    });
  }
  for (const project of masterData.projects) {
    const entity = await tx.entity.findUniqueOrThrow({
      where: { code: project.entityCode },
    });
    const existing = await tx.project.findUnique({
      where: { code: project.code },
      select: { entityId: true },
    });
    if (existing && existing.entityId !== entity.id) {
      throw new Error(`Project ${project.code} belongs to a different entity.`);
    }
    if (!existing) {
      await tx.project.create({
        data: {
          code: project.code,
          name: project.name,
          state: project.state,
          tollPlaza: project.tollPlaza,
          entityId: entity.id,
        },
      });
    }
  }

  await seedParties(tx);

  const existing = await tx.user.findFirst({
    where:
      identity.authSource === "ENTRA"
        ? { username: { equals: username, mode: "insensitive" } }
        : { username },
    select: { id: true, authSource: true },
  });
  if (existing) {
    if (identity.authSource === "ENTRA") {
      if (
        linkedEntraAccount?.userId === existing.id &&
        existing.authSource === "ENTRA"
      ) {
        if (
          linkedEntraAccount.entraTenantId?.toLowerCase() !== identity.tenantId
        ) {
          throw new Error(
            `The configured Entra identity for "${username}" is linked to a different tenant; refusing to seed.`,
          );
        }
        log(
          `User "${username}" already exists as ENTRA with the configured oid; left unchanged.`,
        );
      } else if (existing.authSource === "LOCAL") {
        log(
          `User "${username}" already exists as LOCAL; left unchanged (no automatic conversion to ENTRA).`,
        );
      } else {
        log(
          `User "${username}" already exists as ENTRA; left unchanged (no automatic relink to the configured oid).`,
        );
      }
    } else {
      log(`User "${username}" already exists; left unchanged.`);
    }
    return { rolesCreated, adminCreated: false };
  }

  const role = await tx.role.findUniqueOrThrow({
    where: { key: "SUPER_ADMIN" },
  });

  if (identity.authSource === "ENTRA") {
    const created = await createEntraIdentityUser(tx, {
      username,
      displayName: options.adminDisplayName?.trim() || "Super Admin",
      email: null,
      roleId: role.id,
      oid: identity.oid,
      tenantId: identity.tenantId,
    });
    await tx.auditEvent.create({
      data: {
        action: "user.seeded",
        entityType: "User",
        entityId: created.user.id,
        after: {
          username,
          role: "SUPER_ADMIN",
          authSource: "ENTRA",
          oid: created.oid,
          mustChangePassword: false,
        },
      },
    });
    log(
      `Created Entra Super Admin "${username}" linked to the configured oid.`,
    );
    return { rolesCreated, adminCreated: true };
  }

  const password = identity.password ?? "";
  const policyError = password
    ? validatePasswordPolicy(password)
    : "SEED_ADMIN_PASSWORD is required to create the Super Admin.";
  if (policyError) throw new Error(policyError);

  const passwordHash = await hashPassword(password);
  const admin = await tx.user.create({
    data: {
      username,
      displayName: options.adminDisplayName?.trim() || "Super Admin",
      passwordHash,
      roleId: role.id,
      mustChangePassword: true,
    },
  });
  await createCredentialAccount(tx, admin.id, passwordHash);
  await tx.auditEvent.create({
    data: {
      action: "user.seeded",
      entityType: "User",
      entityId: admin.id,
      after: { username, role: "SUPER_ADMIN", mustChangePassword: true },
    },
  });
  log(`Created Super Admin "${username}" (password change required).`);
  return { rolesCreated, adminCreated: true };
}
