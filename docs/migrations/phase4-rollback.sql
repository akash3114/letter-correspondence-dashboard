-- Phase 4 rollback: documents provider metadata and financial invariants.
--
-- PREREQUISITES (do not run without all three):
--   1. A verified backup (pg_dump or equivalent) has been restored/tested.
--   2. The previous application image is deployed or the app is stopped, so no
--      writer still inserts storageProvider/storageKey or relies on the trigger.
--   3. The migration owner runs this script. The restricted letters_app role is
--      not the migration owner and must never execute DDL.
--
-- Reverting the application image alone is only safe for LOCAL rows:
-- storageProvider/storageKey are additive columns with defaults and the previous
-- image keeps reading storagePath. A Graph-native row has no local original and
-- must be exported/repointed (or restored from backup) before image rollback;
-- the previous image would otherwise return 404 for that document. Local
-- document originals remain authoritative and are not deleted by this rollback.
--
-- The allowedFileExtensions backfill is intentionally NOT reverted: broadening
-- the allowlist is harmless to the previous image, and reverting it would
-- overwrite a later administrator edit. Restore Setting from the backup only if
-- that specific value must be rolled back.
--
-- Files written to QUARANTINE_ROOT (default ./storage/quarantine) are outside
-- the database and outside DOCUMENTS_ROOT; this rollback does not move or delete
-- them. Infected files already under the old <DOCUMENTS_ROOT>/.quarantine path
-- also remain in place.
--
-- Run with psql and stop on the first error, so a refusal cannot be mistaken for
-- a successful rollback:
--   psql -v ON_ERROR_STOP=1 "<migration-owner-url>" -f docs/migrations/phase4-rollback.sql

\set ON_ERROR_STOP on

BEGIN;

-- Refuse a rollback against a database where Phase 4 is absent or already gone.
DO $$
BEGIN
  IF to_regclass('public."Document"') IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'Document'
         AND column_name = 'storageProvider'
     ) THEN
    RAISE EXCEPTION
      'Phase 4 rollback refused: Document.storageProvider is absent. Verify the migration state before retrying.';
  END IF;
END
$$;

-- Refuse to discard Graph document pointers without an explicit decision.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Document" WHERE "storageProvider" = 'SHAREPOINT'
  ) THEN
    RAISE EXCEPTION
      'Rollback refused: SHAREPOINT documents exist. Export/repoint them or delete only after a verified backup.';
  END IF;
END
$$;

DROP TRIGGER IF EXISTS "Matter_initialClaimedAmount_immutable" ON "Matter";
DROP FUNCTION IF EXISTS "Matter_initialClaimedAmount_immutable"();

ALTER TABLE "Matter" DROP CONSTRAINT IF EXISTS "Matter_priority_check";

-- Only drop provider metadata after the backup and after confirming no
-- SHAREPOINT rows need to be retained. Local files on disk are unaffected.
ALTER TABLE "Document" DROP COLUMN IF EXISTS "storageKey";
ALTER TABLE "Document" DROP COLUMN IF EXISTS "storageProvider";

DROP TYPE IF EXISTS "StorageProvider";

COMMIT;

-- This manual rollback does not change the Prisma migration record.
-- Prisma 7.10.1's `migrate resolve --rolled-back` only accepts failed
-- migrations; on this successful migration it fails with P3012. To re-apply,
-- restore the pre-rollback backup or recreate the database and run
-- `prisma7 migrate deploy`. On a disposable rehearsal only, after verifying
-- this rollback, delete only the Phase 4 row from `_prisma_migrations`, then
-- deploy. Never hand-edit migration history on a shared or production database
-- without a verified backup and an approved recovery plan.
-- If the rollback is permanent, archive the migration record with the backup.
