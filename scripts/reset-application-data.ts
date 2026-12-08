import "dotenv/config";

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { PrismaPg } from "@prisma/adapter-pg";
import type { Prisma, RoleKey } from "../generated/prisma/client";
import { PrismaClient } from "../generated/prisma/client";
import { validatePasswordPolicy } from "../lib/auth/password";
import { AUTH_SETTING_DEFAULTS } from "../lib/auth/policy";
import {
  ASSIGNMENTS,
  HO_ACCOUNT,
  PROJECT_MANAGER_ACCOUNTS,
  STANDARD_PROJECT_CODES,
} from "../prisma/seed/assignments";
import {
  readTemporaryPassword,
  seedAccess,
  type AccessSeedResult,
} from "../prisma/seed/access";
import {
  AGEING_BUCKETS,
  CLAIM_TYPES,
  DOCUMENT_TYPES,
  PARTIES,
  STATUSES,
} from "../prisma/seed/masters";
import masterData from "../prisma/seed/projects.json";
import { ROLE_DEFAULTS } from "../prisma/seed/roles";
import {
  NON_AUTH_SETTING_DEFAULTS,
  resetStandardRolePermissions,
  resetStandardSettings,
  seedWith,
} from "../prisma/seed/seed";
import { TRANSITIONS } from "../prisma/seed/transitions";
import {
  cleanupStorageManifest,
  collectStorageManifest,
  writeStorageManifest,
  type StorageCleanupResult,
  type StorageManifest,
} from "./reset-storage";

export const RESET_VERSION = "fresh-access-reset-v1";
export const RESET_ADVISORY_LOCK = "letters.application.data.reset";
const RESET_TRIGGER_NAME = "WorkflowConfigVersion_published_immutable";
const RESET_TABLE = "WorkflowConfigVersion";
const ENTITY_CODES = masterData.entities.map((entity) => entity.code);
/** Known local demo artifacts may be removed without an extra flag. */
const ALLOWED_DEMO_PROJECT_CODES = new Set(["DEVP1"]);
const ALLOWED_DEMO_ENTITY_CODES = new Set(["DEVSPV"]);

export type DatabaseTarget = {
  host: string;
  database: string;
  username: string;
  isLocal: boolean;
  isProduction: boolean;
};

export type BackupVerification = {
  path: string;
  sizeBytes: number;
  sha256: string;
  format: "custom";
  restoreListChecked: boolean;
};

export type TargetClass = "local" | "remote" | "production" | "unknown";

export type ResetArgs = {
  execute: boolean;
  confirmationToken?: string;
  backupFile?: string;
  targetClass: TargetClass;
  allowRemote: boolean;
  allowProduction: boolean;
  allowActiveConnections: boolean;
  allowExtraProjects: boolean;
  allowAdminRename: boolean;
  changeTicket?: string;
  manifestPath?: string;
  adminUsername: string;
  documentsRoot: string;
  stagingRoot: string;
  quarantineRoot: string;
};

export type AssignmentPreview = {
  projectManagers: typeof PROJECT_MANAGER_ACCOUNTS;
  ho: typeof HO_ACCOUNT;
  grants: number;
};

export type ResetCounts = {
  users: number;
  superAdmins: number;
  activeSuperAdmins: number;
  projectManagers: number;
  hoUsers: number;
  nonAdminUsersRequiringPasswordChange: number;
  projects: number;
  entities: number;
  matters: number;
  correspondence: number;
  correspondenceReferences: number;
  documents: number;
  amountRevisions: number;
  workflowEvents: number;
  auditEvents: number;
  workflowConfigVersions: number;
  workflowInstances: number;
  workflowTokens: number;
  workflowStageDecisions: number;
  workflowRoutingEvents: number;
  workflowApprovals: number;
  workflowApprovalTargets: number;
  workflowConditions: number;
  sessions: number;
  scopeGrants: number;
  projectGrants: number;
  globalGrants: number;
  customRoles: number;
  departments: number;
  claimTypes: number;
  documentTypes: number;
  statuses: number;
  parties: number;
  ageingBuckets: number;
  roles: number;
  statusTransitions: number;
};

export type ResetPreview = {
  target: DatabaseTarget;
  backup: BackupVerification;
  confirmationToken: string;
  counts: ResetCounts;
  nonStandardProjectCodes: string[];
  nonStandardEntityCodes: string[];
  assignments: AssignmentPreview;
  storageManifest: StorageManifest;
};

export type ResetTransactionResult = {
  before: { counts: ResetCounts };
  after: { counts: ResetCounts };
  access: AccessSeedResult;
  storageManifest: StorageManifest;
  /** Set by the default post-commit writer so the CLI does not write twice. */
  manifestWritten?: boolean;
};

export type ResetTransactionOptions = {
  adminUsername: string;
  temporaryPassword: string;
  documentsRoot: string;
  stagingRoot: string;
  quarantineRoot: string;
  /** After reviewing the dry-run, allow removal of non-demo extra projects. */
  allowExtraProjects?: boolean;
  /** Only for an intentional admin rename; the default preserved name is admin. */
  allowAdminRename?: boolean;
  /** Only when active application connections are explicitly acknowledged. */
  allowActiveConnections?: boolean;
  log?: (message: string) => void;
};

export type ResetPlan = {
  target: DatabaseTarget;
  backup: BackupVerification;
  confirmationToken: string;
  execute: boolean;
  adminUsername: string;
  documentsRoot: string;
  stagingRoot: string;
  quarantineRoot: string;
};

type BuildPreviewInput = ResetPlan & { databaseUrl: string };

export type ExecuteResetInput = {
  databaseUrl: string;
  backup: BackupVerification;
  adminUsername: string;
  documentsRoot: string;
  stagingRoot: string;
  quarantineRoot: string;
  temporaryPassword: string;
  allowActiveConnections: boolean;
  allowExtraProjects: boolean;
  allowAdminRename: boolean;
  manifestPath: string;
  log?: (message: string) => void;
};

export type ResetCommandDependencies = {
  databaseUrl?: string;
  buildPreview?: (input: BuildPreviewInput) => Promise<ResetPreview>;
  executeReset?: (input: ExecuteResetInput) => Promise<ResetTransactionResult>;
  cleanupStorage?: (manifest: StorageManifest) => Promise<StorageCleanupResult>;
  resolveTemporaryPassword?: () => Promise<string>;
  writeManifest?: (
    manifestPath: string,
    manifest: StorageManifest,
  ) => Promise<void>;
  log?: (message: string) => void;
  now?: () => Date;
};

export type ResetCommandResult =
  | { executed: false; plan: ResetPlan; preview: ResetPreview }
  | {
      executed: true;
      plan: ResetPlan;
      result: ResetTransactionResult;
      cleanup: StorageCleanupResult;
      manifestPath: string;
    };

function fail(message: string): never {
  throw new Error(message);
}

function requireValue(argv: string[], index: number, option: string) {
  const value = argv[index];
  if (!value || value.startsWith("--")) {
    fail(`The ${option} option requires a value.`);
  }
  return value;
}

/** Dry-run is the default; only `--execute` changes it. */
export function parseResetArgs(argv: string[]): ResetArgs {
  const args: ResetArgs = {
    execute: false,
    targetClass: "unknown",
    allowRemote: false,
    allowProduction: false,
    allowActiveConnections: false,
    allowExtraProjects: false,
    allowAdminRename: false,
    adminUsername: process.env.SEED_ADMIN_USERNAME?.trim() || "admin",
    documentsRoot: path.resolve(
      process.env.DOCUMENTS_ROOT || "./storage/documents",
    ),
    stagingRoot: path.resolve(process.env.STAGING_ROOT || "./storage/staging"),
    quarantineRoot: path.resolve(
      process.env.QUARANTINE_ROOT || "./storage/quarantine",
    ),
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    switch (argument) {
      case "--execute":
        args.execute = true;
        break;
      case "--target": {
        const value = requireValue(argv, ++index, "--target");
        if (!["local", "remote", "production"].includes(value)) {
          fail("--target must be local, remote or production.");
        }
        args.targetClass = value as TargetClass;
        break;
      }
      case "--allow-admin-rename":
        args.allowAdminRename = true;
        break;
      case "--allow-remote":
        args.allowRemote = true;
        break;
      case "--allow-production":
        args.allowProduction = true;
        break;
      case "--allow-active-connections":
        args.allowActiveConnections = true;
        break;
      case "--allow-extra-projects":
        args.allowExtraProjects = true;
        break;
      case "--confirmation-token":
        args.confirmationToken = requireValue(
          argv,
          ++index,
          "--confirmation-token",
        );
        break;
      case "--backup":
        args.backupFile = requireValue(argv, ++index, "--backup");
        break;
      case "--change-ticket":
        args.changeTicket = requireValue(argv, ++index, "--change-ticket");
        break;
      case "--manifest":
        args.manifestPath = path.resolve(
          requireValue(argv, ++index, "--manifest"),
        );
        break;
      case "--documents-root":
        args.documentsRoot = path.resolve(
          requireValue(argv, ++index, "--documents-root"),
        );
        break;
      case "--staging-root":
        args.stagingRoot = path.resolve(
          requireValue(argv, ++index, "--staging-root"),
        );
        break;
      case "--quarantine-root":
        args.quarantineRoot = path.resolve(
          requireValue(argv, ++index, "--quarantine-root"),
        );
        break;
      default:
        fail(`Unknown argument: ${argument}`);
    }
  }

  if (!args.adminUsername.trim()) {
    fail("The Super Admin username must not be empty.");
  }
  return args;
}

export function describeDatabaseTarget(databaseUrl: string): DatabaseTarget {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    fail("DATABASE_URL is not a valid database URL.");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    fail("DATABASE_URL must be a PostgreSQL URL.");
  }

  const host = url.hostname;
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const username = decodeURIComponent(url.username);
  if (!host || !database || !username) {
    fail("DATABASE_URL must include a host, database and username.");
  }

  const localHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
  const isLocal = localHosts.has(host) || host.startsWith("127.");
  const isProduction =
    /prod/i.test(database) ||
    /prod/i.test(host) ||
    process.env.NODE_ENV === "production";

  return { host, database, username, isLocal, isProduction };
}

export function assertTargetAllowed(
  target: DatabaseTarget,
  args: Pick<ResetArgs, "allowRemote" | "allowProduction" | "changeTicket">,
) {
  if (target.username.toLowerCase() === "letters_app") {
    fail(
      "Refusing to run as the append-only letters_app role. Use the migration/table owner.",
    );
  }
  if (target.isProduction && !args.allowProduction) {
    fail(
      `Refusing the production target ${target.host}/${target.database} without --allow-production.`,
    );
  }
  if (!target.isLocal && !args.allowRemote) {
    fail(
      `Refusing the remote target ${target.host}/${target.database} without --allow-remote.`,
    );
  }
  if ((target.isProduction || !target.isLocal) && !args.changeTicket?.trim()) {
    fail(
      "A change ticket (--change-ticket) is required for a production or remote database target.",
    );
  }
}

function isInsideRoot(root: string, candidate: string) {
  const relative = path.relative(path.resolve(root), candidate);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

export async function verifyBackupFile(
  backupPath: string,
  roots: {
    documentsRoot: string;
    stagingRoot: string;
    quarantineRoot?: string;
  },
): Promise<BackupVerification> {
  const resolvedPath = path.resolve(backupPath);
  let information;
  try {
    information = await stat(resolvedPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      fail(`Backup file not found: ${backupPath}`);
    }
    throw error;
  }
  if (!information.isFile()) {
    fail(`Backup path is not a file: ${backupPath}`);
  }
  if (information.size <= 0) {
    fail(`Backup file is empty: ${backupPath}`);
  }
  if (
    isInsideRoot(roots.documentsRoot, resolvedPath) ||
    isInsideRoot(roots.stagingRoot, resolvedPath) ||
    (roots.quarantineRoot
      ? isInsideRoot(roots.quarantineRoot, resolvedPath)
      : false)
  ) {
    fail("The backup file must not be inside a configured storage root.");
  }

  const hash = createHash("sha256");
  for await (const chunk of createReadStream(resolvedPath)) {
    hash.update(chunk as Buffer);
  }
  return {
    path: resolvedPath,
    sizeBytes: information.size,
    sha256: hash.digest("hex"),
    format: "custom",
    restoreListChecked: false,
  };
}

/**
 * Binds the confirmation token to the normalized target and the backup content.
 * It is a human confirmation gate, not a substitute for the target guards.
 */
export function createConfirmationToken(
  databaseUrl: string,
  backupSha256: string,
): string {
  const target = describeDatabaseTarget(databaseUrl);
  return createHash("sha256")
    .update(
      [
        RESET_VERSION,
        target.host,
        target.database,
        target.username,
        backupSha256,
      ].join("\n"),
    )
    .digest("hex")
    .slice(0, 16)
    .toUpperCase();
}

export function assertConfirmationToken(
  input: { execute: boolean; confirmationToken?: string },
  expected: string,
) {
  if (!input.execute) return;
  if (!input.confirmationToken?.trim()) {
    fail(
      "The --confirmation-token from the dry-run is required with --execute.",
    );
  }
  if (input.confirmationToken.trim().toUpperCase() !== expected) {
    fail(
      "The confirmation token does not match the current database target and backup.",
    );
  }
}

export function assertTemporaryPassword(password: string) {
  const policyError = validatePasswordPolicy(password);
  if (policyError) fail(policyError);
}

export function buildAssignmentPreview(): AssignmentPreview {
  return {
    projectManagers: PROJECT_MANAGER_ACCOUNTS,
    ho: HO_ACCOUNT,
    grants: ASSIGNMENTS.length,
  };
}

async function readResetCounts(
  tx: Prisma.TransactionClient,
): Promise<ResetCounts> {
  const [
    users,
    superAdmins,
    activeSuperAdmins,
    projectManagers,
    hoUsers,
    nonAdminUsersRequiringPasswordChange,
    projects,
    entities,
    matters,
    correspondence,
    correspondenceReferences,
    documents,
    amountRevisions,
    workflowEvents,
    auditEvents,
    workflowConfigVersions,
    workflowInstances,
    workflowTokens,
    workflowStageDecisions,
    workflowRoutingEvents,
    workflowApprovals,
    workflowApprovalTargets,
    workflowConditions,
    sessions,
    scopeGrants,
    projectGrants,
    globalGrants,
    customRoles,
    departments,
    claimTypes,
    documentTypes,
    statuses,
    parties,
    ageingBuckets,
    roles,
    statusTransitions,
  ] = await Promise.all([
    tx.user.count(),
    tx.user.count({ where: { role: { key: "SUPER_ADMIN" } } }),
    tx.user.count({ where: { isActive: true, role: { key: "SUPER_ADMIN" } } }),
    tx.user.count({ where: { role: { key: "PROJECT_MANAGER" } } }),
    tx.user.count({ where: { role: { key: "HO_USER" } } }),
    tx.user.count({
      where: {
        role: { key: { not: "SUPER_ADMIN" } },
        mustChangePassword: true,
        passwordChangedAt: null,
      },
    }),
    tx.project.count(),
    tx.entity.count(),
    tx.matter.count(),
    tx.correspondence.count(),
    tx.correspondenceReference.count(),
    tx.document.count(),
    tx.amountRevision.count(),
    tx.workflowEvent.count(),
    tx.auditEvent.count(),
    tx.workflowConfigVersion.count(),
    tx.workflowInstance.count(),
    tx.workflowToken.count(),
    tx.workflowStageDecision.count(),
    tx.workflowRoutingEvent.count(),
    tx.workflowApproval.count(),
    tx.workflowApprovalTarget.count(),
    tx.workflowCondition.count(),
    tx.session.count(),
    tx.userScopeGrant.count(),
    tx.userScopeGrant.count({ where: { projectId: { not: null } } }),
    tx.userScopeGrant.count({
      where: { entityId: null, projectId: null, claimTypeId: null },
    }),
    tx.customRole.count(),
    tx.department.count(),
    tx.claimType.count(),
    tx.documentType.count(),
    tx.status.count(),
    tx.party.count(),
    tx.ageingBucket.count(),
    tx.role.count(),
    tx.statusTransition.count(),
  ]);

  return {
    users,
    superAdmins,
    activeSuperAdmins,
    projectManagers,
    hoUsers,
    nonAdminUsersRequiringPasswordChange,
    projects,
    entities,
    matters,
    correspondence,
    correspondenceReferences,
    documents,
    amountRevisions,
    workflowEvents,
    auditEvents,
    workflowConfigVersions,
    workflowInstances,
    workflowTokens,
    workflowStageDecisions,
    workflowRoutingEvents,
    workflowApprovals,
    workflowApprovalTargets,
    workflowConditions,
    sessions,
    scopeGrants,
    projectGrants,
    globalGrants,
    customRoles,
    departments,
    claimTypes,
    documentTypes,
    statuses,
    parties,
    ageingBuckets,
    roles,
    statusTransitions,
  };
}

function sorted(values: readonly string[]) {
  return [...values].sort();
}

function assertSameSet(
  actual: readonly string[],
  expected: readonly string[],
  label: string,
) {
  const actualSorted = sorted(actual);
  const expectedSorted = sorted(expected);
  if (
    actualSorted.length !== expectedSorted.length ||
    actualSorted.some((value, index) => value !== expectedSorted[index])
  ) {
    fail(
      `${label} mismatch. Expected [${expectedSorted.join(", ")}], found [${actualSorted.join(", ")}].`,
    );
  }
}

function assertCount(actual: number, expected: number, label: string) {
  if (actual !== expected) {
    fail(`${label}: expected ${expected}, found ${actual}.`);
  }
}

async function assertTriggerEnabled(
  tx: Prisma.TransactionClient,
  expected: "O" | "D",
) {
  const rows = await tx.$queryRawUnsafe<{ tgenabled: string }[]>(
    "SELECT tgenabled::text AS tgenabled FROM pg_trigger WHERE tgname = $1 AND tgrelid = to_regclass($2)",
    RESET_TRIGGER_NAME,
    `"${RESET_TABLE}"`,
  );
  if (rows[0]?.tgenabled !== expected) {
    fail(
      `The ${RESET_TRIGGER_NAME} trigger is not ${expected === "O" ? "enabled" : "disabled"}.`,
    );
  }
}

async function assertResetInvariants(
  tx: Prisma.TransactionClient,
  options: {
    adminUsername: string;
    adminPasswordHash: string;
    adminMustChangePassword: boolean;
    counts: ResetCounts;
  },
) {
  const { counts } = options;
  assertCount(counts.users, 20, "Users");
  assertCount(counts.superAdmins, 1, "Super Admin accounts");
  assertCount(counts.activeSuperAdmins, 1, "Active Super Admin accounts");
  assertCount(counts.projectManagers, 18, "Project Manager accounts");
  assertCount(counts.hoUsers, 1, "HO accounts");
  assertCount(
    counts.nonAdminUsersRequiringPasswordChange,
    19,
    "New users requiring a password change",
  );
  assertCount(counts.projects, 28, "Projects");
  assertCount(counts.entities, 3, "Entities");
  assertCount(counts.claimTypes, 9, "Claim types");
  assertCount(counts.documentTypes, 11, "Document types");
  assertCount(counts.statuses, 12, "Statuses");
  assertCount(counts.parties, 10, "Parties");
  assertCount(counts.ageingBuckets, 6, "Ageing buckets");
  assertCount(counts.roles, 3, "Roles");
  assertCount(counts.scopeGrants, 29, "Scope grants");
  assertCount(counts.projectGrants, 28, "Project grants");
  assertCount(counts.globalGrants, 1, "Global grants");
  if (counts.statusTransitions < TRANSITIONS.length) {
    fail(
      `Transitions: expected at least ${TRANSITIONS.length}, found ${counts.statusTransitions}.`,
    );
  }

  const emptyTables: [keyof ResetCounts, string][] = [
    ["matters", "Matters"],
    ["correspondence", "Correspondence"],
    ["correspondenceReferences", "Correspondence references"],
    ["documents", "Documents"],
    ["amountRevisions", "Amount revisions"],
    ["workflowEvents", "Workflow events"],
    ["auditEvents", "Audit events"],
    ["workflowConfigVersions", "Workflow config versions"],
    ["workflowInstances", "Workflow instances"],
    ["workflowTokens", "Workflow tokens"],
    ["workflowStageDecisions", "Workflow stage decisions"],
    ["workflowRoutingEvents", "Workflow routing events"],
    ["workflowApprovals", "Workflow approvals"],
    ["workflowApprovalTargets", "Workflow approval targets"],
    ["workflowConditions", "Workflow conditions"],
    ["sessions", "Sessions"],
    ["customRoles", "Custom roles"],
    ["departments", "Departments"],
  ];
  for (const [key, label] of emptyTables) {
    assertCount(counts[key], 0, label);
  }

  assertSameSet(
    (await tx.project.findMany({ select: { code: true } })).map(
      (project) => project.code,
    ),
    STANDARD_PROJECT_CODES,
    "Project codes",
  );
  assertSameSet(
    (await tx.entity.findMany({ select: { code: true } })).map(
      (entity) => entity.code,
    ),
    ENTITY_CODES,
    "Entity codes",
  );
  assertSameSet(
    (await tx.claimType.findMany({ select: { code: true } })).map(
      (claimType) => claimType.code,
    ),
    CLAIM_TYPES.map((claimType) => claimType.code),
    "Claim type codes",
  );
  assertSameSet(
    (await tx.documentType.findMany({ select: { name: true } })).map(
      (documentType) => documentType.name,
    ),
    DOCUMENT_TYPES,
    "Document type names",
  );
  assertSameSet(
    (await tx.status.findMany({ select: { name: true } })).map(
      (status) => status.name,
    ),
    STATUSES.map((status) => status.name),
    "Status names",
  );
  assertSameSet(
    (await tx.party.findMany({ select: { name: true } })).map(
      (party) => party.name,
    ),
    PARTIES.map((party) => party.name),
    "Party names",
  );
  assertSameSet(
    (await tx.ageingBucket.findMany({ select: { id: true } })).map(
      (bucket) => bucket.id,
    ),
    AGEING_BUCKETS.map((bucket) => bucket.id),
    "Ageing bucket ids",
  );
  assertSameSet(
    (await tx.role.findMany({ select: { key: true } })).map((role) => role.key),
    Object.keys(ROLE_DEFAULTS),
    "Role keys",
  );

  const roles = await tx.role.findMany({ include: { permissions: true } });
  for (const [key, defaults] of Object.entries(ROLE_DEFAULTS) as [
    RoleKey,
    (typeof ROLE_DEFAULTS)[RoleKey],
  ][]) {
    const role = roles.find((candidate) => candidate.key === key);
    if (!role) fail(`The ${key} role is missing.`);
    assertSameSet(
      role.permissions.map((permission) => permission.action),
      defaults.actions,
      `Role ${key} permissions`,
    );
  }

  const statuses = await tx.status.findMany({
    select: { id: true, name: true },
  });
  const statusIdByName = new Map(
    statuses.map((status) => [status.name, status.id]),
  );
  const standardStatusIds = new Set(statuses.map((status) => status.id));
  for (const transition of TRANSITIONS) {
    const fromStatusId = statusIdByName.get(transition.from);
    const toStatusId = statusIdByName.get(transition.to);
    if (!fromStatusId || !toStatusId) {
      fail(`The transition ${transition.label} references a missing status.`);
    }
    const found = await tx.statusTransition.findUnique({
      where: {
        fromStatusId_actionKey: {
          fromStatusId,
          actionKey: transition.actionKey,
        },
      },
      select: { toStatusId: true },
    });
    // Preserve the current row and any business-validated target edit, but
    // never leave it pointing at a removed demo status.
    if (!found || !standardStatusIds.has(found.toStatusId)) {
      fail(
        `The standard transition ${transition.label} is missing or invalid.`,
      );
    }
  }

  for (const [key, expected] of Object.entries({
    ...AUTH_SETTING_DEFAULTS,
    ...NON_AUTH_SETTING_DEFAULTS,
  })) {
    const setting = await tx.setting.findUnique({ where: { key } });
    if (!setting) fail(`The standard setting ${key} is missing.`);
    if (JSON.stringify(setting.value) !== JSON.stringify(expected)) {
      fail(`The standard setting ${key} does not have its default value.`);
    }
  }

  const admin = await tx.user.findUnique({
    where: { username: options.adminUsername },
    include: { role: true },
  });
  if (!admin)
    fail(`The preserved Super Admin ${options.adminUsername} is missing.`);
  if (admin.role.key !== "SUPER_ADMIN" || !admin.isActive) {
    fail("The preserved Super Admin is not an active SUPER_ADMIN.");
  }
  if (admin.departmentId !== null || admin.customRoleId !== null) {
    fail("The preserved Super Admin still has a custom role or department.");
  }
  if (admin.passwordHash !== options.adminPasswordHash) {
    fail("The preserved Super Admin password hash changed.");
  }
  if (admin.mustChangePassword !== options.adminMustChangePassword) {
    fail("The preserved Super Admin password-change flag changed.");
  }

  const resetUsers = await tx.user.findMany({
    select: { id: true, passwordHash: true },
  });
  const credentialAccounts = await tx.account.findMany({
    where: { providerId: "credential" },
    select: { userId: true, accountId: true, password: true },
  });
  assertCount(
    credentialAccounts.length,
    resetUsers.length,
    "Credential accounts",
  );
  for (const user of resetUsers) {
    const account = credentialAccounts.find(
      (candidate) => candidate.userId === user.id,
    );
    if (!account) {
      fail(`The credential account for ${user.id} is missing.`);
    }
    if (
      account.accountId !== user.id ||
      account.password !== user.passwordHash
    ) {
      fail(
        `The credential account for ${user.id} is out of step with its password hash.`,
      );
    }
  }

  await assertTriggerEnabled(tx, "O");
}

/**
 * Runs the whole reset in the caller's transaction. Nothing is committed here;
 * the caller commits only after this returns. Files are never deleted here.
 */
export async function performResetTransaction(
  tx: Prisma.TransactionClient,
  options: ResetTransactionOptions,
): Promise<ResetTransactionResult> {
  const log = options.log ?? (() => {});
  await tx.$queryRawUnsafe(
    "SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(hashtext($1))) AS reset_lock",
    RESET_ADVISORY_LOCK,
  );

  const admin = await tx.user.findUnique({
    where: { username: options.adminUsername },
    include: { role: true },
  });
  if (!admin) {
    fail(`The preserved Super Admin ${options.adminUsername} does not exist.`);
  }
  if (admin.role.key !== "SUPER_ADMIN" || !admin.isActive) {
    fail(
      `The preserved account ${options.adminUsername} is not an active Super Admin.`,
    );
  }
  const activeAdmins = await tx.user.count({
    where: { isActive: true, role: { key: "SUPER_ADMIN" } },
  });
  if (activeAdmins !== 1) {
    fail(`Exactly one active Super Admin is required; found ${activeAdmins}.`);
  }

  const roles = await tx.role.findMany({
    where: { key: { in: ["SUPER_ADMIN", "HO_USER", "PROJECT_MANAGER"] } },
    select: { key: true },
  });
  if (roles.length !== 3) {
    fail(`The three system roles must exist; found ${roles.length}.`);
  }

  const standardProjects = await tx.project.findMany({
    where: { code: { in: [...STANDARD_PROJECT_CODES] } },
    select: { code: true },
  });
  const presentProjectCodes = new Set(
    standardProjects.map((project) => project.code),
  );
  const missingProjectCodes = STANDARD_PROJECT_CODES.filter(
    (code) => !presentProjectCodes.has(code),
  );
  if (missingProjectCodes.length > 0) {
    fail(`Missing standard project codes: ${missingProjectCodes.join(", ")}.`);
  }

  const allProjects = await tx.project.findMany({
    select: { code: true, entity: { select: { code: true } } },
  });
  const standardProjectWithForeignEntity = allProjects
    .filter(
      (project) =>
        STANDARD_PROJECT_CODES.includes(project.code) &&
        !ENTITY_CODES.includes(project.entity.code),
    )
    .map((project) => project.code)
    .sort();
  if (standardProjectWithForeignEntity.length > 0) {
    fail(
      `Standard projects belong to non-standard entities: ${standardProjectWithForeignEntity.join(", ")}.`,
    );
  }
  const unexpectedProjectCodes = allProjects
    .map((project) => project.code)
    .filter(
      (code) =>
        !STANDARD_PROJECT_CODES.includes(code) &&
        !ALLOWED_DEMO_PROJECT_CODES.has(code),
    )
    .sort();
  if (unexpectedProjectCodes.length > 0 && !options.allowExtraProjects) {
    fail(
      `Unexpected project codes: ${unexpectedProjectCodes.join(", ")}. Review the dry-run and pass --allow-extra-projects to remove them.`,
    );
  }

  const standardEntities = await tx.entity.findMany({
    where: { code: { in: ENTITY_CODES } },
    select: { code: true },
  });
  if (standardEntities.length !== ENTITY_CODES.length) {
    fail("The three standard entities must exist before the reset.");
  }
  const unexpectedEntityCodes = (
    await tx.entity.findMany({
      select: { code: true },
    })
  )
    .map((entity) => entity.code)
    .filter(
      (code) =>
        !ENTITY_CODES.includes(code) && !ALLOWED_DEMO_ENTITY_CODES.has(code),
    )
    .sort();
  if (unexpectedEntityCodes.length > 0 && !options.allowExtraProjects) {
    fail(
      `Unexpected entity codes: ${unexpectedEntityCodes.join(", ")}. Review the dry-run and pass --allow-extra-projects to remove them.`,
    );
  }

  await assertTriggerEnabled(tx, "O");

  const beforeCounts = await readResetCounts(tx);
  const documentPaths = (
    await tx.document.findMany({ select: { storagePath: true } })
  ).map((document) => document.storagePath);
  const storageManifest = await collectStorageManifest({
    documentsRoot: options.documentsRoot,
    stagingRoot: options.stagingRoot,
    quarantineRoot: options.quarantineRoot,
    documentPaths,
  });

  log("Disabling the published-workflow immutability trigger for the reset.");
  await tx.$executeRawUnsafe(
    `ALTER TABLE "${RESET_TABLE}" DISABLE TRIGGER "${RESET_TRIGGER_NAME}"`,
  );

  log("Deleting workflow runtime and configuration state.");
  await tx.workflowRoutingEvent.deleteMany();
  await tx.workflowStageDecision.deleteMany();
  await tx.workflowToken.deleteMany();
  await tx.workflowInstance.deleteMany();
  await tx.workflowApproval.deleteMany();
  await tx.workflowApprovalTarget.deleteMany();
  await tx.workflowCondition.deleteMany();

  log("Deleting letters, documents and history.");
  await tx.workflowEvent.deleteMany();
  await tx.amountRevision.deleteMany();
  await tx.auditEvent.deleteMany();
  await tx.document.updateMany({ data: { supersedesDocumentId: null } });
  await tx.document.deleteMany();
  await tx.correspondenceReference.deleteMany();
  await tx.matter.updateMany({ data: { latestCorrespondenceId: null } });
  await tx.correspondence.deleteMany();
  await tx.matter.deleteMany();
  await tx.workflowConfigVersion.deleteMany();

  log("Deleting sessions, grants, custom access and all non-admin users.");
  await tx.userScopeGrant.deleteMany();
  await tx.session.deleteMany();
  await tx.customRoleScopeGrant.deleteMany();
  await tx.customRolePermission.deleteMany();
  await tx.user.deleteMany({ where: { id: { not: admin.id } } });
  const staleCredentialAccounts = await tx.account.count({
    where: { userId: { not: admin.id } },
  });
  if (staleCredentialAccounts > 0) {
    fail(
      `Accounts for deleted users remain after the reset: ${staleCredentialAccounts}.`,
    );
  }
  // The preserved admin may still point at a custom role or department; detach
  // it so those tables can be removed without violating the restrictive FK.
  await tx.user.update({
    where: { id: admin.id },
    data: { departmentId: null, customRoleId: null },
  });
  await tx.customRole.deleteMany();
  await tx.department.deleteMany();

  log("Removing demo-only projects and master values.");
  const nonStandardStatuses = await tx.status.findMany({
    where: { name: { notIn: STATUSES.map((status) => status.name) } },
    select: { id: true },
  });
  if (nonStandardStatuses.length > 0) {
    const ids = nonStandardStatuses.map((status) => status.id);
    await tx.statusTransition.deleteMany({
      where: {
        OR: [{ fromStatusId: { in: ids } }, { toStatusId: { in: ids } }],
      },
    });
    await tx.status.deleteMany({ where: { id: { in: ids } } });
  }
  await tx.documentType.deleteMany({
    where: { name: { notIn: [...DOCUMENT_TYPES] } },
  });
  await tx.claimType.deleteMany({
    where: { code: { notIn: CLAIM_TYPES.map((claimType) => claimType.code) } },
  });
  // Party names are not unique in the schema, so remove every party and let
  // the baseline seed recreate exactly the standard list.
  await tx.party.deleteMany();
  await tx.ageingBucket.deleteMany({
    where: { id: { notIn: AGEING_BUCKETS.map((bucket) => bucket.id) } },
  });
  await tx.project.deleteMany({
    where: { code: { notIn: [...STANDARD_PROJECT_CODES] } },
  });
  await tx.entity.deleteMany({
    where: { code: { notIn: ENTITY_CODES } },
  });

  log("Reseeding the standard masters and access accounts.");
  await seedWith(tx, { adminUsername: admin.username, log });
  await resetStandardRolePermissions(tx);
  await resetStandardSettings(tx);
  const access = await seedAccess(tx, {
    temporaryPassword: options.temporaryPassword,
    preserveUsername: admin.username,
    log,
  });

  log("Re-enabling the published-workflow immutability trigger.");
  await tx.$executeRawUnsafe(
    `ALTER TABLE "${RESET_TABLE}" ENABLE TRIGGER "${RESET_TRIGGER_NAME}"`,
  );

  const afterCounts = await readResetCounts(tx);
  await assertResetInvariants(tx, {
    adminUsername: admin.username,
    adminPasswordHash: admin.passwordHash,
    adminMustChangePassword: admin.mustChangePassword,
    counts: afterCounts,
  });

  return {
    before: { counts: beforeCounts },
    after: { counts: afterCounts },
    access,
    storageManifest,
  };
}

/**
 * Writes the single post-commit audit row. Called in a new transaction after the
 * reset transaction has committed, so the row is never deleted by the reset.
 */
export async function writeResetAudit(
  tx: Prisma.TransactionClient,
  result: ResetTransactionResult,
) {
  return tx.auditEvent.create({
    data: {
      action: "system.data_reset",
      entityType: "System",
      entityId: null,
      userId: null,
      meta: {
        result: "completed",
        resetVersion: RESET_VERSION,
        counts: result.after.counts,
        access: {
          projectManagers: result.access.projectManagers,
          hoUsers: result.access.hoUsers,
          projectGrants: result.access.projectGrants,
          globalGrants: result.access.globalGrants,
        },
        storage: {
          documents: result.storageManifest.documents.length,
          staging: result.storageManifest.staging.length,
          quarantineUnknown: result.storageManifest.quarantineUnknown.length,
        },
      },
    },
  });
}

function createPrismaClient(databaseUrl: string) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
}

async function assertNoActiveConnections(
  db: PrismaClient,
  allowActiveConnections: boolean,
) {
  if (allowActiveConnections) return;
  const rows = await db.$queryRawUnsafe<{ count: number }[]>(
    "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()",
  );
  const count = rows[0]?.count ?? 0;
  if (count > 0) {
    fail(
      `Refusing to reset while ${count} other database connection(s) are active. Stop the application or pass --allow-active-connections.`,
    );
  }
}

async function defaultBuildPreview(
  input: BuildPreviewInput,
): Promise<ResetPreview> {
  const db = createPrismaClient(input.databaseUrl);
  try {
    return await db.$transaction(async (tx) => {
      const counts = await readResetCounts(tx);
      const nonStandardProjectCodes = (
        await tx.project.findMany({ select: { code: true } })
      )
        .map((project) => project.code)
        .filter((code) => !STANDARD_PROJECT_CODES.includes(code))
        .sort();
      const nonStandardEntityCodes = (
        await tx.entity.findMany({ select: { code: true } })
      )
        .map((entity) => entity.code)
        .filter((code) => !ENTITY_CODES.includes(code))
        .sort();
      const documentPaths = (
        await tx.document.findMany({ select: { storagePath: true } })
      ).map((document) => document.storagePath);
      const storageManifest = await collectStorageManifest({
        documentsRoot: input.documentsRoot,
        stagingRoot: input.stagingRoot,
        quarantineRoot: input.quarantineRoot,
        documentPaths,
      });
      return {
        target: input.target,
        backup: input.backup,
        confirmationToken: input.confirmationToken,
        counts,
        nonStandardProjectCodes,
        nonStandardEntityCodes,
        assignments: buildAssignmentPreview(),
        storageManifest,
      };
    });
  } finally {
    await db.$disconnect();
  }
}

async function defaultExecuteReset(
  input: ExecuteResetInput,
): Promise<ResetTransactionResult> {
  const db = createPrismaClient(input.databaseUrl);
  try {
    await assertNoActiveConnections(db, input.allowActiveConnections);
    const result = await db.$transaction(
      (tx) =>
        performResetTransaction(tx, {
          adminUsername: input.adminUsername,
          temporaryPassword: input.temporaryPassword,
          documentsRoot: input.documentsRoot,
          stagingRoot: input.stagingRoot,
          quarantineRoot: input.quarantineRoot,
          allowExtraProjects: input.allowExtraProjects,
          log: input.log,
        }),
      { timeout: 180_000, maxWait: 30_000 },
    );
    try {
      await writeStorageManifest(input.manifestPath, result.storageManifest);
    } catch (error) {
      fail(
        `The data reset committed, but the storage manifest could not be written to ${input.manifestPath}: ${(error as Error).message}. Do not rerun the reset; inspect the database and storage.`,
      );
    }
    try {
      await db.$transaction((tx) => writeResetAudit(tx, result));
    } catch (error) {
      fail(
        `The data reset committed and the storage manifest is at ${input.manifestPath}, but the post-reset audit could not be written: ${(error as Error).message}. Do not rerun the reset; inspect the database first.`,
      );
    }
    return result;
  } finally {
    await db.$disconnect();
  }
}

/**
 * Default-dry-run command. `--execute` requires the dry-run token, a verified
 * backup, the target guards, and the temporary password from protected input.
 */
export async function runResetCommand(
  argv: string[],
  dependencies: ResetCommandDependencies = {},
): Promise<ResetCommandResult> {
  const log = dependencies.log ?? ((message) => console.log(message));
  const args = parseResetArgs(argv);
  const databaseUrl = dependencies.databaseUrl ?? process.env.DATABASE_URL;
  if (!databaseUrl?.trim()) {
    fail("DATABASE_URL must be set before running the reset.");
  }
  if (!args.backupFile) {
    fail(
      "--backup <path> is required; take and verify a database backup first.",
    );
  }

  const target = describeDatabaseTarget(databaseUrl);
  assertTargetAllowed(target, args);
  const backup = await verifyBackupFile(args.backupFile, {
    documentsRoot: args.documentsRoot,
    stagingRoot: args.stagingRoot,
    quarantineRoot: args.quarantineRoot,
  });
  const confirmationToken = createConfirmationToken(databaseUrl, backup.sha256);
  const plan: ResetPlan = {
    target,
    backup,
    confirmationToken,
    execute: args.execute,
    adminUsername: args.adminUsername,
    documentsRoot: args.documentsRoot,
    stagingRoot: args.stagingRoot,
    quarantineRoot: args.quarantineRoot,
  };

  log(
    `Reset target: ${target.host}/${target.database} as ${target.username} (${args.execute ? "execute" : "dry-run"}).`,
  );
  log(
    `Backup: ${backup.path} (${backup.sizeBytes} bytes, sha256 ${backup.sha256}).`,
  );
  log(`Preserved Super Admin: ${args.adminUsername}.`);
  log(`Confirmation token: ${confirmationToken}`);

  if (!args.execute) {
    const buildPreview = dependencies.buildPreview ?? defaultBuildPreview;
    const preview = await buildPreview({ ...plan, databaseUrl });
    log(
      `Current counts: ${preview.counts.users} users, ${preview.counts.projects} projects, ${preview.counts.matters} matters, ${preview.counts.documents} documents, ${preview.counts.auditEvents} audit events.`,
    );
    if (preview.nonStandardProjectCodes.length > 0) {
      log(`Projects to remove: ${preview.nonStandardProjectCodes.join(", ")}.`);
    }
    if (preview.nonStandardEntityCodes.length > 0) {
      log(`Entities to remove: ${preview.nonStandardEntityCodes.join(", ")}.`);
    }
    log(
      `Access preview: ${preview.assignments.projectManagers.length} project managers, ${preview.assignments.grants} project grants, 1 HO global grant.`,
    );
    log(
      `Storage preview: ${preview.storageManifest.documents.length} document(s), ${preview.storageManifest.staging.length} staging file(s), ${preview.storageManifest.quarantineUnknown.length} unknown quarantine file(s).`,
    );
    log(
      `Dry-run only. Re-run with --execute --confirmation-token ${confirmationToken} to reset.`,
    );
    return { executed: false, plan, preview };
  }

  assertConfirmationToken(args, confirmationToken);
  const temporaryPassword = await (
    dependencies.resolveTemporaryPassword ?? readTemporaryPassword
  )();
  assertTemporaryPassword(temporaryPassword);

  const timestamp = (dependencies.now?.() ?? new Date())
    .toISOString()
    .replace(/[:.]/g, "-");
  const manifestPath =
    args.manifestPath ??
    path.join(tmpdir(), `letters-reset-manifest-${timestamp}.json`);

  const executeReset = dependencies.executeReset ?? defaultExecuteReset;
  const result = await executeReset({
    databaseUrl,
    backup,
    adminUsername: args.adminUsername,
    documentsRoot: args.documentsRoot,
    stagingRoot: args.stagingRoot,
    quarantineRoot: args.quarantineRoot,
    temporaryPassword,
    allowActiveConnections: args.allowActiveConnections,
    allowExtraProjects: args.allowExtraProjects,
    allowAdminRename: args.allowAdminRename,
    manifestPath,
    log,
  });

  const writeManifest = dependencies.writeManifest ?? writeStorageManifest;
  await writeManifest(manifestPath, result.storageManifest);

  const cleanupStorage = dependencies.cleanupStorage ?? cleanupStorageManifest;
  const cleanup = await cleanupStorage(result.storageManifest);
  if (cleanup.failures.length > 0) {
    fail(
      `Storage cleanup had ${cleanup.failures.length} failure(s). Keep ${manifestPath} and retry with npm run reset:storage -- --manifest "${manifestPath}" --execute.`,
    );
  }
  log(
    `Reset committed. ${result.after.counts.users} users, ${result.after.counts.projects} projects, ${result.after.counts.projectGrants} project grants. Cleaned ${cleanup.deleted} file(s); ${cleanup.missing} already missing.`,
  );
  return { executed: true, plan, result, cleanup, manifestPath };
}

function isMainModule() {
  const entry = process.argv[1];
  return (
    Boolean(entry) &&
    pathToFileURL(path.resolve(entry)).href === import.meta.url
  );
}

if (isMainModule()) {
  runResetCommand(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`[reset] ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
