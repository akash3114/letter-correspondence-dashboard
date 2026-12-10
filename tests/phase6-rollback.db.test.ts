import { execFileSync, spawnSync } from "node:child_process";
import { readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Client as PgClient } from "pg";
import { afterAll, expect, test } from "vitest";
import { hashPassword } from "@/lib/auth/password";

const { Client } = pg;

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = join(REPO_ROOT, "prisma", "migrations");
const PHASE6_MIGRATION = "20261207120000_phase6_better_auth";
const PHASE6_SQL = join(MIGRATIONS_DIR, PHASE6_MIGRATION, "migration.sql");
const POST_PHASE6_MIGRATIONS = [
  "20261210120000_entra_sso",
  "20261210130000_entra_session_binding",
];
const ROLLBACK_SQL = join(
  REPO_ROOT,
  "docs",
  "migrations",
  "phase6-better-auth-rollback.sql",
);
const ENTRA_ROLLBACK_SQL = join(
  REPO_ROOT,
  "docs",
  "migrations",
  "entra-sso-rollback.sql",
);
const APPLY_SQL = join(REPO_ROOT, "scripts", "apply-sql.mjs");

const USERNAME = "phase6-rollback";
const PASSWORD = "correct horse battery staple";
const USER_ID = "10000000-0000-4000-8000-000000000001";
const ROLE_ID = "10000000-0000-4000-8000-000000000002";
const ENTITY_ID = "10000000-0000-4000-8000-000000000003";
const PROJECT_ID = "10000000-0000-4000-8000-000000000004";
const CLAIM_TYPE_ID = "10000000-0000-4000-8000-000000000005";
const RAISED_BY_ID = "10000000-0000-4000-8000-000000000006";
const RAISED_AGAINST_ID = "10000000-0000-4000-8000-000000000007";
const STATUS_ID = "10000000-0000-4000-8000-000000000008";
const SESSION_ID = "10000000-0000-4000-8000-000000000009";
const GRANT_ID = "10000000-0000-4000-8000-000000000010";
const AUDIT_ID = "10000000-0000-4000-8000-000000000011";
const MATTER_ID = "10000000-0000-4000-8000-000000000012";
const WORKFLOW_EVENT_ID = "10000000-0000-4000-8000-000000000013";

const EXISTING_USER_FOREIGN_KEYS = [
  "UserScopeGrant_userId_fkey",
  "Session_userId_fkey",
  "Matter_ownerUserId_fkey",
  "Matter_hoHandlerUserId_fkey",
  "Matter_createdBy_fkey",
  "Matter_updatedBy_fkey",
  "Correspondence_createdBy_fkey",
  "Document_uploadedBy_fkey",
  "AmountRevision_userId_fkey",
  "WorkflowEvent_userId_fkey",
  "AuditEvent_userId_fkey",
  "WorkflowConfigVersion_createdBy_fkey",
  "WorkflowConfigVersion_publishedBy_fkey",
  "WorkflowApprovalTarget_userId_fkey",
  "WorkflowApproval_userId_fkey",
  "WorkflowStageDecision_userId_fkey",
  "WorkflowRoutingEvent_userId_fkey",
].sort();

type UserSnapshot = {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  passwordHash: string;
  roleId: string;
  isActive: boolean;
  mustChangePassword: boolean;
};

type MatterSnapshot = {
  id: string;
  number: string;
  subject: string;
  statusId: string;
  initialClaimedAmount: string;
  currentClaimedAmount: string;
  updatedBy: string;
  version: number;
};

type HistorySnapshot = {
  id: string;
  matterId: string;
  actionKey: string;
  userId: string;
  at: string;
};

type GrantSnapshot = {
  id: string;
  userId: string;
  effect: string;
  actions: string[];
};

type AuditSnapshot = {
  id: string;
  userId: string;
  action: string;
  entityType: string;
};

type OldLoginEvidence = {
  loginOk: boolean;
  sessionIdIsUuid: boolean;
  sessionUserId: string | null;
  currentUserId: string | null;
  providerTokenRejected: boolean;
};

let baselineWorktree: string | null = null;
let createdBaselineWorktree = false;
let throwawayDatabase: string | null = null;
let testDatabaseUrl: string | null = null;
let prismaDb: { $disconnect: () => Promise<void> } | null = null;

/**
 * Same guard as scripts/test-db-deploy.mjs: loopback only, test-only name,
 * never the restricted application role. This test never reads DATABASE_URL
 * from `.env`; only TEST_DATABASE_URL may select the disposable server.
 */
function guardedTestDatabaseUrl(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) {
    throw new Error(
      "TEST_DATABASE_URL is required; point it at the disposable db-test database.",
    );
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Refusing TEST_DATABASE_URL: not a valid URL.");
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("Refusing TEST_DATABASE_URL: expected a postgres URL.");
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new Error(
      `Refusing TEST_DATABASE_URL: host "${host}" is not loopback.`,
    );
  }

  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!database.toLowerCase().includes("test")) {
    throw new Error(
      `Refusing TEST_DATABASE_URL: database "${database}" is not a test database.`,
    );
  }

  if (decodeURIComponent(url.username).toLowerCase() === "letters_app") {
    throw new Error(
      "Refusing TEST_DATABASE_URL: letters_app must never be used for tests.",
    );
  }

  return value;
}

function withDatabase(connectionString: string, database: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

function quoteIdentifier(value: string): string {
  if (!/^[a-z0-9_]+$/i.test(value)) {
    throw new Error(`Unsafe database identifier: ${value}`);
  }
  return `"${value}"`;
}

async function withMaintenanceClient<T>(
  connectionString: string,
  run: (client: PgClient) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString: withDatabase(connectionString, "postgres"),
  });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function createThrowawayDatabase(baseUrl: string): Promise<string> {
  const database = `letters_phase6_rollback_test_${Date.now()}_${randomUUID()
    .replaceAll("-", "")
    .slice(0, 8)}`;
  const quoted = quoteIdentifier(database);
  await withMaintenanceClient(baseUrl, async (client) => {
    await client.query(`CREATE DATABASE ${quoted}`);
  });
  return database;
}

async function dropThrowawayDatabase(
  baseUrl: string,
  database: string,
): Promise<void> {
  const quoted = quoteIdentifier(database);
  await withMaintenanceClient(baseUrl, async (client) => {
    await client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [database],
    );
    await client.query(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`);
  });
}

async function migrationDirectories(): Promise<string[]> {
  const entries = await readdir(MIGRATIONS_DIR, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

async function applySqlFile(client: PgClient, path: string): Promise<void> {
  const sql = await readFile(path, "utf8");
  await client.query("BEGIN");
  try {
    await client.query(sql);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function userForeignKeys(client: PgClient): Promise<string[]> {
  const result = await client.query(
    `SELECT conname
     FROM pg_constraint
     WHERE contype = 'f' AND confrelid = '"User"'::regclass`,
  );
  return result.rows.map((row: { conname: string }) => row.conname).sort();
}

async function columnNames(client: PgClient, table: string): Promise<string[]> {
  const result = await client.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY column_name`,
    [table],
  );
  return result.rows.map(
    (row: { column_name: string }) => row.column_name as string,
  );
}

async function tableExists(client: PgClient, table: string): Promise<boolean> {
  const result = await client.query(`SELECT to_regclass($1) AS name`, [
    `public."${table}"`,
  ]);
  return result.rows[0]?.name !== null;
}

async function insertLegacyFixtures(
  client: PgClient,
  passwordHash: string,
): Promise<void> {
  await client.query(
    `INSERT INTO "Role" ("id", "key", "name")
     VALUES ($1, 'HO_USER', 'HO User')`,
    [ROLE_ID],
  );
  await client.query(
    `INSERT INTO "Entity" ("id", "code", "name")
     VALUES ($1, 'ROLLBACK-ENTITY', 'Rollback Entity')`,
    [ENTITY_ID],
  );
  await client.query(
    `INSERT INTO "Project" ("id", "entityId", "code", "name")
     VALUES ($1, $2, 'ROLLBACK-PROJECT', 'Rollback Project')`,
    [PROJECT_ID, ENTITY_ID],
  );
  await client.query(
    `INSERT INTO "ClaimType" ("id", "code", "name")
     VALUES ($1, 'ROLLBACK-CLAIM', 'Rollback Claim')`,
    [CLAIM_TYPE_ID],
  );
  await client.query(
    `INSERT INTO "Party" ("id", "name", "kind") VALUES
       ($1, 'Rollback SPV', 'SPV'),
       ($2, 'Rollback NHAI', 'NHAI')`,
    [RAISED_BY_ID, RAISED_AGAINST_ID],
  );
  await client.query(
    `INSERT INTO "Status" ("id", "name", "category", "isInitial")
     VALUES ($1, 'Rollback Open', 'OPEN', true)`,
    [STATUS_ID],
  );
  await client.query(
    `INSERT INTO "User"
       ("id", "username", "passwordHash", "displayName", "email", "roleId",
        "isActive", "mustChangePassword")
     VALUES ($1, $2, $3, 'Rollback User', 'rollback@example.test', $4, true, false)`,
    [USER_ID, USERNAME, passwordHash, ROLE_ID],
  );
  await client.query(
    `INSERT INTO "Session" ("id", "userId", "expiresAt", "lastSeenAt")
     VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '1 day', CURRENT_TIMESTAMP)`,
    [SESSION_ID, USER_ID],
  );
  await client.query(
    `INSERT INTO "UserScopeGrant" ("id", "userId", "effect", "entityId", "actions")
     VALUES ($1, $2, 'ALLOW', $3, ARRAY['view']::"Action"[])`,
    [GRANT_ID, USER_ID, ENTITY_ID],
  );
  await client.query(
    `INSERT INTO "AuditEvent" ("id", "userId", "action", "entityType", "entityId")
     VALUES ($1, $2, 'fixture.seeded', 'User', $3)`,
    [AUDIT_ID, USER_ID, USER_ID],
  );
  await client.query(
    `INSERT INTO "Matter"
       ("id", "number", "projectId", "entityId", "claimTypeId", "subject",
        "raisedById", "raisedAgainstId", "ownerUserId", "statusId",
        "ageingStartDate", "initialClaimedAmount", "currentClaimedAmount",
        "createdBy", "updatedBy")
     VALUES
       ($1, 'ROLLBACK/2026/001', $2, $3, $4, 'Rollback fixture matter',
        $5, $6, $7, $8, CURRENT_DATE, 125000, 125000, $7, $7)`,
    [
      MATTER_ID,
      PROJECT_ID,
      ENTITY_ID,
      CLAIM_TYPE_ID,
      RAISED_BY_ID,
      RAISED_AGAINST_ID,
      USER_ID,
      STATUS_ID,
    ],
  );
  await client.query(
    `INSERT INTO "WorkflowEvent"
       ("id", "matterId", "fromStatusId", "toStatusId", "actionKey", "userId",
        "fromStatusName", "toStatusName")
     VALUES ($1, $2, $3, $3, 'create', $4, 'Rollback Open', 'Rollback Open')`,
    [WORKFLOW_EVENT_ID, MATTER_ID, STATUS_ID, USER_ID],
  );
}

async function readSnapshots(client: PgClient) {
  const user = (
    await client.query(
      `SELECT "id", "username", "displayName", "email", "passwordHash",
              "roleId", "isActive", "mustChangePassword"
       FROM "User" WHERE "id" = $1`,
      [USER_ID],
    )
  ).rows[0] as UserSnapshot;
  const matter = (
    await client.query(
      `SELECT "id", "number", "subject", "statusId",
              "initialClaimedAmount"::text AS "initialClaimedAmount",
              "currentClaimedAmount"::text AS "currentClaimedAmount",
              "updatedBy", "version"
       FROM "Matter" WHERE "id" = $1`,
      [MATTER_ID],
    )
  ).rows[0] as MatterSnapshot;
  const history = (
    await client.query(
      `SELECT "id", "matterId", "actionKey"::text AS "actionKey", "userId",
              "at"::text AS "at"
       FROM "WorkflowEvent" WHERE "id" = $1`,
      [WORKFLOW_EVENT_ID],
    )
  ).rows[0] as HistorySnapshot;
  const grant = (
    await client.query(
      `SELECT "id", "userId", "effect"::text AS "effect", "actions"::text[] AS "actions"
       FROM "UserScopeGrant" WHERE "id" = $1`,
      [GRANT_ID],
    )
  ).rows[0] as GrantSnapshot;
  const audit = (
    await client.query(
      `SELECT "id", "userId", "action", "entityType"
       FROM "AuditEvent" WHERE "id" = $1`,
      [AUDIT_ID],
    )
  ).rows[0] as AuditSnapshot;
  const session = (
    await client.query(
      `SELECT "id", "userId", "expiresAt"::text AS "expiresAt"
       FROM "Session" WHERE "id" = $1`,
      [SESSION_ID],
    )
  ).rows[0] as { id: string; userId: string; expiresAt: string };
  return { user, matter, history, grant, audit, session };
}

async function expectIdentityHistoryUnchanged(
  client: PgClient,
  baseline: Awaited<ReturnType<typeof readSnapshots>>,
) {
  const current = await readSnapshots(client);
  expect(current.user).toEqual(baseline.user);
  expect(current.matter).toEqual(baseline.matter);
  expect(current.history).toEqual(baseline.history);
  expect(current.grant).toEqual(baseline.grant);
  expect(current.audit).toEqual(baseline.audit);
  expect(current.session).toEqual(baseline.session);
  expect(current.user.passwordHash).toBe(baseline.user.passwordHash);
}

async function baselineCommit(): Promise<string> {
  const added = execFileSync(
    "git",
    [
      "-C",
      REPO_ROOT,
      "log",
      "--diff-filter=A",
      "--format=%H",
      "--",
      `prisma/migrations/${PHASE6_MIGRATION}/migration.sql`,
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)[0];
  if (!added) {
    throw new Error(
      "Could not find the commit that added the Phase 6 migration.",
    );
  }
  return execFileSync("git", ["-C", REPO_ROOT, "rev-parse", `${added}^`], {
    encoding: "utf8",
  }).trim();
}

const OLD_LOGIN_PROBE = `import { expect, test, vi } from "vitest";
import { db } from "./support/test-db";

const cookie = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("@/lib/auth/session", () => ({
  readSessionId: async () =>
    cookie.value &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      cookie.value,
    )
      ? cookie.value
      : null,
  setSessionCookie: async (id: string) => {
    cookie.value = id;
  },
  clearSessionCookie: async () => {
    cookie.value = null;
  },
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("test redirect");
  },
}));

const auth = await import("@/lib/auth");

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test("old UUID session login works and a provider token is rejected", async () => {
  const username = process.env.PHASE6_OLD_LOGIN_USERNAME!;
  const password = process.env.PHASE6_OLD_LOGIN_PASSWORD!;
  const userId = process.env.PHASE6_OLD_LOGIN_USER_ID!;
  const providerToken = process.env.PHASE6_PROVIDER_TOKEN!;

  cookie.value = null;
  const result = await auth.login(username, password);
  const sessionId = cookie.value;
  const sessionRow = sessionId
    ? await db.session.findUnique({ where: { id: sessionId } })
    : null;
  const current = await auth.getCurrentUser();

  cookie.value = providerToken;
  const providerOnly = await auth.getCurrentUser();

  console.log(
    "PHASE6_OLD_LOGIN_EVIDENCE " +
      JSON.stringify({
        loginOk: result.ok === true,
        sessionIdIsUuid: Boolean(sessionId && UUID_PATTERN.test(sessionId)),
        sessionUserId: sessionRow?.userId ?? null,
        currentUserId: current?.id ?? null,
        providerTokenRejected: providerOnly === null,
      }),
  );

  expect(result.ok).toBe(true);
  expect(sessionId).toMatch(UUID_PATTERN);
  expect(sessionRow?.userId).toBe(userId);
  expect(current?.id).toBe(userId);
  expect(providerOnly).toBeNull();
  await db.$disconnect();
});
`;

async function prepareBaselineWorktree(commit: string): Promise<string> {
  const existing = process.env.PHASE6_BASELINE_WORKTREE?.trim();
  const worktree =
    existing ||
    join(os.tmpdir(), `phase6-rollback-baseline-${commit.slice(0, 12)}`);

  if (!existsSync(join(worktree, "package.json"))) {
    execFileSync(
      "git",
      ["-C", REPO_ROOT, "worktree", "add", "--detach", worktree, commit],
      { encoding: "utf8" },
    );
    createdBaselineWorktree = !existing;
  }
  baselineWorktree = worktree;

  const modules = join(worktree, "node_modules");
  if (!existsSync(modules)) {
    const { symlinkSync } = await import("node:fs");
    symlinkSync(join(REPO_ROOT, "node_modules"), modules, "junction");
  }

  const prisma7 = join(
    REPO_ROOT,
    "node_modules",
    "@prisma",
    "prisma7",
    "build",
    "prisma7.js",
  );
  const generated = join(worktree, "generated", "prisma", "client.ts");
  if (!existsSync(generated)) {
    const run = spawnSync(
      process.execPath,
      [prisma7, "generate", "--config", "prisma7.config.ts"],
      {
        cwd: worktree,
        env: { ...process.env, DATABASE_URL: testDatabaseUrl ?? "" },
        encoding: "utf8",
      },
    );
    if (run.status !== 0) {
      throw new Error(
        `Could not generate the baseline Prisma client:\n${run.stdout ?? ""}\n${run.stderr ?? ""}`,
      );
    }
  }

  await writeFile(
    join(worktree, "tests", "phase6-old-login.db.test.ts"),
    OLD_LOGIN_PROBE,
  );
  return worktree;
}

function runOldLoginProbe(
  worktree: string,
  providerToken: string,
): OldLoginEvidence {
  const vitest = join(worktree, "node_modules", "vitest", "vitest.mjs");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TEST_DATABASE_URL: testDatabaseUrl ?? "",
    DATABASE_URL: testDatabaseUrl ?? "",
    BETTER_AUTH_SECRET:
      process.env.BETTER_AUTH_SECRET ??
      "test-only-better-auth-secret-000000000000",
    BETTER_AUTH_URL: "http://localhost:3000",
    NODE_ENV: "test",
    PHASE6_OLD_LOGIN_USERNAME: USERNAME,
    PHASE6_OLD_LOGIN_PASSWORD: PASSWORD,
    PHASE6_OLD_LOGIN_USER_ID: USER_ID,
    PHASE6_PROVIDER_TOKEN: providerToken,
  };
  for (const key of [
    "VITEST",
    "VITEST_MODE",
    "VITEST_POOL_ID",
    "VITEST_PROJECT",
    "VITEST_WORKER_ID",
  ]) {
    delete env[key];
  }

  const run = spawnSync(
    process.execPath,
    [
      vitest,
      "run",
      "--project",
      "db",
      "tests/phase6-old-login.db.test.ts",
      "--reporter=verbose",
    ],
    { cwd: worktree, env, encoding: "utf8", timeout: 180_000 },
  );
  if (run.status !== 0) {
    throw new Error(
      `Old-code login probe failed (status ${run.status}):\n${run.stdout ?? ""}\n${run.stderr ?? ""}`,
    );
  }

  const match = /PHASE6_OLD_LOGIN_EVIDENCE (\{[^\n]+\})/.exec(run.stdout ?? "");
  if (!match) {
    throw new Error(
      `Old-code login probe produced no evidence marker:\n${run.stdout ?? ""}\n${run.stderr ?? ""}`,
    );
  }
  return JSON.parse(match[1]) as OldLoginEvidence;
}

async function cleanupBaselineWorktree(): Promise<void> {
  if (!baselineWorktree || !createdBaselineWorktree) return;
  const worktree = baselineWorktree;
  try {
    const modules = join(worktree, "node_modules");
    if (existsSync(modules)) {
      await unlink(modules);
    }
    execFileSync(
      "git",
      ["-C", REPO_ROOT, "worktree", "remove", "--force", worktree],
      { encoding: "utf8" },
    );
  } catch (error) {
    console.error(
      `Could not remove the baseline worktree ${worktree}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  } finally {
    baselineWorktree = null;
  }
}

afterAll(async () => {
  await cleanupBaselineWorktree();
  if (prismaDb) {
    await prismaDb.$disconnect().catch(() => {});
    prismaDb = null;
  }
});

test("the rollback SQL is additive-safe", async () => {
  const sql = await readFile(ROLLBACK_SQL, "utf8");
  expect(sql).not.toMatch(/DROP\s+TABLE\s+(IF\s+EXISTS\s+)?"User"/i);
  expect(sql).not.toMatch(/DROP\s+TABLE\s+(IF\s+EXISTS\s+)?"Session"/i);
  expect(sql).not.toMatch(/DROP\s+COLUMN\s+(IF\s+EXISTS\s+)?"passwordHash"/i);
  expect(sql).toMatch(/DROP\s+TABLE\s+(IF\s+EXISTS\s+)?"Account"/i);
  expect(sql).toMatch(/DROP\s+TABLE\s+(IF\s+EXISTS\s+)?"Verification"/i);
});

test("rehearses forward, rollback and forward without losing identity or history", async () => {
  expect(process.versions.node.split(".")[0]).toBe("24");

  const baseUrl = guardedTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  testDatabaseUrl = baseUrl;
  throwawayDatabase = await createThrowawayDatabase(baseUrl);
  const databaseUrl = withDatabase(baseUrl, throwawayDatabase);
  testDatabaseUrl = databaseUrl;

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    const passwordHash = await hashPassword(PASSWORD);
    const directories = await migrationDirectories();
    const before = directories.filter((name) => name < PHASE6_MIGRATION);
    expect(before.length).toBeGreaterThan(0);
    expect(directories).toContain(PHASE6_MIGRATION);

    for (const name of before) {
      await applySqlFile(client, join(MIGRATIONS_DIR, name, "migration.sql"));
    }

    const preForeignKeys = await userForeignKeys(client);
    expect(preForeignKeys).toEqual(EXISTING_USER_FOREIGN_KEYS);

    await insertLegacyFixtures(client, passwordHash);
    const legacy = await readSnapshots(client);
    expect(legacy.user.passwordHash).toBe(passwordHash);

    // Forward: Phase 6 schema, credential Account and session-token backfill.
    await applySqlFile(client, PHASE6_SQL);
    for (const migration of POST_PHASE6_MIGRATIONS) {
      await applySqlFile(
        client,
        join(MIGRATIONS_DIR, migration, "migration.sql"),
      );
    }

    await expectIdentityHistoryUnchanged(client, legacy);
    const forwardUserColumns = await columnNames(client, "User");
    expect(forwardUserColumns).toEqual(
      expect.arrayContaining([
        "authEmail",
        "emailVerified",
        "image",
        "createdAt",
        "updatedAt",
      ]),
    );
    const forwardSessionColumns = await columnNames(client, "Session");
    expect(forwardSessionColumns).toEqual(
      expect.arrayContaining(["token", "createdAt", "updatedAt"]),
    );
    expect(await tableExists(client, "Account")).toBe(true);
    expect(await tableExists(client, "Verification")).toBe(true);

    const accounts = await client.query(
      `SELECT "id", "accountId", "providerId", "password"
         FROM "Account" WHERE "userId" = $1`,
      [USER_ID],
    );
    expect(accounts.rows).toHaveLength(1);
    expect(accounts.rows[0].accountId).toBe(USER_ID);
    expect(accounts.rows[0].providerId).toBe("credential");
    expect(accounts.rows[0].password).toBe(passwordHash);

    const backfilledSession = await client.query(
      `SELECT "token" FROM "Session" WHERE "id" = $1`,
      [SESSION_ID],
    );
    expect(backfilledSession.rows[0].token).toBe(SESSION_ID);
    expect(await userForeignKeys(client)).toEqual(
      [...EXISTING_USER_FOREIGN_KEYS, "Account_userId_fkey"].sort(),
    );

    process.env.DATABASE_URL = databaseUrl;
    const { db } = await import("@/lib/db");
    prismaDb = db;
    const { createAuth } = await import("@/lib/auth/better-auth");

    const forwardAuth = createAuth({ disabledPaths: [] });
    const forwardLogin = await forwardAuth.api.signInUsername({
      body: { username: USERNAME, password: PASSWORD },
      headers: new Headers(),
    });
    expect(forwardLogin.user.id).toBe(USER_ID);
    expect(forwardLogin.token).toBeTruthy();
    const forwardSession = await db.session.findFirstOrThrow({
      where: { userId: USER_ID, token: forwardLogin.token },
    });
    expect(forwardSession.expiresAt.getTime()).toBeGreaterThan(Date.now());

    // Rollback: old schema remains, provider tables/columns are gone.
    await applySqlFile(client, ENTRA_ROLLBACK_SQL);
    await applySqlFile(client, ROLLBACK_SQL);

    expect(await tableExists(client, "Account")).toBe(false);
    expect(await tableExists(client, "Verification")).toBe(false);
    const rolledBackUserColumns = await columnNames(client, "User");
    for (const column of [
      "authEmail",
      "emailVerified",
      "image",
      "createdAt",
      "updatedAt",
    ]) {
      expect(rolledBackUserColumns).not.toContain(column);
    }
    const rolledBackSessionColumns = await columnNames(client, "Session");
    for (const column of ["token", "createdAt", "updatedAt"]) {
      expect(rolledBackSessionColumns).not.toContain(column);
    }
    await expectIdentityHistoryUnchanged(client, legacy);

    const rolledBackSession = await client.query(
      `SELECT "id", "userId", "expiresAt" FROM "Session" WHERE "id" = $1`,
      [SESSION_ID],
    );
    expect(rolledBackSession.rows).toHaveLength(1);
    expect(rolledBackSession.rows[0].userId).toBe(USER_ID);
    expect(await userForeignKeys(client)).toEqual(EXISTING_USER_FOREIGN_KEYS);

    // Old code at the pre-Phase-6 commit signs in with the unchanged hash.
    const commit = await baselineCommit();
    const worktree = await prepareBaselineWorktree(commit);
    const oldLogin = runOldLoginProbe(worktree, forwardLogin.token);
    expect(oldLogin).toEqual({
      loginOk: true,
      sessionIdIsUuid: true,
      sessionUserId: USER_ID,
      currentUserId: USER_ID,
      providerTokenRejected: true,
    });
    process.stdout.write(
      `PHASE6_ROLLBACK old-login ${JSON.stringify(oldLogin)}\n`,
    );

    // Reapply the forward SQL; migration history still records it, so use
    // the guarded apply-sql script rather than `migrate deploy`.
    const applied = execFileSync(process.execPath, [APPLY_SQL, PHASE6_SQL], {
      cwd: REPO_ROOT,
      env: { ...process.env, TEST_DATABASE_URL: databaseUrl },
      encoding: "utf8",
    });
    expect(applied).toContain("Applied");
    for (const migration of POST_PHASE6_MIGRATIONS) {
      await applySqlFile(
        client,
        join(MIGRATIONS_DIR, migration, "migration.sql"),
      );
    }

    await expectIdentityHistoryUnchanged(client, legacy);
    expect(await tableExists(client, "Account")).toBe(true);
    expect(await tableExists(client, "Verification")).toBe(true);
    const reappliedAccounts = await client.query(
      `SELECT "accountId", "providerId", "password"
         FROM "Account" WHERE "userId" = $1`,
      [USER_ID],
    );
    expect(reappliedAccounts.rows).toHaveLength(1);
    expect(reappliedAccounts.rows[0]).toEqual({
      accountId: USER_ID,
      providerId: "credential",
      password: passwordHash,
    });
    const reappliedSession = await client.query(
      `SELECT "token" FROM "Session" WHERE "id" = $1`,
      [SESSION_ID],
    );
    expect(reappliedSession.rows[0].token).toBe(SESSION_ID);
    expect(await userForeignKeys(client)).toEqual(
      [...EXISTING_USER_FOREIGN_KEYS, "Account_userId_fkey"].sort(),
    );

    const forwardAgainAuth = createAuth({ disabledPaths: [] });
    const forwardAgain = await forwardAgainAuth.api.signInUsername({
      body: { username: USERNAME, password: PASSWORD },
      headers: new Headers(),
    });
    expect(forwardAgain.user.id).toBe(USER_ID);
    expect(forwardAgain.token).toBeTruthy();
    const forwardAgainSession = await db.session.findFirstOrThrow({
      where: { userId: USER_ID, token: forwardAgain.token },
    });
    expect(forwardAgainSession.expiresAt.getTime()).toBeGreaterThan(Date.now());

    process.stdout.write(
      `PHASE6_ROLLBACK PASS forward+rollback+forward, old-login=${oldLogin.loginOk}, provider-token-rejected=${oldLogin.providerTokenRejected}, fks=18, baseline=${commit.slice(0, 7)}\n`,
    );
  } finally {
    await client.end().catch(() => {});
    if (prismaDb) {
      await prismaDb.$disconnect().catch(() => {});
      prismaDb = null;
    }
    if (throwawayDatabase) {
      await dropThrowawayDatabase(baseUrl, throwawayDatabase);
      throwawayDatabase = null;
    }
  }
}, 300_000);
