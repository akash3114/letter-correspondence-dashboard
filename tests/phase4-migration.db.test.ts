import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vitest";

import type { Prisma } from "@/generated/prisma/client";
import { DEFAULT_ALLOWED_FILE_EXTENSIONS } from "@/lib/validation/files";
import { db } from "./support/test-db";

const MIGRATIONS_ROOT = fileURLToPath(
  new URL("../prisma/migrations", import.meta.url),
);
const MIGRATION_DIR = "20261206090000_phase4_documents_financials";
const MIGRATION_PATH = `${MIGRATIONS_ROOT}/${MIGRATION_DIR}/migration.sql`;

/** The exact value seeded before Phase 4. The migration may replace only this. */
const LEGACY_ALLOWED_FILE_EXTENSIONS = [
  "pdf",
  "docx",
  "xlsx",
  "jpg",
  "jpeg",
  "png",
];

async function inRolledBackTransaction(
  run: (tx: Prisma.TransactionClient) => Promise<void>,
) {
  const rollback = new Error("Roll back the Phase 4 migration fixture.");
  await expect(
    db.$transaction(
      async (tx) => {
        await run(tx);
        throw rollback;
      },
      { timeout: 30_000 },
    ),
  ).rejects.toBe(rollback);
}

afterAll(async () => {
  await db.$disconnect();
});

test("orders the Phase 4 migration after every Phase 3 migration", async () => {
  const entries = await readdir(MIGRATIONS_ROOT, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const phase3Reference = "20261203091000_restrict_routing_history";
  assert.ok(names.includes(phase3Reference));
  assert.ok(names.includes(MIGRATION_DIR));
  assert.ok(names.indexOf(MIGRATION_DIR) > names.indexOf(phase3Reference));
});

test("adds the additive StorageProvider enum and Document columns", async () => {
  const labels = await db.$queryRaw<{ enumlabel: string }[]>`
    SELECT "enumlabel"
    FROM "pg_enum"
    JOIN "pg_type" ON "pg_type"."oid" = "pg_enum"."enumtypid"
    WHERE "pg_type"."typname" = 'StorageProvider'
    ORDER BY "pg_enum"."enumsortorder"
  `;
  assert.deepEqual(
    labels.map((row) => row.enumlabel),
    ["LOCAL", "SHAREPOINT"],
  );

  const columns = await db.$queryRaw<
    {
      column_name: string;
      udt_name: string;
      is_nullable: string;
      column_default: string | null;
    }[]
  >`
    SELECT "column_name", "udt_name", "is_nullable", "column_default"
    FROM "information_schema"."columns"
    WHERE "table_schema" = 'public'
      AND "table_name" = 'Document'
      AND "column_name" IN ('storageProvider', 'storageKey')
    ORDER BY "column_name"
  `;

  assert.deepEqual(
    columns.map((row) => row.column_name),
    ["storageKey", "storageProvider"],
  );
  const storageProvider = columns.find(
    (row) => row.column_name === "storageProvider",
  );
  const storageKey = columns.find((row) => row.column_name === "storageKey");
  assert.equal(storageProvider?.udt_name, "StorageProvider");
  assert.equal(storageProvider?.is_nullable, "NO");
  assert.match(storageProvider?.column_default ?? "", /LOCAL/);
  assert.equal(storageKey?.is_nullable, "YES");
});

test("installs the initial-amount trigger and a NOT VALID priority check", async () => {
  const triggers = await db.$queryRaw<{ tgname: string }[]>`
    SELECT "tgname"
    FROM "pg_trigger"
    WHERE "tgrelid" = '"Matter"'::regclass
      AND NOT "tgisinternal"
  `;
  assert.ok(
    triggers.some(
      (trigger) => trigger.tgname === "Matter_initialClaimedAmount_immutable",
    ),
  );

  const constraints = await db.$queryRaw<
    { conname: string; convalidated: boolean; definition: string }[]
  >`
    SELECT
      "conname",
      "convalidated",
      "pg_get_constraintdef"("oid") AS "definition"
    FROM "pg_constraint"
    WHERE "conrelid" = '"Matter"'::regclass
      AND "contype" = 'c'
  `;
  const priority = constraints.find(
    (constraint) => constraint.conname === "Matter_priority_check",
  );
  assert.equal(priority?.convalidated, false);
  assert.match(priority?.definition ?? "", /priority/i);
  assert.match(priority?.definition ?? "", /Low/);
  assert.match(priority?.definition ?? "", /Medium/);
  assert.match(priority?.definition ?? "", /High/);
  assert.match(priority?.definition ?? "", /Critical/);

  // No amount cross-field constraints: the application rules stay authoritative.
  assert.deepEqual(
    constraints.filter((constraint) =>
      /approvedAmount|settledAmount|rejectedAmount|currentClaimedAmount/.test(
        constraint.definition,
      ),
    ),
    [],
  );
});

test("backfills only the exact legacy allowedFileExtensions value", async () => {
  const migration = await readFile(MIGRATION_PATH, "utf8");
  const backfill = migration.match(/UPDATE\s+"Setting"[\s\S]*?;/i)?.[0];
  assert.ok(backfill, "migration must backfill Setting.allowedFileExtensions");

  await inRolledBackTransaction(async (tx) => {
    await tx.setting.upsert({
      where: { key: "allowedFileExtensions" },
      create: {
        key: "allowedFileExtensions",
        value: LEGACY_ALLOWED_FILE_EXTENSIONS,
      },
      update: { value: LEGACY_ALLOWED_FILE_EXTENSIONS },
    });

    await tx.$executeRawUnsafe(backfill);
    assert.deepEqual(
      (
        await tx.setting.findUniqueOrThrow({
          where: { key: "allowedFileExtensions" },
        })
      ).value,
      [...DEFAULT_ALLOWED_FILE_EXTENSIONS],
    );

    const edited = ["pdf", "png"];
    await tx.setting.update({
      where: { key: "allowedFileExtensions" },
      data: { value: edited },
    });
    await tx.$executeRawUnsafe(backfill);
    assert.deepEqual(
      (
        await tx.setting.findUniqueOrThrow({
          where: { key: "allowedFileExtensions" },
        })
      ).value,
      edited,
    );
  });
});
