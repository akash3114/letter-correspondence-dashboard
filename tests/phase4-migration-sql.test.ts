import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = (relative: string) =>
  readFileSync(new URL(`../${relative}`, import.meta.url), "utf8").replaceAll(
    "\r\n",
    "\n",
  );

const migration = source(
  "prisma/migrations/20261206090000_phase4_documents_financials/migration.sql",
);
const rollback = source("docs/migrations/phase4-rollback.sql");

describe("Phase 4 migration and rollback SQL", () => {
  it("keeps the migration additive and records the exact invariants", () => {
    expect(migration).toContain(
      `CREATE TYPE "StorageProvider" AS ENUM ('LOCAL', 'SHAREPOINT');`,
    );
    expect(migration).toContain(
      `ADD COLUMN "storageProvider" "StorageProvider" NOT NULL DEFAULT 'LOCAL';`,
    );
    expect(migration).toContain(`ADD COLUMN "storageKey" TEXT;`);
    expect(migration).toContain(`BEFORE UPDATE ON "Matter"`);
    expect(migration).toContain(`CHECK ("priority" IS NULL OR "priority" IN`);
    expect(migration).toContain(`NOT VALID;`);
    expect(migration).toContain(`WHERE "key" = 'allowedFileExtensions'`);
    expect(migration).not.toMatch(/DROP\s+(TABLE|COLUMN|TYPE|CONSTRAINT)/i);
  });

  it("fails closed on rollback command errors and refuses an unapplied schema", () => {
    expect(rollback).toContain("\\set ON_ERROR_STOP on");
    expect(rollback).toContain("to_regclass('public.\"Document\"')");
    expect(rollback).toContain("column_name = 'storageProvider'");
    expect(rollback).toContain(
      "Phase 4 rollback refused: Document.storageProvider is absent",
    );
  });

  it("refuses to discard Graph pointers before dropping provider columns", () => {
    const graphGuard = rollback.indexOf("\"storageProvider\" = 'SHAREPOINT'");
    const triggerDrop = rollback.indexOf(
      'DROP TRIGGER IF EXISTS "Matter_initialClaimedAmount_immutable"',
    );
    const storageKeyDrop = rollback.indexOf(
      'DROP COLUMN IF EXISTS "storageKey"',
    );
    const storageProviderDrop = rollback.indexOf(
      'DROP COLUMN IF EXISTS "storageProvider"',
    );
    const typeDrop = rollback.indexOf('DROP TYPE IF EXISTS "StorageProvider"');

    expect(graphGuard).toBeGreaterThan(-1);
    expect(graphGuard).toBeLessThan(triggerDrop);
    expect(triggerDrop).toBeLessThan(storageKeyDrop);
    expect(storageKeyDrop).toBeLessThan(storageProviderDrop);
    expect(storageProviderDrop).toBeLessThan(typeDrop);
  });

  it("documents the non-zero exit path and Graph-native rollback limitation", () => {
    const runbook = source("docs/operator-runbook.md");

    expect(runbook).toContain("-v ON_ERROR_STOP=1");
    expect(runbook).toContain("Graph-native uploads are not in that manifest");
  });

  it("keeps legacy-priority and financial preflights in the migration", () => {
    expect(migration).toContain('"priority" NOT IN');
    expect(migration).toContain('"approvedAmount" > "currentClaimedAmount"');
    expect(migration).toContain('"settledAmount" > "approvedAmount"');
  });
});
