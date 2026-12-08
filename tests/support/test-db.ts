import "dotenv/config";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

/**
 * Refuse anything that is not a loopback test database before a connection is
 * opened. Production/staging hosts, non-test database names and the restricted
 * letters_app role are rejected.
 */
export function assertTestDatabaseUrl(raw: string | undefined): string {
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

const testDatabaseUrl = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);

process.env.DATABASE_URL = testDatabaseUrl;

export const { db } = await import("@/lib/db");
