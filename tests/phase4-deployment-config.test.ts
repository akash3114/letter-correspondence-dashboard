import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const source = (relative: string) =>
  readFileSync(new URL(`../${relative}`, import.meta.url), "utf8").replaceAll(
    "\r\n",
    "\n",
  );

const shellAvailable = spawnSync("sh", ["-c", "exit 0"]).status === 0;

describe("Phase 4 deployment configuration", () => {
  it("provides build-time database and Better Auth configuration", () => {
    const compose = source("docker-compose.yml");
    const dockerfile = source("Dockerfile");

    expect(compose).toContain(
      "DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}?schema=public",
    );
    expect(compose).toContain(
      "BETTER_AUTH_URL: ${BETTER_AUTH_URL:-http://localhost:${APP_PORT:-3000}}",
    );
    expect(dockerfile).toContain("ARG DATABASE_URL");
    expect(dockerfile).toContain("ARG BETTER_AUTH_URL");
    expect(dockerfile).toContain("ENV DATABASE_URL=$DATABASE_URL");
    expect(dockerfile).toContain("ENV BETTER_AUTH_URL=$BETTER_AUTH_URL");
  });

  it("forwards Graph and document storage settings and mounts non-production stores", () => {
    const compose = source("docker-compose.yml");

    for (const key of [
      "DOCUMENTS_ROOT",
      "STAGING_ROOT",
      "QUARANTINE_ROOT",
      "GRAPH_TENANT_ID",
      "GRAPH_CLIENT_ID",
      "GRAPH_CLIENT_SECRET",
      "GRAPH_SITE_ID",
      "GRAPH_DRIVE_ID",
      "MIGRATION_DATABASE_URL",
    ]) {
      expect(compose, key).toContain(`${key}: \${${key}:-`);
    }
    expect(compose).toContain(
      "SKIP_DB_MIGRATIONS: ${SKIP_DB_MIGRATIONS:-false}",
    );

    expect(compose).toContain(
      "${DOCUMENTS_HOST_PATH:-documents_data}:/app/storage/documents",
    );
    expect(compose).toContain(
      "${STAGING_HOST_PATH:-staging_data}:/app/storage/staging",
    );
    expect(compose).toContain(
      "${QUARANTINE_HOST_PATH:-quarantine_data}:/app/storage/quarantine",
    );
    expect(compose).toContain("documents_data:");
    expect(compose).toContain("staging_data:");
    expect(compose).toContain("quarantine_data:");
  });

  it("initializes the non-production storage roots and sentinel in the image", () => {
    const dockerfile = source("Dockerfile");

    expect(dockerfile).toContain("/app/storage/documents");
    expect(dockerfile).toContain("/app/storage/staging");
    expect(dockerfile).toContain("/app/storage/quarantine");
    expect(dockerfile).toContain("touch /app/storage/documents/.healthcheck");
    expect(dockerfile).toContain("chown -R node:node /app/storage");
  });

  it("documents an explicit migration-owner or skip path in the entrypoint", () => {
    const entrypoint = source("docker/entrypoint.sh");

    expect(entrypoint).toContain("SKIP_DB_MIGRATIONS");
    expect(entrypoint).toContain("MIGRATION_DATABASE_URL");
    expect(entrypoint).toContain("Applying database migrations...");
    expect(entrypoint).toContain("Skipping database migrations");
    expect(entrypoint).toContain("unset MIGRATION_DATABASE_URL");
  });

  it("ignores generic credential variants without hiding templates", () => {
    const gitignore = source(".gitignore");
    const dockerignore = source(".dockerignore");

    for (const contents of [gitignore, dockerignore]) {
      expect(contents).toContain("*.secret");
      expect(contents).toContain("*.secrets");
    }
    expect(gitignore).toContain("*[-_]creds.md");
    expect(gitignore).toContain("*[-_]credentials.md");
    expect(gitignore).toContain("!*[-_]creds.example.md");
    expect(gitignore).toContain("!*[-_]credentials.example.md");
    expect(gitignore).toContain("!.env.example");
    expect(dockerignore).toContain("!.env.example");
    expect(dockerignore).not.toContain("*[-_]");
    for (const pattern of [
      "*-creds.md",
      "*_creds.md",
      "*-credentials.md",
      "*_credentials.md",
      "!*-creds.example.md",
      "!*_creds.example.md",
      "!*-credentials.example.md",
      "!*_credentials.example.md",
    ]) {
      expect(dockerignore).toContain(pattern);
    }
    for (const localOnly of [
      ".opencode",
      ".superpowers",
      ".playwright-mcp",
      "artifacts",
      "storage",
      "backups",
    ]) {
      expect(dockerignore).toContain(localOnly);
    }
  });

  it("removes the obsolete graph:spike --smoke placeholder branch", () => {
    const spike = source("scripts/graph-spike.ts");

    expect(spike).not.toContain('process.argv.includes("--smoke")');
    expect(spike).not.toContain("graph:smoke is a placeholder");
  });
});

describe.skipIf(!shellAvailable)(
  "container entrypoint migration switch",
  () => {
    let root: string;
    let bin: string;
    let log: string;
    const entrypoint = path.resolve("docker/entrypoint.sh");

    beforeEach(async () => {
      root = await mkdtemp(path.join(tmpdir(), "phase4-entrypoint-"));
      bin = path.join(root, "bin");
      log = path.join(root, "prisma.log");
      await mkdir(bin, { recursive: true });
      const fakePrisma = path.join(bin, "prisma7");
      await writeFile(
        fakePrisma,
        '#!/bin/sh\nprintf "%s\\n%s\\n" "$*" "${DATABASE_URL:-}" >> "$FAKE_PRISMA_LOG"\n',
        "utf8",
      );
      await chmod(fakePrisma, 0o755);
    });

    afterEach(async () => {
      await rm(root, { recursive: true, force: true });
    });

    function run(env: Record<string, string | undefined>, args: string[] = []) {
      return spawnSync("sh", [entrypoint, ...args], {
        cwd: process.cwd(),
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
          FAKE_PRISMA_LOG: log,
          RUN_SEED: "false",
          DATABASE_URL: "",
          MIGRATION_DATABASE_URL: "",
          SKIP_DB_MIGRATIONS: "",
          ...env,
        },
      });
    }

    it("runs migrate deploy with the explicit migration-owner URL", async () => {
      const result = run({
        DATABASE_URL: "postgresql://runtime-role@localhost/runtime",
        MIGRATION_DATABASE_URL: "postgresql://owner-role@localhost/runtime",
      });

      expect(result.status).toBe(0);
      const output = await readFile(log, "utf8");
      expect(output).toContain("migrate deploy");
      expect(output).toContain("postgresql://owner-role@localhost/runtime");
      expect(output).not.toContain(
        "postgresql://runtime-role@localhost/runtime",
      );
    });

    it("removes the migration-owner URL before starting the app process", () => {
      const result = run(
        {
          DATABASE_URL: "postgresql://runtime-role@localhost/runtime",
          MIGRATION_DATABASE_URL: "postgresql://owner-role@localhost/runtime",
        },
        ["sh", "-c", 'printf "%s" "${MIGRATION_DATABASE_URL:-unset}"'],
      );

      expect(result.status).toBe(0);
      expect(result.stdout).toContain("unset");
      expect(result.stdout).not.toContain("owner-role");
    });

    it("uses DATABASE_URL by default and still runs migrations", async () => {
      const result = run({
        DATABASE_URL: "postgresql://runtime-role@localhost/runtime",
      });

      expect(result.status).toBe(0);
      const output = await readFile(log, "utf8");
      expect(output).toContain("migrate deploy");
      expect(output).toContain("postgresql://runtime-role@localhost/runtime");
    });

    it("skips migrations only when SKIP_DB_MIGRATIONS is explicit", async () => {
      const result = run({ SKIP_DB_MIGRATIONS: "true" });

      expect(result.status).toBe(0);
      await expect(readFile(log, "utf8")).rejects.toMatchObject({
        code: "ENOENT",
      });
      expect(result.stdout).toContain("Skipping database migrations");
    });

    it("removes the owner URL when migrations are skipped", () => {
      const result = run(
        {
          SKIP_DB_MIGRATIONS: "true",
          MIGRATION_DATABASE_URL: "postgresql://owner-role@localhost/runtime",
        },
        ["sh", "-c", 'printf "%s" "${MIGRATION_DATABASE_URL:-unset}"'],
      );

      expect(result.status).toBe(0);
      expect(result.stdout).toContain("unset");
      expect(result.stdout).not.toContain("owner-role");
    });

    it("fails closed when neither migration URL is available", () => {
      const result = run({});

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        "DATABASE_URL or MIGRATION_DATABASE_URL is required",
      );
    });
  },
);
