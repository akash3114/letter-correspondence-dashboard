-- Phase 4 documents and financial invariants.
--
-- Additive only: a new enum, two nullable/defaulted Document columns, one
-- BEFORE UPDATE trigger, one NOT VALID check constraint, and a narrow Setting
-- backfill. No existing row is dropped and no historical business row is
-- rewritten; the only data rewrite is the exact-legacy Setting backfill below.
-- Apply with the migration role (never the restricted letters_app role) after
-- Phase 3 migrations and a verified backup.
--
-- Deployment note: docker/entrypoint.sh runs `prisma7 migrate deploy` with the
-- runtime DATABASE_URL. Production must supply a migration-owner URL to that
-- migration step (or disable the entrypoint migration and run it out-of-band);
-- the restricted letters_app role cannot apply this DDL.
--
-- Read-only preflight (reports historical cross-field amount violations; this
-- migration deliberately adds no amount cross-field constraints):
--   SELECT "id", "number"
--   FROM "Matter"
--   WHERE "approvedAmount" > "currentClaimedAmount"
--      OR "approvedAmount" + "rejectedAmount" > "currentClaimedAmount"
--      OR "settledAmount" > "currentClaimedAmount"
--      OR ("approvedAmount" > 0 AND "settledAmount" > "approvedAmount")
--      OR "currentClaimedAmount" < 0 OR "approvedAmount" < 0
--      OR "rejectedAmount" < 0 OR "settledAmount" < 0;
--
-- Priority preflight (NOT VALID still validates every updated row, so legacy
-- free-text priorities must be remediated before deploy):
--   SELECT "id", "number", "priority"
--   FROM "Matter"
--   WHERE "priority" IS NOT NULL
--     AND "priority" NOT IN ('Low', 'Medium', 'High', 'Critical');
--
-- Do not run this file manually outside `prisma migrate deploy`; as a normal
-- Prisma migration it is recorded and transactional, but a manual rerun is not
-- idempotent.
--
-- Files already quarantined under the old <DOCUMENTS_ROOT>/.quarantine location
-- are not moved by this migration. Keep them quarantined and remove them with
-- the storage-reset procedure after confirming they are not needed for forensics.

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('LOCAL', 'SHAREPOINT');

-- AlterTable
ALTER TABLE "Document" ADD COLUMN "storageProvider" "StorageProvider" NOT NULL DEFAULT 'LOCAL';

-- AlterTable
ALTER TABLE "Document" ADD COLUMN "storageKey" TEXT;

-- Initial claimed amount is set once at creation. IS DISTINCT FROM handles the
-- nullable-free NOT NULL column without treating equal values as a change.
CREATE OR REPLACE FUNCTION "Matter_initialClaimedAmount_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."initialClaimedAmount" IS DISTINCT FROM OLD."initialClaimedAmount" THEN
    RAISE EXCEPTION 'Matter.initialClaimedAmount is immutable after creation'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "Matter_initialClaimedAmount_immutable" ON "Matter";
CREATE TRIGGER "Matter_initialClaimedAmount_immutable"
BEFORE UPDATE ON "Matter"
FOR EACH ROW
EXECUTE FUNCTION "Matter_initialClaimedAmount_immutable"();

-- New writes must use one of the four approved priorities. NOT VALID keeps
-- historical rows inspectable without a rewrite while still enforcing inserts
-- and updated rows.
ALTER TABLE "Matter"
ADD CONSTRAINT "Matter_priority_check"
CHECK ("priority" IS NULL OR "priority" IN ('Low', 'Medium', 'High', 'Critical'))
NOT VALID;

-- Broaden the seeded allowlist only when the stored value is still the exact
-- pre-Phase-4 default. An administrator-edited value is never overwritten.
UPDATE "Setting"
SET "value" = '["pdf","doc","docx","xls","xlsx","jpg","jpeg","png","msg","eml"]'::JSONB
WHERE "key" = 'allowedFileExtensions'
  AND "value" = '["pdf","docx","xlsx","jpg","jpeg","png"]'::JSONB;
