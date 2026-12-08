/**
 * Verify scripts/append-only.sql against a DISPOSABLE, isolated PostgreSQL
 * database. This is the repeatable check for the DBA role setup; it is not a
 * migration and it never runs against a live database.
 *
 * Preconditions:
 *   - The target database already has Prisma migrations applied.
 *   - The connection user is a superuser or owns the history tables and can
 *     SET ROLE to letters_app (the local Docker POSTGRES_USER does).
 *   - APPEND_ONLY_VERIFY_DATABASE_URL is set explicitly to that throwaway DB,
 *     using an explicit IP/localhost host. It must not resolve to the same
 *     host/port/database as DATABASE_URL or TEST_DATABASE_URL (shell or .env).
 *
 * Usage:
 *   APPEND_ONLY_VERIFY_DATABASE_URL=postgresql://owner@127.0.0.1:55432/letters_verify \
 *     npm run verify:append-only
 *
 * All DDL and DML, including role creation and grant/revoke statements, run
 * inside one transaction that is always rolled back. No migration, seed, drop,
 * commit or external deployment is performed.
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;

const url = process.env.APPEND_ONLY_VERIFY_DATABASE_URL?.trim();
if (!url) {
  console.error(
    "FAIL: set APPEND_ONLY_VERIFY_DATABASE_URL to a disposable isolated database.",
  );
  process.exit(2);
}

/** Normalize scheme/host/port/query aliases so a shared DB cannot slip through. */
function normalizeTarget(raw) {
  if (!raw?.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    const protocol =
      parsed.protocol === "postgres:" ? "postgresql:" : parsed.protocol;
    if (protocol !== "postgresql:") return null;
    let host = parsed.hostname.toLowerCase();
    if (host === "localhost") host = "127.0.0.1";
    if (host === "[::1]") host = "::1";
    const database =
      decodeURIComponent(parsed.pathname.replace(/^\/+/, "")) || "postgres";
    return { host, port: parsed.port || "5432", database };
  } catch {
    return null;
  }
}

const target = normalizeTarget(url);
if (!target) {
  console.error(
    "FAIL: APPEND_ONLY_VERIFY_DATABASE_URL must be a PostgreSQL URL.",
  );
  process.exit(2);
}
if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(target.host) && target.host !== "::1") {
  console.error(
    "FAIL: use an explicit IP address (or localhost) for the disposable database host.",
  );
  process.exit(2);
}

const shared = [
  ["DATABASE_URL", process.env.DATABASE_URL],
  ["TEST_DATABASE_URL", process.env.TEST_DATABASE_URL],
].map(([name, value]) => ({ name, target: normalizeTarget(value) }));

for (const entry of shared) {
  if (
    entry.target &&
    entry.target.host === target.host &&
    entry.target.port === target.port &&
    entry.target.database === target.database
  ) {
    console.error(
      `FAIL: target resolves to ${entry.name} (${target.host}:${target.port}/${target.database}); use a dedicated throwaway database.`,
    );
    process.exit(2);
  }
}

const tables = [
  "AmountRevision",
  "WorkflowEvent",
  "WorkflowStageDecision",
  "WorkflowRoutingEvent",
  "AuditEvent",
];
const failures = [];

function check(ok, label, detail) {
  if (ok) {
    console.log(`PASS: ${label}`);
  } else {
    failures.push(label);
    console.error(`FAIL: ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const client = new Client({ connectionString: url });
let transactionOpen = false;

async function withSavepoint(name, body) {
  await client.query(`SAVEPOINT ${name}`);
  try {
    await body();
  } finally {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    await client.query(`RELEASE SAVEPOINT ${name}`);
  }
}

try {
  await client.connect();

  const server = await client.query("SELECT current_database()::text AS name");
  const currentDatabase = server.rows[0]?.name;
  if (shared.some((entry) => entry.target?.database === currentDatabase)) {
    throw new Error(
      `connected database "${currentDatabase}" matches a shared DATABASE_URL/TEST_DATABASE_URL database; refusing`,
    );
  }

  await client.query("BEGIN");
  transactionOpen = true;

  const script = await readFile(
    fileURLToPath(new URL("./append-only.sql", import.meta.url)),
    "utf8",
  );
  await client.query(script);

  for (const table of tables) {
    const { rows } = await client.query(
      `SELECT
         has_table_privilege('letters_app', $1, 'SELECT') AS can_select,
         has_table_privilege('letters_app', $1, 'INSERT') AS can_insert,
         has_table_privilege('letters_app', $1, 'UPDATE') AS can_update,
         has_table_privilege('letters_app', $1, 'DELETE') AS can_delete,
         has_table_privilege('letters_app', $1, 'TRUNCATE') AS can_truncate,
         c.relowner = (SELECT oid FROM pg_roles WHERE rolname = 'letters_app')
           AS owned_by_app
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = $2`,
      [`public."${table}"`, table],
    );
    const row = rows[0];
    if (!row) {
      check(false, `${table}: table exists on the isolated database`);
      continue;
    }
    check(row.can_select, `${table}: letters_app can SELECT`);
    check(row.can_insert, `${table}: letters_app can INSERT`);
    check(!row.can_update, `${table}: letters_app cannot UPDATE`);
    check(!row.can_delete, `${table}: letters_app cannot DELETE`);
    check(!row.can_truncate, `${table}: letters_app cannot TRUNCATE`);
    check(!row.owned_by_app, `${table}: not owned by letters_app`);
  }

  const { rows: roleRows } = await client.query(
    "SELECT rolsuper, rolcanlogin FROM pg_roles WHERE rolname = 'letters_app'",
  );
  check(roleRows.length === 1, "letters_app role exists");
  if (roleRows[0]) {
    check(!roleRows[0].rolsuper, "letters_app is not a superuser");
    check(roleRows[0].rolcanlogin, "letters_app can log in");
  }

  // Behavioural proof under the app role. Prisma's @default(uuid()) is
  // generated client-side, so raw SQL supplies the id. Each probe is isolated
  // by a savepoint; the enclosing transaction is rolled back at the end.
  await withSavepoint("insert_probe", async () => {
    await client.query("SET LOCAL ROLE letters_app");
    await client.query(
      `INSERT INTO "AuditEvent" ("id", "action", "entityType")
       VALUES (gen_random_uuid(), 'verify.append_only', 'Verification')`,
    );
    check(true, "INSERT succeeds under letters_app (rolled back)");
  });

  for (const [label, statement] of [
    [
      "UPDATE",
      `UPDATE "AuditEvent" SET "action" = 'verify.append_only' WHERE FALSE`,
    ],
    ["DELETE", `DELETE FROM "AuditEvent" WHERE FALSE`],
  ]) {
    await withSavepoint("denied_probe", async () => {
      await client.query("SET LOCAL ROLE letters_app");
      try {
        await client.query(statement);
        check(false, `${label} is refused under letters_app`);
      } catch (error) {
        if (error?.code === "42501") {
          check(true, `${label} is refused under letters_app`);
        } else {
          throw error;
        }
      }
    });
  }
} catch (error) {
  failures.push("verification run");
  console.error(`FAIL: verification run — ${error?.message ?? String(error)}`);
} finally {
  if (transactionOpen) {
    await client.query("ROLLBACK").catch(() => undefined);
  }
  await client.end();
}

if (failures.length > 0) {
  console.error(
    `Append-only verification FAILED (${failures.length} check(s)). No changes were committed.`,
  );
  process.exit(1);
}
console.log(
  "Append-only verification PASSED on the isolated database; all checks were rolled back.",
);
