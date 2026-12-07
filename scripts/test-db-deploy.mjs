#!/usr/bin/env node
/**
 * Apply migrations to the disposable test database only.
 *
 * Reads TEST_DATABASE_URL, refuses anything that is not a loopback test
 * database, then spawns the Prisma 7 CLI with DATABASE_URL set only in the
 * child process. The parent environment and `.env` DATABASE_URL are never used
 * as the migration target.
 */
import "dotenv/config";

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

/**
 * @param {string | undefined} raw
 * @returns {string}
 */
export function assertTestDatabaseUrl(raw) {
  const value = raw?.trim();

  if (!value) {
    throw new Error(
      "TEST_DATABASE_URL is required; point it at the disposable db-test database.",
    );
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Refusing TEST_DATABASE_URL: not a valid URL.");
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error(
      "Refusing TEST_DATABASE_URL: expected a postgres:// or postgresql:// URL.",
    );
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `Refusing TEST_DATABASE_URL: host "${host || "(missing)"}" is not loopback (127.0.0.1 or localhost).`,
    );
  }

  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!database.toLowerCase().includes("test")) {
    throw new Error(
      `Refusing TEST_DATABASE_URL: database "${database}" is not a test database (name must contain "test").`,
    );
  }

  const username = decodeURIComponent(url.username);
  if (username.toLowerCase() === "letters_app") {
    throw new Error(
      "Refusing TEST_DATABASE_URL: the restricted letters_app role must never be used for tests.",
    );
  }

  return value;
}

/**
 * Returns a child-process environment whose DATABASE_URL is the guarded test
 * URL. The caller's environment object is not mutated.
 *
 * @param {string} raw
 * @param {Record<string, string | undefined>} [baseEnv]
 * @returns {Record<string, string | undefined>}
 */
export function buildMigrationEnv(raw, baseEnv = process.env) {
  const testDatabaseUrl = assertTestDatabaseUrl(raw);

  return { ...baseEnv, DATABASE_URL: testDatabaseUrl };
}

function prisma7Cli() {
  const require = createRequire(import.meta.url);
  const packageJson = require.resolve("@prisma/prisma7/package.json");

  return resolve(dirname(packageJson), "build", "prisma7.js");
}

function main() {
  try {
    const testDatabaseUrl = assertTestDatabaseUrl(
      process.env.TEST_DATABASE_URL,
    );
    const env = buildMigrationEnv(testDatabaseUrl, process.env);
    const result = spawnSync(
      process.execPath,
      [prisma7Cli(), "migrate", "deploy", "--config", "prisma7.config.ts"],
      { env, stdio: "inherit" },
    );

    if (result.error) {
      throw result.error;
    }
    if (result.signal) {
      throw new Error(
        `Prisma migrate deploy was terminated by ${result.signal}.`,
      );
    }

    process.exitCode = result.status ?? 1;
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
