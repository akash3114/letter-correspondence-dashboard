import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(
  /[\\/]$/,
  "",
);

const read = (relative: string) =>
  readFileSync(new URL(`../${relative}`, import.meta.url), "utf8").replaceAll(
    "\r\n",
    "\n",
  );

const TEST_SECRET = "test-only-better-auth-secret-000000000000";
const TEST_URL = "http://localhost:3000";
const OVERRIDE_SECRET = "ci-only-better-auth-secret-000000000000";
const OVERRIDE_URL = "http://127.0.0.1:3000";

const DISPOSABLE_TEST_DATABASE_URL =
  "postgresql://letters_test:letters_test_local@127.0.0.1:55432/letters_test?schema=public";

function dbTestBlock(compose: string) {
  const match = compose.match(
    /(?:^|\n)  db-test:\n([\s\S]*?)(?=\n  [A-Za-z0-9_-]+:|\nvolumes:|\s*$)/,
  );
  expect(
    match,
    "docker-compose.yml must define a db-test service",
  ).not.toBeNull();
  return match?.[0] ?? "";
}

function runGuard(relative: string, testDatabaseUrl: string) {
  const args = relative.endsWith(".ts")
    ? ["--import", "tsx", relative]
    : [relative];

  return spawnSync(process.execPath, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...process.env,
      TEST_DATABASE_URL: testDatabaseUrl,
    },
  });
}

function readBetterAuthTestEnv(
  overrides: Record<string, string | undefined> = {},
) {
  const env = { ...process.env };
  delete env.BETTER_AUTH_SECRET;
  delete env.BETTER_AUTH_URL;

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--eval",
      'await import("./tests/setup.ts"); console.log(JSON.stringify({ secret: process.env.BETTER_AUTH_SECRET, url: process.env.BETTER_AUTH_URL }));',
    ],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 30_000,
      env: {
        ...env,
        ...overrides,
      },
    },
  );

  expect(result.status, `${result.stdout ?? ""}${result.stderr ?? ""}`).toBe(0);
  return JSON.parse(result.stdout) as { secret: string; url: string };
}

describe("Task 2 disposable Docker PostgreSQL db-test", () => {
  it("defines a profile-gated PostgreSQL 16 service bound to loopback", () => {
    const block = dbTestBlock(read("docker-compose.yml"));

    expect(block).toContain("image: postgres:16");
    expect(block).toMatch(/profiles:\s*\["test"\]/);
    expect(block).toContain("127.0.0.1:${TEST_POSTGRES_PORT:-55432}:5432");
    expect(block).toContain(
      "POSTGRES_USER: ${TEST_POSTGRES_USER:-letters_test}",
    );
    expect(block).toContain(
      "POSTGRES_PASSWORD: ${TEST_POSTGRES_PASSWORD:-letters_test_local}",
    );
    expect(block).toContain("POSTGRES_DB: ${TEST_POSTGRES_DB:-letters_test}");
    expect(block).toMatch(/tmpfs:\s*\n\s*-\s*\/var\/lib\/postgresql\/data/);
    expect(block).toContain("pg_isready");
  });

  it("keeps db-test disposable with no named volume or postgres_data", () => {
    const block = dbTestBlock(read("docker-compose.yml"));

    expect(block).not.toContain("postgres_data");
    expect(block).not.toMatch(/^\s+volumes:/m);
    expect(block).toContain("tmpfs");
  });

  it("documents safe placeholder test database settings in .env.example", () => {
    const env = read(".env.example");

    expect(env).toMatch(/^TEST_POSTGRES_USER=\S+$/m);
    expect(env).toMatch(/^TEST_POSTGRES_PASSWORD=\S+$/m);
    expect(env).toMatch(/^TEST_POSTGRES_DB=\S+$/m);
    expect(env).toMatch(/^TEST_POSTGRES_PORT=55432$/m);

    const urlLine = env.match(/^TEST_DATABASE_URL=(.+)$/m)?.[1]?.trim();
    expect(urlLine, ".env.example must define TEST_DATABASE_URL").toBeTruthy();

    const parsed = new URL(urlLine ?? "");
    expect(parsed.hostname).toBe("127.0.0.1");
    expect(parsed.port).toBe("55432");
    expect(parsed.pathname).toMatch(/test/i);
    expect(decodeURIComponent(parsed.username)).not.toBe("letters_app");
  });

  it("exposes the exact disposable test database scripts", () => {
    const packageJson = JSON.parse(read("package.json")) as {
      scripts?: Record<string, string>;
    };

    expect(packageJson.scripts?.["test:db:up"]).toBe(
      "docker compose --profile test up -d --wait db-test",
    );
    expect(packageJson.scripts?.["test:db:down"]).toBe(
      "docker compose --profile test rm -sf db-test",
    );
    expect(packageJson.scripts?.["db:test:deploy"]).toBe(
      "node scripts/test-db-deploy.mjs",
    );
    expect(packageJson.scripts?.["test:db"]).toBe("vitest run --project db");
  });

  it("configures test-only Better Auth defaults before imports", () => {
    const env = readBetterAuthTestEnv();

    expect(env.secret).toBe(TEST_SECRET);
    expect(TEST_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(env.url).toBe(TEST_URL);
    expect(new URL(TEST_URL).hostname).toBe("localhost");

    const vitestConfig = read("vitest.config.ts");
    expect(vitestConfig).toContain("setupFiles");
    expect(vitestConfig).toContain("./tests/setup.ts");
  });

  it("preserves explicit Better Auth test environment overrides", () => {
    const env = readBetterAuthTestEnv({
      BETTER_AUTH_SECRET: OVERRIDE_SECRET,
      BETTER_AUTH_URL: OVERRIDE_URL,
    });

    expect(env.secret).toBe(OVERRIDE_SECRET);
    expect(env.url).toBe(OVERRIDE_URL);
  });

  const rejections = [
    {
      label: "a non-loopback host",
      url: "postgresql://letters_test:pw@192.0.2.10:55432/letters_test?schema=public",
      message: /loopback/i,
    },
    {
      label: "a database name without test",
      url: "postgresql://letters_test:pw@127.0.0.1:55432/letters?schema=public",
      message: /test database/i,
    },
    {
      label: "the restricted letters_app role",
      url: "postgresql://letters_app:pw@127.0.0.1:55432/letters_test?schema=public",
      message: /letters_app/,
    },
  ];

  for (const rejection of rejections) {
    it(`test-db.ts rejects ${rejection.label} before connecting`, () => {
      const result = runGuard("tests/support/test-db.ts", rejection.url);
      const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;

      expect(result.status, output).not.toBe(0);
      expect(output).toMatch(/TEST_DATABASE_URL/);
      expect(output).toMatch(rejection.message);
    });

    it(`test-db-deploy.mjs rejects ${rejection.label} before migrating`, () => {
      const result = runGuard("scripts/test-db-deploy.mjs", rejection.url);
      const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;

      expect(result.status, output).not.toBe(0);
      expect(output).toMatch(/TEST_DATABASE_URL/);
      expect(output).toMatch(rejection.message);
    });
  }

  it("accepts the disposable test URL and builds a child-only migration env", async () => {
    const moduleUrl = pathToFileURL(
      join(root, "scripts/test-db-deploy.mjs"),
    ).href;
    const deploy = (await import(moduleUrl)) as {
      assertTestDatabaseUrl: (raw: string | undefined) => string;
      buildMigrationEnv: (
        raw: string,
        base?: Record<string, string | undefined>,
      ) => Record<string, string | undefined>;
    };

    expect(() =>
      deploy.assertTestDatabaseUrl(DISPOSABLE_TEST_DATABASE_URL),
    ).not.toThrow();

    const parent = {
      DATABASE_URL: "postgresql://letters_app:secret@db.invalid/letters",
      KEEP: "unchanged",
    };
    const child = deploy.buildMigrationEnv(
      DISPOSABLE_TEST_DATABASE_URL,
      parent,
    );

    expect(child.DATABASE_URL).toBe(DISPOSABLE_TEST_DATABASE_URL);
    expect(child.KEEP).toBe("unchanged");
    expect(parent.DATABASE_URL).toBe(
      "postgresql://letters_app:secret@db.invalid/letters",
    );
  });
});
