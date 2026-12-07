import type { Action, Prisma } from "../../generated/prisma/client";
import { hashPassword, validatePasswordPolicy } from "../../lib/auth/password";
import {
  HO_ACCOUNT,
  PROJECT_MANAGER_ACCOUNTS,
  STANDARD_PROJECT_CODES,
} from "./assignments";
import { removeHoAuditAccess } from "./ho-audit";
import { ROLE_DEFAULTS } from "./roles";

export type AccessSeedOptions = {
  /** Temporary password read from a protected environment variable or stdin. */
  temporaryPassword: string;
  /** The preserved Super Admin login that access seeding must never overwrite. */
  preserveUsername?: string;
  /**
   * Reset-only: replace passwords, sessions and grants for every mapped user.
   * The default is non-destructive for existing users; it only creates missing
   * accounts and missing project/global grants.
   */
  resetCredentials?: boolean;
  log?: (message: string) => void;
};

export type AccessSeedResult = {
  projectManagers: number;
  hoUsers: number;
  projectGrants: number;
  globalGrants: number;
  usernames: string[];
};

const PROJECT_MANAGER_ACTIONS: readonly Action[] =
  ROLE_DEFAULTS.PROJECT_MANAGER.actions;
const HO_ACTIONS: readonly Action[] = ROLE_DEFAULTS.HO_USER.actions;

function fail(message: string): never {
  throw new Error(message);
}

/**
 * Keeps the Better Auth credential account in step with "User"."passwordHash".
 * The account id is the canonical user UUID and the password is the exact
 * Argon2id hash; no rehash or plaintext copy happens here.
 */
export async function ensureCredentialAccount(
  tx: Prisma.TransactionClient,
  userId: string,
  passwordHash: string,
) {
  await tx.account.upsert({
    where: {
      providerId_accountId: {
        providerId: "credential",
        accountId: userId,
      },
    },
    create: {
      providerId: "credential",
      accountId: userId,
      userId,
      password: passwordHash,
    },
    update: {
      userId,
      password: passwordHash,
    },
  });
}

/**
 * Reads the temporary password from a protected environment variable or hidden
 * terminal input. It is never accepted as a command-line argument and is never
 * logged.
 */
export async function readTemporaryPassword(
  envName = "SEED_TEMP_PASSWORD",
): Promise<string> {
  const fromEnvironment = process.env[envName];
  if (fromEnvironment) return fromEnvironment;
  if (!process.stdin.isTTY) {
    fail(
      `Set ${envName} or run in an interactive terminal to enter the temporary password.`,
    );
  }

  const stdin = process.stdin as NodeJS.ReadStream & {
    setRawMode: (mode: boolean) => void;
  };
  process.stdout.write("Temporary password (input hidden): ");
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");

  return new Promise<string>((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
    };
    const onData = (chunk: string) => {
      for (const character of chunk) {
        if (character === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          reject(new Error("Cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        value += character;
      }
    };
    stdin.on("data", onData);
  });
}

function requireProjectId(
  projectIdByCode: ReadonlyMap<string, string>,
  code: string,
) {
  const projectId = projectIdByCode.get(code);
  if (!projectId) {
    fail(`The standard project ${code} is missing from the database.`);
  }
  return projectId;
}

/**
 * Creates/updates the 18 explicit Project Managers and the one HO account,
 * replaces their scope grants with the exact checked-in mapping, and never
 * logs or returns the temporary password or any password hash.
 */
export async function seedAccess(
  tx: Prisma.TransactionClient,
  options: AccessSeedOptions,
): Promise<AccessSeedResult> {
  const log = options.log ?? (() => {});
  const temporaryPassword = options.temporaryPassword;
  const policyError = validatePasswordPolicy(temporaryPassword);
  if (policyError) {
    fail(policyError);
  }

  const preserveUsername = options.preserveUsername?.trim().toLowerCase();
  const accessUsernames = [
    ...PROJECT_MANAGER_ACCOUNTS.map((account) => account.username),
    HO_ACCOUNT.username,
  ];
  if (preserveUsername && accessUsernames.includes(preserveUsername)) {
    fail(
      `Cannot seed access over the preserved Super Admin "${preserveUsername}".`,
    );
  }

  const roles = await tx.role.findMany({
    where: { key: { in: ["PROJECT_MANAGER", "HO_USER"] } },
  });
  const roleByKey = new Map(roles.map((role) => [role.key, role]));
  const projectManagerRole = roleByKey.get("PROJECT_MANAGER");
  const hoRole = roleByKey.get("HO_USER");
  if (!projectManagerRole || !hoRole) {
    fail(
      "The PROJECT_MANAGER and HO_USER roles must exist before access seeding.",
    );
  }

  const projects = await tx.project.findMany({
    where: { code: { in: [...STANDARD_PROJECT_CODES] } },
    select: { id: true, code: true },
  });
  const projectIdByCode = new Map(
    projects.map((project) => [project.code, project.id]),
  );
  const missingProjects = STANDARD_PROJECT_CODES.filter(
    (code) => !projectIdByCode.has(code),
  );
  if (missingProjects.length > 0) {
    fail(`Missing standard project codes: ${missingProjects.join(", ")}`);
  }

  const expectedEmails = [
    ...PROJECT_MANAGER_ACCOUNTS.map((account) => account.email),
    HO_ACCOUNT.email,
  ];
  const conflictingUsers = await tx.user.findMany({
    where: {
      email: { in: expectedEmails, mode: "insensitive" },
      username: { notIn: accessUsernames },
    },
    select: { username: true, email: true },
  });
  if (conflictingUsers.length > 0) {
    const conflict = conflictingUsers[0];
    fail(
      `Email ${conflict.email} already belongs to a different account (${conflict.username}).`,
    );
  }

  const resetCredentials = options.resetCredentials ?? false;
  const projectGrantData = (
    userId: string,
    account: (typeof PROJECT_MANAGER_ACCOUNTS)[number],
  ) =>
    account.projectCodes.map((code) => ({
      userId,
      effect: "ALLOW" as const,
      entityId: null,
      projectId: requireProjectId(projectIdByCode, code),
      claimTypeId: null,
      actions: [...PROJECT_MANAGER_ACTIONS],
    }));

  let projectGrants = 0;
  for (const account of PROJECT_MANAGER_ACCOUNTS) {
    const existing = await tx.user.findUnique({
      where: { username: account.username },
      select: { id: true },
    });

    if (!existing) {
      // Hash each new password independently: every user gets a unique salt.
      const passwordHash = await hashPassword(temporaryPassword);
      const user = await tx.user.create({
        data: {
          username: account.username,
          email: account.email,
          displayName: account.displayName,
          passwordHash,
          roleId: projectManagerRole.id,
          isActive: true,
          mustChangePassword: true,
          passwordChangedAt: null,
          failedLoginCount: 0,
          lockedUntil: null,
          departmentId: null,
          customRoleId: null,
        },
      });
      await ensureCredentialAccount(tx, user.id, passwordHash);
      await tx.userScopeGrant.createMany({
        data: projectGrantData(user.id, account),
      });
    } else if (resetCredentials) {
      const passwordHash = await hashPassword(temporaryPassword);
      const user = await tx.user.update({
        where: { id: existing.id },
        data: {
          email: account.email,
          displayName: account.displayName,
          passwordHash,
          roleId: projectManagerRole.id,
          isActive: true,
          mustChangePassword: true,
          passwordChangedAt: null,
          failedLoginCount: 0,
          lockedUntil: null,
          departmentId: null,
          customRoleId: null,
        },
      });
      await ensureCredentialAccount(tx, user.id, passwordHash);
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.userScopeGrant.deleteMany({ where: { userId: user.id } });
      await tx.userScopeGrant.createMany({
        data: projectGrantData(user.id, account),
      });
    } else {
      // Normal seed: keep the existing password, sessions and non-mapped
      // grants; only refresh the managed identity and add missing grants.
      const user = await tx.user.update({
        where: { id: existing.id },
        data: {
          email: account.email,
          displayName: account.displayName,
          roleId: projectManagerRole.id,
        },
      });
      await ensureCredentialAccount(tx, user.id, user.passwordHash);
      const existingProjectIds = new Set(
        (
          await tx.userScopeGrant.findMany({
            where: { userId: user.id },
            select: { projectId: true },
          })
        ).flatMap((grant) => (grant.projectId ? [grant.projectId] : [])),
      );
      const missingGrants = projectGrantData(user.id, account).filter(
        (grant) => !existingProjectIds.has(grant.projectId),
      );
      if (missingGrants.length > 0) {
        await tx.userScopeGrant.createMany({ data: missingGrants });
      }
    }
    projectGrants += account.projectCodes.length;
  }

  const existingHo = await tx.user.findUnique({
    where: { username: HO_ACCOUNT.username },
    select: { id: true },
  });
  const hoGrantData = (userId: string) => ({
    userId,
    effect: "ALLOW" as const,
    entityId: null,
    projectId: null,
    claimTypeId: null,
    actions: [...HO_ACTIONS],
  });

  if (!existingHo) {
    const passwordHash = await hashPassword(temporaryPassword);
    const hoUser = await tx.user.create({
      data: {
        username: HO_ACCOUNT.username,
        email: HO_ACCOUNT.email,
        displayName: HO_ACCOUNT.displayName,
        passwordHash,
        roleId: hoRole.id,
        isActive: true,
        mustChangePassword: true,
        passwordChangedAt: null,
        failedLoginCount: 0,
        lockedUntil: null,
        departmentId: null,
        customRoleId: null,
      },
    });
    await ensureCredentialAccount(tx, hoUser.id, passwordHash);
    await tx.userScopeGrant.create({ data: hoGrantData(hoUser.id) });
  } else if (resetCredentials) {
    const passwordHash = await hashPassword(temporaryPassword);
    const hoUser = await tx.user.update({
      where: { id: existingHo.id },
      data: {
        email: HO_ACCOUNT.email,
        displayName: HO_ACCOUNT.displayName,
        passwordHash,
        roleId: hoRole.id,
        isActive: true,
        mustChangePassword: true,
        passwordChangedAt: null,
        failedLoginCount: 0,
        lockedUntil: null,
        departmentId: null,
        customRoleId: null,
      },
    });
    await ensureCredentialAccount(tx, hoUser.id, passwordHash);
    await tx.session.deleteMany({ where: { userId: hoUser.id } });
    await tx.userScopeGrant.deleteMany({ where: { userId: hoUser.id } });
    await tx.userScopeGrant.create({ data: hoGrantData(hoUser.id) });
  } else {
    const hoUser = await tx.user.update({
      where: { id: existingHo.id },
      data: {
        email: HO_ACCOUNT.email,
        displayName: HO_ACCOUNT.displayName,
        roleId: hoRole.id,
      },
    });
    await ensureCredentialAccount(tx, hoUser.id, hoUser.passwordHash);
    const existingGlobalGrant = await tx.userScopeGrant.findFirst({
      where: {
        userId: hoUser.id,
        entityId: null,
        projectId: null,
        claimTypeId: null,
      },
      select: { id: true },
    });
    if (!existingGlobalGrant) {
      await tx.userScopeGrant.create({ data: hoGrantData(hoUser.id) });
    }
  }

  // Also cover access seeds run on a database where the HO role or global
  // grant predates the removal of `view_audit` from the defaults.
  await removeHoAuditAccess(tx);

  const result: AccessSeedResult = {
    projectManagers: PROJECT_MANAGER_ACCOUNTS.length,
    hoUsers: 1,
    projectGrants,
    globalGrants: 1,
    usernames: accessUsernames,
  };
  log(
    `Access seed: ${result.projectManagers} project managers, ${result.hoUsers} HO user, ${result.projectGrants} project grants, ${result.globalGrants} global grant.`,
  );
  return result;
}
