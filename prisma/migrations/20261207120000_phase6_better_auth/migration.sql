-- Phase 6 Better Auth additive schema and backfill.
--
-- Additive only: new provider columns on "User" and "Session", the provider
-- "Account" and "Verification" tables, one credential Account per existing
-- user, and a session-token backfill. No existing column is dropped or
-- renamed, none of the 17 "User"("id") foreign keys is redefined, and no
-- "User"."passwordHash", "User"."id" or history row is rewritten.
--
-- Apply with the migration owner via `prisma7 migrate deploy` against the
-- disposable test database only. This file is not idempotent and must not be
-- applied manually outside migration history.

-- Add the Better Auth mapping and provider-managed columns on "User".
ALTER TABLE "User"
  ADD COLUMN "authEmail" TEXT,
  ADD COLUMN "emailVerified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "image" TEXT,
  ADD COLUMN "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- "authEmail" is nullable and unique. Preserve the first existing email per
-- case-insensitive address; duplicates and blank addresses remain NULL so the
-- unique index can be created without inventing a deliverable address.
WITH ranked AS (
  SELECT "id", "email",
         row_number() OVER (PARTITION BY lower("email") ORDER BY "id") AS rn
  FROM "User"
  WHERE "email" IS NOT NULL AND btrim("email") <> ''
)
UPDATE "User" u SET "authEmail" = r."email"
FROM ranked r
WHERE u."id" = r."id" AND r.rn = 1;

CREATE UNIQUE INDEX "User_authEmail_key" ON "User"("authEmail");

-- Provider sessions need a signed token. Backfill the legacy UUID session id
-- so existing rows remain valid until the app seam is replaced.
ALTER TABLE "Session"
  ADD COLUMN "token" TEXT,
  ADD COLUMN "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "Session" SET "token" = "id"::text WHERE "token" IS NULL;
ALTER TABLE "Session" ALTER COLUMN "token" SET NOT NULL;
ALTER TABLE "Session" ALTER COLUMN "updatedAt" DROP DEFAULT;

CREATE UNIQUE INDEX "Session_token_key" ON "Session"("token");

-- Better Auth credential and provider accounts. This is the only new "User"
-- foreign key; it cascades because it is credential plumbing, not history.
CREATE TABLE "Account" (
  "id" UUID NOT NULL,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" UUID NOT NULL,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" TIMESTAMPTZ(3),
  "refreshTokenExpiresAt" TIMESTAMPTZ(3),
  "scope" TEXT,
  "password" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Account_providerId_accountId_key" ON "Account"("providerId","accountId");
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Verification storage for Better Auth. Phase 6 disables every flow that
-- writes it, but the provider expects the table to exist.
CREATE TABLE "Verification" (
  "id" UUID NOT NULL,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Verification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Verification_identifier_idx" ON "Verification"("identifier");

-- Preserve every existing Argon2id hash byte-for-byte by copying it into one
-- credential Account per user. No rehash, reset or plaintext export.
INSERT INTO "Account" ("id","accountId","providerId","userId","password","createdAt","updatedAt")
SELECT gen_random_uuid(), u."id", 'credential', u."id", u."passwordHash", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "User" u
WHERE NOT EXISTS (
  SELECT 1 FROM "Account" a
  WHERE a."providerId" = 'credential' AND a."accountId" = u."id"::text
);

-- Prisma owns "updatedAt" writes from here; only "createdAt" keeps its
-- database default. "Session"."updatedAt" was dropped above.
ALTER TABLE "User" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "Account" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "Verification" ALTER COLUMN "updatedAt" DROP DEFAULT;
