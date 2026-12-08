/*
 * Local demo claims only. Creates exactly one clearly-labelled demo claim for
 * each of the 28 standard projects, owned by that project's assigned Project
 * Manager and handled by the global HO user. Never creates or changes users,
 * grants, projects, entities, workflows, sessions or master data.
 *
 *   npm run seed:demo-claims              # dry-run: counts + assignments
 *   npm run seed:demo-claims -- --execute # write to a local database
 */
import "dotenv/config";

import { isIP } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { PrismaPg } from "@prisma/adapter-pg";
import { parse as parsePostgresConnectionString } from "pg-connection-string";
import type { Prisma } from "../generated/prisma/client";
import { PrismaClient } from "../generated/prisma/client";
import { can, scopeWhere, type AuthorizationUser } from "../lib/authz";
import {
  formatMatterNumber,
  matterNumberPrefix,
  nextMatterSequence,
} from "../lib/matter-number";
import {
  HO_ACCOUNT,
  PROJECT_MANAGER_ACCOUNTS,
  STANDARD_PROJECT_CODES,
} from "../prisma/seed/assignments";

export const DEMO_MARKER = "DEMO-CLAIM-v1";

const HO_USERNAME = HO_ACCOUNT.username;
const PROTECTED_TABLES_MESSAGE =
  "The demo seeder touched a table it must never change.";

const DEMO_STATUSES = [
  { name: "Active/Open", category: "OPEN" },
  { name: "Awaiting Response", category: "OPEN" },
  { name: "Under Review", category: "OPEN" },
  { name: "Clarification Required", category: "OPEN" },
  { name: "Completion Submitted", category: "OPEN" },
  { name: "Reopened", category: "OPEN" },
  { name: "Verified and Closed", category: "CLOSED" },
  { name: "Settled/Closed", category: "CLOSED" },
  { name: "Rejected/Closed", category: "CLOSED" },
  { name: "Withdrawn/Closed", category: "CLOSED" },
  { name: "Reopen Requested", category: "CLOSED" },
] as const;

const DEMO_CLAIMS = [
  {
    subject: "Additional drainage and service road works beyond approved scope",
    claimTypeCode: "COS",
  },
  {
    subject: "Monsoon restoration of completed pavement layers",
    claimTypeCode: "RISK_AND_CAUSE",
  },
  {
    subject: "Court-directed release of retention money",
    claimTypeCode: "COURT_ORDER",
  },
  {
    subject: "Delay damages for utility shifting",
    claimTypeCode: "PENALTY_DAMAGES",
  },
  {
    subject: "Toll revenue shortfall during plaza maintenance",
    claimTypeCode: "TOLL_REVENUE",
  },
  {
    subject: "GST input credit reconciliation on change order",
    claimTypeCode: "GST",
  },
  { subject: "TDS adjustment on interim payment", claimTypeCode: "INCOME_TAX" },
  {
    subject: "Professional tax refund for maintenance staff",
    claimTypeCode: "PROFESSIONAL_TAX",
  },
  {
    subject: "Idle-time compensation for long-lead equipment",
    claimTypeCode: "VENDOR_CLAIM",
  },
  { subject: "Price variation for bitumen and steel", claimTypeCode: "COS" },
  {
    subject: "Land-access delay and idle machinery",
    claimTypeCode: "RISK_AND_CAUSE",
  },
  {
    subject: "Interim court order on land compensation",
    claimTypeCode: "COURT_ORDER",
  },
  {
    subject: "Liquidated damages for missed milestone",
    claimTypeCode: "PENALTY_DAMAGES",
  },
  {
    subject: "User fee collection loss during diversion",
    claimTypeCode: "TOLL_REVENUE",
  },
  { subject: "GST on annuity receipts", claimTypeCode: "GST" },
  {
    subject: "Income tax deduction on maintenance invoices",
    claimTypeCode: "INCOME_TAX",
  },
  {
    subject: "Professional tax for project staff",
    claimTypeCode: "PROFESSIONAL_TAX",
  },
  {
    subject: "Vendor claim for additional crash barriers",
    claimTypeCode: "VENDOR_CLAIM",
  },
  { subject: "Extra lead for borrow earth", claimTypeCode: "COS" },
  {
    subject: "Flood damage to approach roads",
    claimTypeCode: "RISK_AND_CAUSE",
  },
  {
    subject: "Court order on utility diversion costs",
    claimTypeCode: "COURT_ORDER",
  },
  {
    subject: "Recovery of penalty for delayed completion",
    claimTypeCode: "PENALTY_DAMAGES",
  },
  {
    subject: "Toll shortfall after plaza closure",
    claimTypeCode: "TOLL_REVENUE",
  },
  { subject: "GST credit on tolling equipment", claimTypeCode: "GST" },
  { subject: "TDS on consultancy invoices", claimTypeCode: "INCOME_TAX" },
  {
    subject: "Professional tax refund for transferred staff",
    claimTypeCode: "PROFESSIONAL_TAX",
  },
  {
    subject: "Claim for additional signage and lighting",
    claimTypeCode: "VENDOR_CLAIM",
  },
  { subject: "Final measurement dispute for earthwork", claimTypeCode: "COS" },
] as const;

const DEMO_PRIORITIES = ["Low", "Medium", "High", "Critical"] as const;
const DEMO_CLAIMED_CRORE = [
  0.75, 1.2, 1.85, 2.4, 3.1, 4.6, 5.75, 6.4, 7.9, 8.25, 9.5, 10.8, 12.25, 13.6,
  14.9, 16.5, 18.75, 20.4, 22, 24.5, 27.25, 30, 32.5, 36, 40, 45.5, 52, 65,
] as const;
const DEMO_AGEING_DAYS = [
  3, 6, 9, 12, 16, 21, 27, 33, 40, 48, 57, 66, 76, 87, 99, 112, 126, 141, 157,
  174, 192, 211, 231, 252, 270, 288, 306, 330,
] as const;
const DEMO_DUE_AFTER_DAYS = [
  null,
  15,
  30,
  45,
  60,
  90,
  7,
  120,
  null,
  21,
  35,
  50,
  75,
  100,
  14,
  28,
  42,
  84,
  null,
  10,
  25,
  55,
  70,
  95,
  110,
  18,
  40,
  65,
] as const;
const DEMO_APPROVED_RATIOS = [0, 0.45, 0.6, 0.75, 0.8, 0.9, 1, 0.55] as const;
const DEMO_SETTLED_RATIOS = [0, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95, 1] as const;
const DEMO_PARTY_PAIRS = [
  ["NWPPL", "NHAI"],
  ["Contractors", "NHAI RO"],
  ["NHIT", "NHAI"],
  ["NHIIMPL", "NHAI RO"],
  ["NEPPL", "NHIT"],
  ["NSPPL", "NHAI"],
  ["Independent Engineer (IE)", "NHAI RO"],
  ["Contractors", "NHIT"],
] as const;

export type DemoArgs = { execute: boolean; help: boolean };

export type DemoDatabaseTarget = {
  host: string;
  database: string;
  isLocal: boolean;
  isProduction: boolean;
};

export type DemoProject = {
  code: string;
  name: string;
  entityCode: string;
};

export type DemoPlan = {
  projectCode: string;
  projectName: string;
  entityCode: string;
  ownerUsername: string;
  subject: string;
  claimTypeCode: string;
  statusName: string;
  statusCategory: "OPEN" | "CLOSED";
  priority: string;
  claimedCrore: number;
  approvedRatio: number;
  settledRatio: number;
  ageingDays: number;
  dueAfterDays: number | null;
  closedOffsetDays: number | null;
  raisedBy: string;
  raisedAgainst: string;
  remarks: string;
};

type DemoProjectRow = DemoProject & { id: string; entityId: string };

type DemoOperation = {
  plan: DemoPlan;
  project: DemoProjectRow;
  ownerUserId: string;
  ownerUsername: string;
  hoUserId: string;
  statusId: string;
  claimTypeId: string;
  raisedById: string;
  raisedAgainstId: string;
  action: "create" | "update";
  matterId?: string;
  number: string;
};

type ProtectedCounts = Record<string, number>;

export type DemoMatterCandidate = {
  id: string;
  projectId: string;
  number: string;
  subject: string;
  remarks: string | null;
};

/**
 * Indexes demo rows by project. A row must carry both the subject prefix and
 * the remarks marker; a half-marked row is refused rather than overwritten.
 * Rows outside the standard project list are ignored.
 */
export function indexExistingDemoClaims(
  candidates: readonly DemoMatterCandidate[],
  projectIds: readonly string[],
): Map<string, { id: string; number: string }> {
  const standardProjects = new Set(projectIds);
  const byProject = new Map<string, { id: string; number: string }>();

  for (const candidate of candidates) {
    if (!standardProjects.has(candidate.projectId)) continue;
    const hasSubjectMarker = candidate.subject.startsWith("[DEMO] ");
    const hasRemarksMarker = candidate.remarks?.includes(DEMO_MARKER) ?? false;
    if (!hasSubjectMarker || !hasRemarksMarker) {
      fail(
        `Matter ${candidate.number} has only one demo marker; refusing to update it. Restore both the [DEMO] subject and ${DEMO_MARKER} remarks, or remove it.`,
      );
    }
    if (byProject.has(candidate.projectId)) {
      fail(
        `Project ${candidate.projectId} already has more than one ${DEMO_MARKER} claim.`,
      );
    }
    byProject.set(candidate.projectId, {
      id: candidate.id,
      number: candidate.number,
    });
  }

  return byProject;
}

function fail(message: string): never {
  throw new Error(message);
}

function sanitizeErrorMessage(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error);
  const secrets = new Set<string>();
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) {
    secrets.add(databaseUrl);
    try {
      const url = new URL(databaseUrl);
      if (url.password) {
        secrets.add(url.password);
        secrets.add(decodeURIComponent(url.password));
      }
    } catch {
      // The URL was already validated before connecting.
    }
  }
  for (const key of [
    "SEED_ADMIN_PASSWORD",
    "SEED_TEMP_PASSWORD",
    "POSTGRES_PASSWORD",
  ]) {
    const value = process.env[key];
    if (value) secrets.add(value);
  }
  for (const secret of secrets) {
    message = message.split(secret).join("[redacted]");
  }
  return message;
}

export function parseDemoArgs(argv: string[]): DemoArgs {
  const args: DemoArgs = { execute: false, help: false };
  for (const argument of argv) {
    switch (argument) {
      case "--execute":
        args.execute = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        fail(`Unknown argument: ${argument}`);
    }
  }
  return args;
}

const SAFE_CONNECTION_PARAMS = new Set([
  "schema",
  "sslmode",
  "sslrootcert",
  "sslcert",
  "sslkey",
  "application_name",
  "connect_timeout",
]);

function isLoopbackIpv4(host: string): boolean {
  return isIP(host) === 4 && /^127(?:\.\d{1,3}){3}$/.test(host);
}

export function describeDemoDatabaseTarget(
  databaseUrl: string,
): DemoDatabaseTarget {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    fail("DATABASE_URL is not a valid database URL.");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    fail("DATABASE_URL must be a PostgreSQL URL.");
  }
  for (const [key] of url.searchParams) {
    if (!SAFE_CONNECTION_PARAMS.has(key.toLowerCase())) {
      fail(
        `Refusing database URL query parameter "${key}"; it could redirect the local target.`,
      );
    }
  }

  // pg-connection-string is what the Prisma pg adapter actually uses. Parse
  // the effective connection config instead of trusting URL fields alone.
  const parsed = parsePostgresConnectionString(databaseUrl);
  const host = (parsed.host ?? url.hostname).trim().toLowerCase();
  const database = decodeURIComponent(
    parsed.database ?? url.pathname.replace(/^\//, ""),
  );
  if (!host || !database) {
    fail("DATABASE_URL must include a host and database.");
  }

  const isLocal =
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]" ||
    isLoopbackIpv4(host);
  const isProduction =
    /prod/i.test(database) ||
    /prod/i.test(host) ||
    process.env.NODE_ENV === "production";

  return { host, database, isLocal, isProduction };
}

export function assertLocalDemoTarget(target: DemoDatabaseTarget) {
  if (target.isProduction) {
    fail(
      `Refusing the production-looking target ${target.host}/${target.database}.`,
    );
  }
  if (!target.isLocal) {
    fail(
      `Refusing the non-local target ${target.host}/${target.database}; only a local loopback database is allowed.`,
    );
  }
}

export function rupeesFromCrore(crore: number): bigint {
  return BigInt(Math.round(crore * 10_000_000));
}

export type DemoAmounts = {
  claimed: bigint;
  approved: bigint;
  rejected: bigint;
  settled: bigint;
};

export function demoAmounts(plan: DemoPlan): DemoAmounts {
  const claimed = rupeesFromCrore(plan.claimedCrore);
  const approved = rupeesFromCrore(plan.claimedCrore * plan.approvedRatio);
  const rejected =
    plan.statusName === "Rejected/Closed" ? claimed - approved : 0n;
  const settled = minBigInt(
    rupeesFromCrore(plan.claimedCrore * plan.settledRatio),
    approved,
  );
  return { claimed, approved, rejected, settled };
}

export function buildDemoPlan(project: DemoProject, index: number): DemoPlan {
  const claim = DEMO_CLAIMS[index % DEMO_CLAIMS.length];
  const status = DEMO_STATUSES[index % DEMO_STATUSES.length];
  const owner = PROJECT_MANAGER_ACCOUNTS.find((account) =>
    account.projectCodes.includes(project.code),
  );
  if (!owner) {
    fail(`No Project Manager assignment for project ${project.code}.`);
  }

  const partyPair = DEMO_PARTY_PAIRS[index % DEMO_PARTY_PAIRS.length];
  const ageingDays = DEMO_AGEING_DAYS[index % DEMO_AGEING_DAYS.length];
  const approvedRatio =
    status.name === "Rejected/Closed" || status.name === "Withdrawn/Closed"
      ? 0
      : DEMO_APPROVED_RATIOS[index % DEMO_APPROVED_RATIOS.length];
  const settledRatio =
    approvedRatio === 0
      ? 0
      : status.name === "Settled/Closed"
        ? approvedRatio
        : Math.min(
            approvedRatio,
            DEMO_SETTLED_RATIOS[index % DEMO_SETTLED_RATIOS.length],
          );

  return {
    projectCode: project.code,
    projectName: project.name,
    entityCode: project.entityCode,
    ownerUsername: owner.username,
    subject: `[DEMO] ${claim.subject}`,
    claimTypeCode: claim.claimTypeCode,
    statusName: status.name,
    statusCategory: status.category,
    priority: DEMO_PRIORITIES[index % DEMO_PRIORITIES.length],
    claimedCrore: DEMO_CLAIMED_CRORE[index % DEMO_CLAIMED_CRORE.length],
    approvedRatio,
    settledRatio,
    ageingDays,
    dueAfterDays:
      DEMO_DUE_AFTER_DAYS[index % DEMO_DUE_AFTER_DAYS.length] ?? null,
    closedOffsetDays:
      status.category === "CLOSED"
        ? Math.max(1, Math.floor(ageingDays * 0.35))
        : null,
    raisedBy: partyPair[0],
    raisedAgainst: partyPair[1],
    remarks: `${DEMO_MARKER} - generated demo data for local UI walkthroughs only; not a real claim.`,
  };
}

export function buildDemoPlans(projects: readonly DemoProject[]): DemoPlan[] {
  return projects.map((project, index) => buildDemoPlan(project, index));
}

export function demoMatterNumber(
  plan: DemoPlan,
  existingNumbers: readonly string[],
  year: number,
): string {
  const prefix = matterNumberPrefix(plan.projectCode, year);
  return formatMatterNumber(
    plan.projectCode,
    year,
    nextMatterSequence(prefix, existingNumbers),
  );
}

function startOfTodayUtc(): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function minDate(left: Date, right: Date): Date {
  return left < right ? left : right;
}

function ageingStartFor(ageingDays: number, today: Date): Date {
  const candidate = addDays(today, -ageingDays);
  const startOfYear = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
  return candidate < startOfYear ? startOfYear : candidate;
}

function formatDate(date: Date | null): string {
  return date ? date.toISOString().slice(0, 10) : "-";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function readProtectedCounts(
  tx: Prisma.TransactionClient,
): Promise<ProtectedCounts> {
  const [
    users,
    projects,
    entities,
    userScopeGrants,
    roles,
    sessions,
    statuses,
    claimTypes,
    parties,
    documentTypes,
    ageingBuckets,
    statusTransitions,
    settings,
    workflowConfigVersions,
    workflowInstances,
    workflowTokens,
    workflowStageDecisions,
    workflowRoutingEvents,
    workflowApprovals,
    workflowApprovalTargets,
    workflowConditions,
    customRoles,
    departments,
    correspondence,
    correspondenceReferences,
    documents,
    amountRevisions,
    workflowEvents,
    auditEvents,
  ] = await Promise.all([
    tx.user.count(),
    tx.project.count(),
    tx.entity.count(),
    tx.userScopeGrant.count(),
    tx.role.count(),
    tx.session.count(),
    tx.status.count(),
    tx.claimType.count(),
    tx.party.count(),
    tx.documentType.count(),
    tx.ageingBucket.count(),
    tx.statusTransition.count(),
    tx.setting.count(),
    tx.workflowConfigVersion.count(),
    tx.workflowInstance.count(),
    tx.workflowToken.count(),
    tx.workflowStageDecision.count(),
    tx.workflowRoutingEvent.count(),
    tx.workflowApproval.count(),
    tx.workflowApprovalTarget.count(),
    tx.workflowCondition.count(),
    tx.customRole.count(),
    tx.department.count(),
    tx.correspondence.count(),
    tx.correspondenceReference.count(),
    tx.document.count(),
    tx.amountRevision.count(),
    tx.workflowEvent.count(),
    tx.auditEvent.count(),
  ]);

  return {
    users,
    projects,
    entities,
    userScopeGrants,
    roles,
    sessions,
    statuses,
    claimTypes,
    parties,
    documentTypes,
    ageingBuckets,
    statusTransitions,
    settings,
    workflowConfigVersions,
    workflowInstances,
    workflowTokens,
    workflowStageDecisions,
    workflowRoutingEvents,
    workflowApprovals,
    workflowApprovalTargets,
    workflowConditions,
    customRoles,
    departments,
    correspondence,
    correspondenceReferences,
    documents,
    amountRevisions,
    workflowEvents,
    auditEvents,
  };
}

function assertProtectedCountsUnchanged(
  before: ProtectedCounts,
  after: ProtectedCounts,
) {
  for (const [table, count] of Object.entries(before)) {
    if (after[table] !== count) {
      fail(
        `${PROTECTED_TABLES_MESSAGE} ${table}: ${count} -> ${after[table]}.`,
      );
    }
  }
}

async function loadOperations(
  tx: Prisma.TransactionClient,
  year: number,
): Promise<{
  operations: DemoOperation[];
  existingDemoCount: number;
  managerUsernames: string[];
  hoUserId: string;
}> {
  const projects = await tx.project.findMany({
    where: { code: { in: [...STANDARD_PROJECT_CODES] } },
    select: {
      id: true,
      code: true,
      name: true,
      entityId: true,
      entity: { select: { code: true } },
    },
    orderBy: { code: "asc" },
  });

  const missingProjects = STANDARD_PROJECT_CODES.filter(
    (code) => !projects.some((project) => project.code === code),
  );
  if (missingProjects.length > 0) {
    fail(`Missing standard project codes: ${missingProjects.join(", ")}.`);
  }
  if (projects.length !== STANDARD_PROJECT_CODES.length) {
    fail(
      `Expected ${STANDARD_PROJECT_CODES.length} standard projects, found ${projects.length}.`,
    );
  }

  const managerUsernames = [
    ...new Set(PROJECT_MANAGER_ACCOUNTS.map((account) => account.username)),
  ];
  const users = await tx.user.findMany({
    where: { username: { in: [...managerUsernames, HO_USERNAME] } },
    select: {
      id: true,
      username: true,
      isActive: true,
      role: { select: { key: true } },
    },
  });
  const userByUsername = new Map(users.map((user) => [user.username, user]));

  for (const username of managerUsernames) {
    const user = userByUsername.get(username);
    if (!user) fail(`Missing Project Manager account ${username}.`);
    if (!user.isActive || user.role.key !== "PROJECT_MANAGER") {
      fail(`${username} is not an active PROJECT_MANAGER.`);
    }
  }
  const hoUser = userByUsername.get(HO_USERNAME);
  if (!hoUser) fail(`Missing HO account ${HO_USERNAME}.`);
  if (!hoUser.isActive || hoUser.role.key !== "HO_USER") {
    fail(`${HO_USERNAME} is not an active HO_USER.`);
  }

  const plans = buildDemoPlans(
    projects.map((project) => ({
      code: project.code,
      name: project.name,
      entityCode: project.entity.code,
    })),
  );

  const statuses = await tx.status.findMany({
    where: {
      name: { in: [...new Set(plans.map((plan) => plan.statusName))] },
      isActive: true,
    },
    select: { id: true, name: true, category: true },
  });
  const statusByName = new Map(statuses.map((status) => [status.name, status]));

  const claimTypes = await tx.claimType.findMany({
    where: {
      code: { in: [...new Set(plans.map((plan) => plan.claimTypeCode))] },
      isActive: true,
    },
    select: { id: true, code: true },
  });
  const claimTypeByCode = new Map(
    claimTypes.map((claimType) => [claimType.code, claimType]),
  );

  const parties = await tx.party.findMany({
    where: {
      name: {
        in: [
          ...new Set(
            plans.flatMap((plan) => [plan.raisedBy, plan.raisedAgainst]),
          ),
        ],
      },
      isActive: true,
    },
    select: { id: true, name: true },
  });
  const partyByName = new Map(parties.map((party) => [party.name, party]));

  const projectIds = projects.map((project) => project.id);
  const existingDemo = await tx.matter.findMany({
    where: {
      projectId: { in: projectIds },
      OR: [
        { remarks: { contains: DEMO_MARKER } },
        { subject: { startsWith: "[DEMO] " } },
      ],
    },
    select: {
      id: true,
      projectId: true,
      number: true,
      subject: true,
      remarks: true,
    },
  });
  // Idempotency key: the marker in remarks plus the [DEMO] subject prefix.
  // Existing rows keep their original number; new rows take the next sequence
  // for that project and year.
  const existingByProject = indexExistingDemoClaims(existingDemo, projectIds);

  const allNumbers = (
    await tx.matter.findMany({ select: { number: true } })
  ).map((matter) => matter.number);

  const operations: DemoOperation[] = [];
  for (const plan of plans) {
    const project = projects.find(
      (candidate) => candidate.code === plan.projectCode,
    );
    if (!project) fail(`Missing project row for ${plan.projectCode}.`);

    const owner = userByUsername.get(plan.ownerUsername);
    if (!owner) fail(`Missing owner ${plan.ownerUsername}.`);
    const status = statusByName.get(plan.statusName);
    if (!status) fail(`Missing active status ${plan.statusName}.`);
    if (status.category !== plan.statusCategory) {
      fail(
        `Status ${plan.statusName} has category ${status.category}, expected ${plan.statusCategory}.`,
      );
    }
    const claimType = claimTypeByCode.get(plan.claimTypeCode);
    if (!claimType) fail(`Missing active claim type ${plan.claimTypeCode}.`);
    const raisedBy = partyByName.get(plan.raisedBy);
    if (!raisedBy) fail(`Missing active party ${plan.raisedBy}.`);
    const raisedAgainst = partyByName.get(plan.raisedAgainst);
    if (!raisedAgainst) fail(`Missing active party ${plan.raisedAgainst}.`);

    const existing = existingByProject.get(project.id);
    const number = existing?.number ?? demoMatterNumber(plan, allNumbers, year);
    if (!existing) allNumbers.push(number);
    operations.push({
      plan,
      project: {
        id: project.id,
        code: project.code,
        name: project.name,
        entityId: project.entityId,
        entityCode: project.entity.code,
      },
      ownerUserId: owner.id,
      ownerUsername: owner.username,
      hoUserId: hoUser.id,
      statusId: status.id,
      claimTypeId: claimType.id,
      raisedById: raisedBy.id,
      raisedAgainstId: raisedAgainst.id,
      action: existing ? "update" : "create",
      matterId: existing?.id,
      number,
    });
  }

  if (
    new Set(operations.map((operation) => operation.number)).size !==
    operations.length
  ) {
    fail(
      "Duplicate demo matter numbers were allocated; aborting before writing.",
    );
  }

  return {
    operations,
    existingDemoCount: existingByProject.size,
    managerUsernames,
    hoUserId: hoUser.id,
  };
}

function printPreview(
  target: DemoDatabaseTarget,
  execute: boolean,
  operations: readonly DemoOperation[],
  existingDemoCount: number,
  today: Date,
) {
  const creates = operations.filter(
    (operation) => operation.action === "create",
  ).length;
  const updates = operations.length - creates;
  const open = operations.filter(
    (operation) => operation.plan.statusCategory === "OPEN",
  ).length;
  const statusCounts = new Map<string, number>();
  const claimTypeCounts = new Map<string, number>();
  for (const operation of operations) {
    statusCounts.set(
      operation.plan.statusName,
      (statusCounts.get(operation.plan.statusName) ?? 0) + 1,
    );
    claimTypeCounts.set(
      operation.plan.claimTypeCode,
      (claimTypeCounts.get(operation.plan.claimTypeCode) ?? 0) + 1,
    );
  }

  console.log(
    `[seed:demo-claims] Target ${target.host}/${target.database} (local). Mode: ${execute ? "execute" : "dry-run"}.`,
  );
  console.log(
    `[seed:demo-claims] ${DEMO_MARKER}: ${operations.length} demo claims (${existingDemoCount} existing, ${creates} create, ${updates} update), ${open} OPEN / ${operations.length - open} CLOSED.`,
  );
  console.log(
    `[seed:demo-claims] Statuses: ${[...statusCounts.entries()]
      .map(([name, count]) => `${name}=${count}`)
      .join(", ")}.`,
  );
  console.log(
    `[seed:demo-claims] Claim types: ${[...claimTypeCounts.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([code, count]) => `${code}=${count}`)
      .join(", ")}.`,
  );

  console.log(
    "[seed:demo-claims] Assignments (project entity owner status type priority amount ageing due number action):",
  );
  for (const operation of operations) {
    const { plan, project } = operation;
    const dueDate =
      plan.dueAfterDays === null
        ? null
        : addDays(ageingStartFor(plan.ageingDays, today), plan.dueAfterDays);
    console.log(
      [
        project.code.padEnd(6),
        project.entityCode.padEnd(14),
        operation.ownerUsername.padEnd(24),
        plan.statusName.padEnd(22),
        plan.claimTypeCode.padEnd(17),
        plan.priority.padEnd(8),
        `${plan.claimedCrore.toFixed(2).padStart(6)} cr`,
        `${String(plan.ageingDays).padStart(3)}d`,
        formatDate(dueDate).padEnd(10),
        operation.number.padEnd(20),
        operation.action,
      ].join(" "),
    );
  }
}

function buildMatterData(operation: DemoOperation, today: Date) {
  const { plan } = operation;
  const ageingStartDate = ageingStartFor(plan.ageingDays, today);
  const dueDate =
    plan.dueAfterDays === null
      ? null
      : addDays(ageingStartDate, plan.dueAfterDays);
  const closedAt =
    plan.closedOffsetDays === null
      ? null
      : minDate(addDays(ageingStartDate, plan.closedOffsetDays), today);
  const { claimed, approved, rejected, settled } = demoAmounts(plan);

  return {
    projectId: operation.project.id,
    entityId: operation.project.entityId,
    claimTypeId: operation.claimTypeId,
    subject: plan.subject,
    description: `DEMO DATA - local walkthrough claim for ${plan.projectName} (${plan.projectCode}, ${plan.entityCode}). ${plan.subject.replace(/^\[DEMO\] /, "")}.`,
    remarks: plan.remarks,
    priority: plan.priority,
    raisedById: operation.raisedById,
    raisedAgainstId: operation.raisedAgainstId,
    ownerUserId: operation.ownerUserId,
    hoHandlerUserId: operation.hoUserId,
    dueDate,
    statusId: operation.statusId,
    ageingStartDate,
    closedAt,
    initialClaimedAmount: claimed,
    currentClaimedAmount: claimed,
    approvedAmount: approved,
    rejectedAmount: rejected,
    settledAmount: settled,
    updatedBy: operation.ownerUserId,
    updatedAt: new Date(),
  };
}

function minBigInt(left: bigint, right: bigint): bigint {
  return left < right ? left : right;
}

async function applyOperations(
  tx: Prisma.TransactionClient,
  operations: readonly DemoOperation[],
  today: Date,
) {
  for (const operation of operations) {
    const data = buildMatterData(operation, today);
    if (operation.action === "update") {
      if (!operation.matterId) fail("Missing matter id for an update.");
      const updateData: Partial<typeof data> = { ...data };
      // The app treats the initial claimed amount as set-once.
      delete updateData.initialClaimedAmount;
      await tx.matter.update({
        where: { id: operation.matterId },
        data: updateData,
      });
    } else {
      await tx.matter.create({
        data: {
          number: operation.number,
          ...data,
          createdBy: operation.ownerUserId,
          createdAt: data.ageingStartDate,
        },
      });
    }
  }
}

async function verifyDemoClaims(
  tx: Prisma.TransactionClient,
  operations: readonly DemoOperation[],
  managerUsernames: readonly string[],
  hoUserId: string,
) {
  const rows = await tx.matter.findMany({
    where: {
      projectId: { in: operations.map((operation) => operation.project.id) },
      OR: [
        { remarks: { contains: DEMO_MARKER } },
        { subject: { startsWith: "[DEMO] " } },
      ],
    },
    select: {
      id: true,
      number: true,
      projectId: true,
      entityId: true,
      subject: true,
      remarks: true,
      ownerUserId: true,
      hoHandlerUserId: true,
      closedAt: true,
      status: { select: { name: true, category: true } },
    },
  });
  if (rows.length !== operations.length) {
    fail(
      `Expected ${operations.length} ${DEMO_MARKER} claims, found ${rows.length}.`,
    );
  }

  const rowByProject = new Map(rows.map((row) => [row.projectId, row]));
  const numbers = new Set<string>();
  for (const operation of operations) {
    const row = rowByProject.get(operation.project.id);
    if (!row) {
      fail(`Missing demo claim for project ${operation.project.code}.`);
    }
    if (row.ownerUserId !== operation.ownerUserId) {
      fail(`Demo claim ${row.number} is not owned by its Project Manager.`);
    }
    if (row.hoHandlerUserId !== hoUserId) {
      fail(`Demo claim ${row.number} is not handled by ${HO_USERNAME}.`);
    }
    if (row.entityId !== operation.project.entityId) {
      fail(`Demo claim ${row.number} has the wrong entity.`);
    }
    if (row.status.name !== operation.plan.statusName) {
      fail(`Demo claim ${row.number} has the wrong status.`);
    }
    if (row.status.category !== operation.plan.statusCategory) {
      fail(`Demo claim ${row.number} has the wrong status category.`);
    }
    const shouldBeClosed = operation.plan.statusCategory === "CLOSED";
    if (Boolean(row.closedAt) !== shouldBeClosed) {
      fail(`Demo claim ${row.number} has an invalid closedAt.`);
    }
    if (!row.subject.startsWith("[DEMO] ")) {
      fail(`Demo claim ${row.number} is not marked in its subject.`);
    }
    if (!row.remarks?.includes(DEMO_MARKER)) {
      fail(`Demo claim ${row.number} is not marked in its remarks.`);
    }
    if (
      !new RegExp(
        `^${escapeRegExp(operation.project.code)}-\\d{4}-\\d{3,}$`,
      ).test(row.number)
    ) {
      fail(`Demo claim ${row.number} has an invalid matter number.`);
    }
    if (numbers.has(row.number)) {
      fail(`Duplicate demo claim number ${row.number}.`);
    }
    numbers.add(row.number);
  }

  const accessUsers = await tx.user.findMany({
    where: { username: { in: [...managerUsernames, HO_USERNAME] } },
    select: {
      username: true,
      role: {
        select: {
          key: true,
          permissions: { select: { action: true } },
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
  const accessByUsername = new Map(
    accessUsers.map((user) => [user.username, user]),
  );
  const demoWhere: Prisma.MatterWhereInput = {
    remarks: { contains: DEMO_MARKER },
  };

  for (const operation of operations) {
    const owner = accessByUsername.get(operation.ownerUsername);
    if (!owner) fail(`Missing access row for ${operation.ownerUsername}.`);
    if (
      !can(owner as AuthorizationUser, "view", {
        entityId: operation.project.entityId,
        projectId: operation.project.id,
        claimTypeId: operation.claimTypeId,
      })
    ) {
      fail(
        `${operation.ownerUsername} cannot view its own demo claim ${operation.number}.`,
      );
    }
  }

  const projectManagerCounts: { username: string; count: number }[] = [];
  for (const username of managerUsernames) {
    const user = accessByUsername.get(username);
    if (!user) fail(`Missing access row for ${username}.`);
    const where = scopeWhere(user as AuthorizationUser, "view");
    const count = await tx.matter.count({
      where: { AND: [where, demoWhere] },
    });
    if (count < 1) {
      fail(
        `${username} cannot see any demo claim through project-scope authorization.`,
      );
    }
    projectManagerCounts.push({ username, count });
  }

  const hoUser = accessByUsername.get(HO_USERNAME);
  if (!hoUser) fail(`Missing access row for ${HO_USERNAME}.`);
  const hoCount = await tx.matter.count({
    where: {
      AND: [scopeWhere(hoUser as AuthorizationUser, "view"), demoWhere],
    },
  });
  if (hoCount !== operations.length) {
    fail(
      `${HO_USERNAME} can see ${hoCount}/${operations.length} demo claims through authorization.`,
    );
  }

  return { projectManagerCounts, hoCount };
}

async function run() {
  const args = parseDemoArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: npm run seed:demo-claims [-- --execute]\n\nDry-run is the default. --execute writes to a local PostgreSQL database only.",
    );
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl?.trim()) {
    fail("DATABASE_URL must be set before seeding demo claims.");
  }
  const target = describeDemoDatabaseTarget(databaseUrl);
  assertLocalDemoTarget(target);

  const today = startOfTodayUtc();
  const year = today.getUTCFullYear();
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });

  try {
    await db.$transaction(
      async (tx) => {
        const { operations, existingDemoCount, managerUsernames, hoUserId } =
          await loadOperations(tx, year);
        printPreview(
          target,
          args.execute,
          operations,
          existingDemoCount,
          today,
        );

        if (!args.execute) {
          console.log(
            "[seed:demo-claims] Dry-run only. Re-run with --execute to write these demo claims.",
          );
          return;
        }

        const before = await readProtectedCounts(tx);
        const beforeMatters = await tx.matter.count();
        await applyOperations(tx, operations, today);

        const after = await readProtectedCounts(tx);
        assertProtectedCountsUnchanged(before, after);
        const created = operations.filter(
          (operation) => operation.action === "create",
        ).length;
        const afterMatters = await tx.matter.count();
        if (afterMatters !== beforeMatters + created) {
          fail(
            `Matter count changed unexpectedly: ${beforeMatters} -> ${afterMatters}, expected ${beforeMatters + created}.`,
          );
        }

        const verification = await verifyDemoClaims(
          tx,
          operations,
          managerUsernames,
          hoUserId,
        );

        console.log(
          `[seed:demo-claims] Verified ${operations.length} demo claims; users=${after.users}, projects=${after.projects}, grants=${after.userScopeGrants} unchanged.`,
        );
        console.log(
          `[seed:demo-claims] Authorization: ${verification.projectManagerCounts.length} Project Manager scopes visible (min ${Math.min(
            ...verification.projectManagerCounts.map((entry) => entry.count),
          )} claim(s)); ${HO_USERNAME} sees ${verification.hoCount}/${operations.length}.`,
        );
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  } finally {
    await db.$disconnect();
  }
}

function isMainModule() {
  const entry = process.argv[1];
  return (
    Boolean(entry) &&
    pathToFileURL(path.resolve(entry)).href === import.meta.url
  );
}

if (isMainModule()) {
  run().catch((error: unknown) => {
    console.error(`[seed:demo-claims] ${sanitizeErrorMessage(error)}`);
    process.exitCode = 1;
  });
}
