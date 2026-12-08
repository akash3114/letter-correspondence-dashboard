#!/usr/bin/env node
/**
 * Rehearse the Phase 6 migration against a throwaway database on the
 * disposable test PostgreSQL server.
 *
 * The verifier refuses a non-loopback/non-test TEST_DATABASE_URL, creates a
 * fresh database, applies every migration before Phase 6, inserts legacy
 * fixtures (duplicate emails, a null email, a legacy session, a scope grant and
 * an audit row), applies the Phase 6 migration, and asserts the backfill and
 * the 17-FK identity contract. The throwaway database is dropped in `finally`.
 */
import "dotenv/config";

import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import pg from "pg";

import { assertTestDatabaseUrl } from "./test-db-deploy.mjs";

const { Client } = pg;

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");
const MIGRATIONS_DIR = join(REPO_ROOT, "prisma", "migrations");
const PHASE6_MIGRATION = "20261207120000_phase6_better_auth";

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
];

const USER_DUPLICATE_FIRST = "00000000-0000-4000-8000-000000000001";
const USER_DUPLICATE_SECOND = "00000000-0000-4000-8000-000000000002";
const USER_NULL_EMAIL = "00000000-0000-4000-8000-000000000003";
const LEGACY_SESSION_ID = "00000000-0000-4000-8000-000000000010";
const GRANT_ID = "00000000-0000-4000-8000-000000000020";
const AUDIT_ID = "00000000-0000-4000-8000-000000000030";

function fail(message) {
  throw new Error(`Phase 6 migration verification failed: ${message}`);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function withDatabase(connectionString, database) {
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

function quoteIdentifier(value) {
  if (!/^[a-z0-9_]+$/i.test(value)) {
    throw new Error(`Unsafe database identifier: ${value}`);
  }
  return `"${value}"`;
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

async function applyMigration(client, name) {
  const sql = await readFile(
    join(MIGRATIONS_DIR, name, "migration.sql"),
    "utf8",
  );
  await client.query("BEGIN");
  try {
    await client.query(sql);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function userForeignKeys(client) {
  const result = await client.query(
    `SELECT conname
     FROM pg_constraint
     WHERE contype = 'f' AND confrelid = '"User"'::regclass`,
  );
  return result.rows.map((row) => row.conname).sort();
}

async function insertLegacyFixtures(client) {
  const role = await client.query(
    `INSERT INTO "Role" ("id", "key", "name")
     VALUES ('00000000-0000-4000-8000-000000000000', 'HO_USER', 'HO User')
     ON CONFLICT ("key") DO UPDATE SET "name" = EXCLUDED."name"
     RETURNING "id"`,
  );
  const roleId = role.rows[0].id;

  const users = [
    [
      USER_DUPLICATE_FIRST,
      "verify-user-1",
      "Dup@Example.test",
      "verify-hash-1",
    ],
    [
      USER_DUPLICATE_SECOND,
      "verify-user-2",
      "dup@example.test",
      "verify-hash-2",
    ],
    [USER_NULL_EMAIL, "verify-user-3", null, "verify-hash-3"],
  ];
  for (const [id, username, email, passwordHash] of users) {
    await client.query(
      `INSERT INTO "User" ("id", "username", "passwordHash", "displayName", "email", "roleId")
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, username, passwordHash, username, email, roleId],
    );
  }

  await client.query(
    `INSERT INTO "Session" ("id", "userId", "expiresAt")
     VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '1 day')`,
    [LEGACY_SESSION_ID, USER_DUPLICATE_FIRST],
  );

  await client.query(
    `INSERT INTO "UserScopeGrant" ("id", "userId", "effect", "actions")
     VALUES ($1, $2, 'ALLOW', ARRAY['view']::"Action"[])`,
    [GRANT_ID, USER_DUPLICATE_FIRST],
  );

  await client.query(
    `INSERT INTO "AuditEvent" ("id", "userId", "action", "entityType")
     VALUES ($1, $2, 'verify.fixture', 'User')`,
    [AUDIT_ID, USER_DUPLICATE_FIRST],
  );
}

async function verifyBackfill(client) {
  const users = await client.query(
    `SELECT "id", "email", "authEmail", "passwordHash"
     FROM "User"
     WHERE "id" = ANY($1::uuid[])`,
    [[USER_DUPLICATE_FIRST, USER_DUPLICATE_SECOND, USER_NULL_EMAIL]],
  );
  const byId = new Map(users.rows.map((row) => [row.id, row]));

  const first = byId.get(USER_DUPLICATE_FIRST);
  const second = byId.get(USER_DUPLICATE_SECOND);
  const nullEmail = byId.get(USER_NULL_EMAIL);
  assert(first, "the first duplicate user is missing");
  assert(second, "the second duplicate user is missing");
  assert(nullEmail, "the null-email user is missing");
  assert(
    first.authEmail === first.email,
    "the first duplicate did not receive its email",
  );
  assert(
    second.authEmail === null,
    "the second duplicate must remain NULL under the unique index",
  );
  assert(
    nullEmail.authEmail === null,
    "a null email must not invent an authEmail",
  );

  const accounts = await client.query(
    `SELECT u."id", u."passwordHash", a."accountId", a."providerId", a."password"
     FROM "User" u
     LEFT JOIN "Account" a
       ON a."userId" = u."id" AND a."providerId" = 'credential'
     WHERE u."id" = ANY($1::uuid[])`,
    [[USER_DUPLICATE_FIRST, USER_DUPLICATE_SECOND, USER_NULL_EMAIL]],
  );
  for (const row of accounts.rows) {
    assert(row.accountId === row.id, `${row.id} has no credential accountId`);
    assert(
      row.providerId === "credential",
      `${row.id} is not a credential account`,
    );
    assert(
      row.password === row.passwordHash,
      `${row.id} credential password does not match its Argon2id hash`,
    );
  }
  assert(
    accounts.rows.length === 3,
    `expected 3 credential accounts, found ${accounts.rows.length}`,
  );

  const session = await client.query(
    `SELECT "token" FROM "Session" WHERE "id" = $1`,
    [LEGACY_SESSION_ID],
  );
  assert(session.rows.length === 1, "the legacy session row is missing");
  assert(
    session.rows[0].token === LEGACY_SESSION_ID,
    "the legacy session token was not backfilled from Session.id",
  );

  const grant = await client.query(
    `SELECT "id" FROM "UserScopeGrant" WHERE "id" = $1`,
    [GRANT_ID],
  );
  assert(
    grant.rows.length === 1,
    "the legacy scope grant id changed or vanished",
  );

  const audit = await client.query(
    `SELECT "id" FROM "AuditEvent" WHERE "id" = $1`,
    [AUDIT_ID],
  );
  assert(audit.rows.length === 1, "the legacy audit id changed or vanished");

  const foreignKeys = await userForeignKeys(client);
  const expected = [
    ...EXISTING_USER_FOREIGN_KEYS,
    "Account_userId_fkey",
  ].sort();
  assert(
    foreignKeys.length === expected.length,
    `expected 18 "User" foreign keys, found ${foreignKeys.length}`,
  );
  assert(
    JSON.stringify(foreignKeys) === JSON.stringify(expected),
    `"User" foreign keys changed: ${foreignKeys.join(", ")}`,
  );
  for (const name of EXISTING_USER_FOREIGN_KEYS) {
    assert(
      foreignKeys.includes(name),
      `the existing foreign key ${name} is missing`,
    );
  }

  return {
    authEmail: first.authEmail,
    credentialAccounts: accounts.rows.length,
    sessionToken: session.rows[0].token,
    foreignKeys: foreignKeys.length,
  };
}

async function main() {
  const testDatabaseUrl = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  const database = `letters_phase6_verify_${Date.now()}_${Math.random()
    .toString(16)
    .slice(2, 8)}`;
  const quoted = quoteIdentifier(database);
  let verifyClient;

  try {
    await withMaintenanceClient(testDatabaseUrl, async (client) => {
      await client.query(`CREATE DATABASE ${quoted}`);
    });

    verifyClient = new Client({
      connectionString: withDatabase(testDatabaseUrl, database),
    });
    await verifyClient.connect();

    const directories = await migrationDirectories();
    const before = directories.filter((name) => name < PHASE6_MIGRATION);
    assert(before.length > 0, "no pre-Phase-6 migrations were found");
    assert(
      directories.includes(PHASE6_MIGRATION),
      `the ${PHASE6_MIGRATION} migration is missing`,
    );

    for (const name of before) {
      await applyMigration(verifyClient, name);
    }

    const preForeignKeys = await userForeignKeys(verifyClient);
    assert(
      JSON.stringify(preForeignKeys) ===
        JSON.stringify([...EXISTING_USER_FOREIGN_KEYS].sort()),
      `the pre-Phase-6 baseline does not have exactly the 17 known foreign keys (found ${preForeignKeys.length})`,
    );

    await insertLegacyFixtures(verifyClient);
    await applyMigration(verifyClient, PHASE6_MIGRATION);

    const evidence = await verifyBackfill(verifyClient);
    console.log(
      `PASS: duplicate email backfill ${evidence.authEmail}, ${evidence.credentialAccounts} credential account(s), legacy session token ${evidence.sessionToken}, ${evidence.foreignKeys} "User" foreign keys.`,
    );
  } finally {
    if (verifyClient) {
      await verifyClient.end().catch(() => {});
    }
    try {
      await withMaintenanceClient(testDatabaseUrl, async (client) => {
        await client.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [database],
        );
        await client.query(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`);
      });
    } catch (error) {
      console.error(
        `Could not drop the throwaway database ${database}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      process.exitCode = 1;
    }
  }
}

const invokedDirectly =
  Boolean(process.argv[1]) &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
