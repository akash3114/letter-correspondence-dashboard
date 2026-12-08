#!/usr/bin/env node
/**
 * Execute one SQL file against the disposable test database inside a single
 * transaction.
 *
 * The target is always TEST_DATABASE_URL and is refused unless it is a
 * loopback test database. The caller's DATABASE_URL is never used.
 */
import "dotenv/config";

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import pg from "pg";

import { assertTestDatabaseUrl } from "./test-db-deploy.mjs";

const { Client } = pg;

/**
 * @param {{ databaseUrl: string, sqlPath: string }} input
 */
export async function applySqlFile(input) {
  const databaseUrl = assertTestDatabaseUrl(input.databaseUrl);
  const sql = await readFile(resolve(input.sqlPath), "utf8");
  const client = new Client({ connectionString: databaseUrl });

  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(sql);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

async function main() {
  try {
    const sqlPath = process.argv[2];
    if (!sqlPath) {
      throw new Error("Usage: node scripts/apply-sql.mjs <sql-file>");
    }
    await applySqlFile({
      databaseUrl: process.env.TEST_DATABASE_URL,
      sqlPath,
    });
    console.log(`Applied ${sqlPath} to the guarded test database.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

const invokedDirectly =
  Boolean(process.argv[1]) &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main();
}
