import type {
  Prisma,
  PrismaClient,
  RoleKey,
} from "../../generated/prisma/client";
import { hashPassword, validatePasswordPolicy } from "../../lib/auth/password";
import { ROLE_DEFAULTS } from "./roles";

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
