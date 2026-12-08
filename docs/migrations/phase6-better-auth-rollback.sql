-- Phase 6 Better Auth non-production rollback.
--
-- Removes the additive provider columns and tables created by
-- 20261207120000_phase6_better_auth. It never touches "User"."id",
-- "User"."passwordHash", "Session"."id", the 17 existing "User" foreign keys,
-- grants, audit rows or any other history.
--
-- Run only against the disposable test database:
--   node scripts/apply-sql.mjs docs/migrations/phase6-better-auth-rollback.sql
-- Migration history still records the forward migration, so reapply the
-- forward file with scripts/apply-sql.mjs rather than `migrate deploy`.

DROP TABLE IF EXISTS "Verification";
DROP TABLE IF EXISTS "Account";

DROP INDEX IF EXISTS "Session_token_key";
ALTER TABLE "Session"
  DROP COLUMN IF EXISTS "token",
  DROP COLUMN IF EXISTS "createdAt",
  DROP COLUMN IF EXISTS "updatedAt";

DROP INDEX IF EXISTS "User_authEmail_key";
ALTER TABLE "User"
  DROP COLUMN IF EXISTS "authEmail",
  DROP COLUMN IF EXISTS "emailVerified",
  DROP COLUMN IF EXISTS "image",
  DROP COLUMN IF EXISTS "createdAt",
  DROP COLUMN IF EXISTS "updatedAt";
