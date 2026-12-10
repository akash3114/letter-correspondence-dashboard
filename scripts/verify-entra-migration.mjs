#!/usr/bin/env node
/**
 * Rehearse the Microsoft Entra SSO migration and rollback against throwaway
 * databases on the disposable test PostgreSQL server.
 *
 * It proves the forward guard (no Microsoft accounts may pre-exist), the
 * additive enum/columns/indexes, the backfill of existing users to LOCAL, and
 * the rollback guard (refuses while Entra users or Microsoft accounts exist).
 *
 * The verifier refuses a non-loopback/non-test TEST_DATABASE_URL and drops
 * every throwaway database in `finally`.
 */
import "dotenv/config";

import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { assertTestDatabaseUrl } from "./test-db-deploy.mjs";

const { Client } = pg;

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");
const MIGRATIONS_DIR = join(REPO_ROOT, "prisma", "migrations");
const MIGRATION_NAME = "20261210120000_entra_sso";
const BINDING_MIGRATION = "20261210130000_entra_session_binding";
const ROLLBACK_PATH = join(
  REPO_ROOT,
  "docs",
  "migrations",
  "entra-sso-rollback.sql",
);

const USER_ID = "00000000-0000-4000-8000-000000001001";
const ROLE_ID = "00000000-0000-4000-8000-000000001002";
const ACCOUNT_ID = "00000000-0000-4000-8000-000000001003";

function fail(message) {
  throw new Error(`Entra migration verification failed: ${message}`);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function withDatabase(connectionString, database) {
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

async function withMaintenanceClient(connectionString, run) {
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

async function migrationDirectories() {
  const entries = await readdir(MIGRATIONS_DIR, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

async function applySql(client, sql, label) {
  await client.query("BEGIN");
  try {
    await client.query(sql);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw new Error(`${label}: ${error.message}`, { cause: error });
  }
}

async function applyMigration(client, name) {
  const sql = await readFile(
    join(MIGRATIONS_DIR, name, "migration.sql"),
    "utf8",
  );
  await applySql(client, sql, `migration ${name}`);
}

async function applyMigrationsBeforeEntra(client) {
  for (const name of await migrationDirectories()) {
    if (name >= MIGRATION_NAME) continue;
    await applyMigration(client, name);
  }
}

async function createDatabase(connectionString, database) {
  await withMaintenanceClient(connectionString, async (client) => {
    await client.query(`CREATE DATABASE "${database}"`);
  });
  return withDatabase(connectionString, database);
}

async function dropDatabase(connectionString, database) {
  await withMaintenanceClient(connectionString, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS "${database}"`);
  });
}

async function insertLegacyFixture(client) {
  await client.query(
    `INSERT INTO "Role" ("id", "key", "name")
     VALUES ($1, 'HO_USER', 'HO User')
     ON CONFLICT ("key") DO UPDATE SET "name" = EXCLUDED."name"`,
    [ROLE_ID],
  );
  const role = await client.query(
    `SELECT "id" FROM "Role" WHERE "key" = 'HO_USER'`,
  );
  await client.query(
    `INSERT INTO "User" ("id", "username", "passwordHash", "displayName", "email", "authEmail", "roleId", "updatedAt")
     VALUES ($1, 'entra-migration-user', 'legacy-hash', 'Legacy User', 'legacy@example.test', 'legacy@example.test', $2, CURRENT_TIMESTAMP)`,
    [USER_ID, role.rows[0].id],
  );
  await client.query(
    `INSERT INTO "Account" ("id", "accountId", "providerId", "userId", "password", "updatedAt")
     VALUES ($1, $2, 'credential', $3, 'legacy-hash', CURRENT_TIMESTAMP)`,
    [ACCOUNT_ID, USER_ID, USER_ID],
  );
}

async function assertForwardSchema(client) {
  const columns = await client.query(
    `SELECT table_name, column_name, is_nullable, column_default, udt_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND (
         (table_name = 'User' AND column_name = 'authSource')
         OR (table_name = 'Account' AND column_name = 'entraTenantId')
         OR (table_name = 'Session' AND column_name = 'authIdentity')
       )`,
  );
  const user = columns.rows.find(
    (row) => row.table_name === "User" && row.column_name === "authSource",
  );
  const account = columns.rows.find(
    (row) =>
      row.table_name === "Account" && row.column_name === "entraTenantId",
  );
  const session = columns.rows.find(
    (row) => row.table_name === "Session" && row.column_name === "authIdentity",
  );
  assert(user, "User.authSource was not added");
  assert(user.udt_name === "AuthSource", "User.authSource is not AuthSource");
  assert(user.is_nullable === "NO", "User.authSource must be NOT NULL");
  assert(
    /LOCAL/i.test(user.column_default ?? ""),
    "User.authSource must default to LOCAL",
  );
  assert(account, "Account.entraTenantId was not added");
  assert(
    account.is_nullable === "YES",
    "Account.entraTenantId must be nullable",
  );
  assert(session, "Session.authIdentity was not added");
  assert(
    session.is_nullable === "YES",
    "Session.authIdentity must be nullable",
  );

  const indexes = await client.query(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname IN ('User_authSource_idx', 'Account_entraTenantId_idx')`,
  );
  assert(indexes.rows.length === 2, "the Entra SSO indexes were not created");

  const trigger = await client.query(
    `SELECT t.tgname, p.proname
     FROM pg_trigger t
     JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE t.tgname = 'Session_identity_binding_check'
       AND p.proname = 'enforce_session_identity_binding'
       AND NOT t.tgisinternal`,
  );
  assert(
    trigger.rows.length === 1,
    "the session identity binding trigger was not created",
  );

  const existing = await client.query(
    `SELECT "authSource"::text AS source FROM "User" WHERE "id" = $1`,
    [USER_ID],
  );
  assert(
    existing.rows[0]?.source === "LOCAL",
    "an existing user was not backfilled to LOCAL",
  );
}

async function assertRollbackRefuses(client) {
  await client.query(
    `UPDATE "User" SET "authSource" = 'ENTRA' WHERE "id" = $1`,
    [USER_ID],
  );
  await client.query(
    `INSERT INTO "Account" ("id", "accountId", "providerId", "entraTenantId", "userId", "updatedAt")
     VALUES (gen_random_uuid(), 'entra-oid', 'microsoft', 'tenant-guid', $1, CURRENT_TIMESTAMP)`,
    [USER_ID],
  );
  const rollbackSql = await readFile(ROLLBACK_PATH, "utf8");
  let failed = false;
  try {
    await applySql(client, rollbackSql, "rollback with Entra users");
  } catch (error) {
    failed = /refused/i.test(String(error.message));
  }
  assert(failed, "rollback did not refuse while an Entra user existed");

  await client.query(`DELETE FROM "Account" WHERE "providerId" = 'microsoft'`);
  await client.query(`DELETE FROM "User" WHERE "id" = $1`, [USER_ID]);
  await applySql(client, rollbackSql, "rollback after Entra users removed");

  const remaining = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'public'
       AND (
         (table_name = 'User' AND column_name = 'authSource')
         OR (table_name = 'Account' AND column_name = 'entraTenantId')
         OR (table_name = 'Session' AND column_name = 'authIdentity')
       )`,
  );
  assert(
    remaining.rows.length === 0,
    "rollback did not remove the Entra SSO columns",
  );
  const enumType = await client.query(
    `SELECT 1 FROM pg_type WHERE typname = 'AuthSource'`,
  );
  assert(
    enumType.rows.length === 0,
    "rollback did not remove the AuthSource enum",
  );
  const trigger = await client.query(
    `SELECT 1 FROM pg_trigger WHERE tgname = 'Session_identity_binding_check'`,
  );
  assert(
    trigger.rows.length === 0,
    "rollback did not remove the session identity binding trigger",
  );
  const triggerFunction = await client.query(
    `SELECT 1 FROM pg_proc WHERE proname = 'enforce_session_identity_binding'`,
  );
  assert(
    triggerFunction.rows.length === 0,
    "rollback did not remove the session identity binding function",
  );
}

async function assertGuard(client) {
  await client.query(
    `INSERT INTO "Account" ("id", "accountId", "providerId", "userId", "updatedAt")
     VALUES (gen_random_uuid(), 'microsoft-oid', 'microsoft', $1, CURRENT_TIMESTAMP)`,
    [USER_ID],
  );
  const sql = await readFile(
    join(MIGRATIONS_DIR, MIGRATION_NAME, "migration.sql"),
    "utf8",
  );
  let failed = false;
  try {
    await applySql(client, sql, "forward migration with Microsoft account");
  } catch (error) {
    failed = /Microsoft accounts already exist/i.test(String(error.message));
  }
  assert(failed, "the forward migration did not stop on a Microsoft account");
}

async function main() {
  const connectionString = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  const suffix = `${process.pid}_${Date.now()}`;
  const forwardDb = `letters_entra_forward_${suffix}`;
  const guardDb = `letters_entra_guard_${suffix}`;
  const databases = [forwardDb, guardDb];

  try {
    const forwardUrl = await createDatabase(connectionString, forwardDb);
    const forward = new Client({ connectionString: forwardUrl });
    await forward.connect();
    try {
      await applyMigrationsBeforeEntra(forward);
      await insertLegacyFixture(forward);
      await applyMigration(forward, MIGRATION_NAME);
      await applyMigration(forward, BINDING_MIGRATION);
      await assertForwardSchema(forward);
      await assertRollbackRefuses(forward);
    } finally {
      await forward.end();
    }

    const guardUrl = await createDatabase(connectionString, guardDb);
    const guard = new Client({ connectionString: guardUrl });
    await guard.connect();
    try {
      await applyMigrationsBeforeEntra(guard);
      await insertLegacyFixture(guard);
      await assertGuard(guard);
    } finally {
      await guard.end();
    }

    console.log(
      "PASS: Entra SSO migration forward, LOCAL backfill, pre-existing Microsoft guard, and rollback guard verified.",
    );
  } finally {
    for (const database of databases) {
      await dropDatabase(connectionString, database).catch(() => {});
    }
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
