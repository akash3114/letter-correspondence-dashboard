import type {
  Prisma,
  PrismaClient,
  RoleKey,
} from "../../generated/prisma/client";
import { hashPassword, validatePasswordPolicy } from "../../lib/auth/password";
import { AUTH_SETTING_DEFAULTS } from "../../lib/auth/policy";
import { ROLE_DEFAULTS } from "./roles";
import masterData from "./projects.json";
import {
  AGEING_BUCKETS,
  CLAIM_TYPES,
  DOCUMENT_TYPES,
  STATUSES,
} from "./masters";
import { TRANSITIONS } from "./transitions";

export type SeedOptions = {
  adminUsername: string;
  adminPassword?: string;
  adminDisplayName?: string;
  log?: (message: string) => void;
};

export type SeedResult = {
  rolesCreated: RoleKey[];
  adminCreated: boolean;
};

export function seed(db: PrismaClient, options: SeedOptions) {
  return db.$transaction((tx) => seedWith(tx, options), { timeout: 30_000 });
}

/** Idempotent: creates missing roles and the Super Admin; never modifies existing rows. */
export async function seedWith(
  tx: Prisma.TransactionClient,
  options: SeedOptions,
): Promise<SeedResult> {
  const log = options.log ?? (() => {});
  const username = options.adminUsername.trim();
  if (!username) throw new Error("Super Admin username must not be empty.");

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

  for (const [key, value] of Object.entries(AUTH_SETTING_DEFAULTS)) {
    await tx.setting.upsert({
      where: { key },
      create: { key, value },
      update: {},
    });
  }
  for (const [key, value] of Object.entries({
    allowedFileExtensions: ["pdf", "docx", "xlsx", "jpg", "jpeg", "png"],
    futureDatePolicy: "warn",
    maxFileSizeBytes: 50 * 1024 * 1024,
  })) {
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

  if (await tx.user.findUnique({ where: { username } })) {
    log(`User "${username}" already exists; left unchanged.`);
    return { rolesCreated, adminCreated: false };
  }

  const password = options.adminPassword ?? "";
  const policyError = password
    ? validatePasswordPolicy(password)
    : "SEED_ADMIN_PASSWORD is required to create the Super Admin.";
  if (policyError) throw new Error(policyError);

  const role = await tx.role.findUniqueOrThrow({
    where: { key: "SUPER_ADMIN" },
  });
  const admin = await tx.user.create({
    data: {
      username,
      displayName: options.adminDisplayName?.trim() || "Super Admin",
      passwordHash: await hashPassword(password),
      roleId: role.id,
      mustChangePassword: true,
    },
  });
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
