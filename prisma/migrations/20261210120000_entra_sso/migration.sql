-- Microsoft Entra SSO additive schema.
--
-- This migration intentionally refuses to run if any Microsoft account is
-- already linked. Pre-existing Entra links must be reviewed and backfilled by
-- the operator before this migration is applied; an automatic merge would make
-- the `(tenantId, oid)` identity contract unverifiable.
--
-- No table is dropped or renamed. Existing users become LOCAL by the column
-- default. The password hash remains required for every user; ENTRA users
-- receive an undisclosed random Argon2id hash from the application.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Account" WHERE "providerId" = 'microsoft'
  ) THEN
    RAISE EXCEPTION
      'Entra SSO migration stopped: Microsoft accounts already exist. Review and backfill them before applying this migration.';
  END IF;
END $$;

CREATE TYPE "AuthSource" AS ENUM ('LOCAL', 'ENTRA');

ALTER TABLE "User"
  ADD COLUMN "authSource" "AuthSource" NOT NULL DEFAULT 'LOCAL';

CREATE INDEX "User_authSource_idx" ON "User"("authSource");

ALTER TABLE "Account"
  ADD COLUMN "entraTenantId" TEXT;

CREATE INDEX "Account_entraTenantId_idx" ON "Account"("entraTenantId");
