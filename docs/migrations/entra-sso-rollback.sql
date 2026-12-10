-- Microsoft Entra SSO rollback (non-production rehearsal or approved rollback).
--
-- This script refuses to drop the schema while any Entra user, Microsoft
-- account or bound session exists. Deactivate/convert those identities first,
-- take a backup, and obtain the deployment owner's approval. It is destructive
-- by design and must never run automatically.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" WHERE "authSource" = 'ENTRA')
     OR EXISTS (SELECT 1 FROM "Account" WHERE "providerId" = 'microsoft')
     OR EXISTS (SELECT 1 FROM "Account" WHERE "entraTenantId" IS NOT NULL)
     OR EXISTS (SELECT 1 FROM "Session" WHERE "authIdentity" IS NOT NULL)
  THEN
    RAISE EXCEPTION
      'Entra SSO rollback refused: Entra users or Microsoft accounts still exist.';
  END IF;
END $$;

DROP TRIGGER IF EXISTS "Session_identity_binding_check" ON "Session";
DROP FUNCTION IF EXISTS "enforce_session_identity_binding"();
ALTER TABLE "Session" DROP COLUMN "authIdentity";

DROP INDEX "Account_entraTenantId_idx";
ALTER TABLE "Account" DROP COLUMN "entraTenantId";

DROP INDEX "User_authSource_idx";
ALTER TABLE "User" DROP COLUMN "authSource";

DROP TYPE "AuthSource";
