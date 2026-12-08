# Phase 6 Rollback Rehearsal (Non-Production)

**Date:** 2026-12-07
**Plan:** `docs/superpowers/plans/2026-12-07-better-auth-phase6.md`, Task 9
**Result:** **PASS** — forward → rollback → forward, including old-code login after rollback.

## Scope and safety

- Runtime: Node **v24.23.0**.
- Database: the disposable Docker `db-test` PostgreSQL only, at
  `127.0.0.1:55432` (`TEST_DATABASE_URL`).
- No production/staging database, no `.env` `DATABASE_URL`, no
  `MIGRATION_DATABASE_URL`, no production credential, no deployment, no
  cutover, and no production session invalidation.
- **6.17 remains deferred.**
- The rehearsal creates a random throwaway database
  `letters_phase6_rollback_test_<timestamp>_<random>` from the guarded
  `TEST_DATABASE_URL`, and drops it in `finally`.
- The old-code check runs in a throwaway git worktree at the commit **before**
  the Phase 6 schema commit. No file in the main worktree is modified by that
  check.

## Exact commands and results

```powershell
$env:Path = 'C:\Users\akashshah.os\AppData\Local\Temp\opencode\node-v24.23.0-win-x64;' + $env:Path
node -v
# v24.23.0

docker compose --profile test up -d --wait db-test
# feat-didactic-disco-db-test-1 ... 127.0.0.1:55432->5432/tcp

$env:TEST_DATABASE_URL = 'postgresql://letters_test:letters_test_local@127.0.0.1:55432/letters_test?schema=public'
$env:BETTER_AUTH_SECRET = 'test-only-better-auth-secret-000000000000'
$env:BETTER_AUTH_URL = 'http://localhost:3000'

npm run test:db -- tests/phase6-rollback.db.test.ts
# Test Files  1 passed (1)
# Tests       2 passed (2)
# Duration    18.45s

node scripts/verify-phase6-migration.mjs
# PASS: duplicate email backfill Dup@Example.test, 3 credential account(s),
#       legacy session token 00000000-0000-4000-8000-000000000010,
#       18 "User" foreign keys.
# elapsed: 1334 ms
```

## What the rehearsal proves

### 1. Rollback SQL is non-destructive to identity and history

`docs/migrations/phase6-better-auth-rollback.sql` was read by the test and
asserted to contain:

- **no** `DROP TABLE "User"`;
- **no** `DROP TABLE "Session"`;
- **no** `DROP COLUMN "passwordHash"`;
- explicit removal of only the additive `Account` / `Verification` tables and
  the Phase 6 columns.

### 2. Forward migration (before Phase 6 → Phase 6)

All pre-Phase-6 migrations were applied. The fixture then inserted:

- user `10000000-0000-4000-8000-000000000001` (`phase6-rollback`) with a real
  Argon2id hash;
- legacy UUID session `10000000-0000-4000-8000-000000000009`;
- scope grant `10000000-0000-4000-8000-000000000010`;
- audit row `10000000-0000-4000-8000-000000000011`;
- matter `10000000-0000-4000-8000-000000000012` and workflow history
  `10000000-0000-4000-8000-000000000013`.

After applying
`prisma/migrations/20261207120000_phase6_better_auth/migration.sql`:

- User UUID, username, display name, email, role, active flags and
  `passwordHash` were unchanged;
- grant, audit, matter and workflow-history snapshots were unchanged;
- exactly one credential `Account` existed for the user, with
  `accountId = userId`, `providerId = credential`, and `password` equal to
  `User.passwordHash`;
- `Session.token` was backfilled from the legacy UUID `Session.id`;
- `User` had **18** foreign keys (the 17 existing plus
  `Account_userId_fkey`);
- Better Auth `createAuth({ disabledPaths: [] })` signed in the fixture user
  and created a provider `Session` row.

### 3. Rollback (Phase 6 → old schema)

After `docs/migrations/phase6-better-auth-rollback.sql`:

- `Account` and `Verification` were gone;
- `User.authEmail`, `emailVerified`, `image`, `createdAt`, `updatedAt` were
  gone;
- `Session.token`, `createdAt`, `updatedAt` were gone;
- the `User` row, legacy `Session` row, scope grant, audit row, matter and
  workflow history still existed with identical values;
- `User` had exactly the **17** original foreign keys.

### 4. Old-code login after rollback

The test created a detached worktree at **bd1904b**, the parent of the Phase 6
schema commit (the last commit with the pre-Phase 6 auth code; no separate
Task 0 baseline commit exists in this worktree), generated its old Prisma
client, and ran an old-login probe against the throwaway database.

Old-login evidence:

```json
{
  "loginOk": true,
  "sessionIdIsUuid": true,
  "sessionUserId": "10000000-0000-4000-8000-000000000001",
  "currentUserId": "10000000-0000-4000-8000-000000000001",
  "providerTokenRejected": true
}
```

The old code signed in with the unchanged Argon2id hash, issued a UUID session
cookie, and validated that session. The opaque provider token issued before
rollback was rejected by the old UUID-session path.

### 5. Forward again (rollback → Phase 6)

The forward SQL was reapplied with the guarded script, not `migrate deploy`
(migration history still records the forward migration):

```powershell
node scripts/apply-sql.mjs prisma/migrations/20261207120000_phase6_better_auth/migration.sql
# Applied prisma/migrations/20261207120000_phase6_better_auth/migration.sql to the guarded test database.
```

After reapplication:

- identity and matter/history snapshots were still unchanged;
- `Account` and `Verification` existed again;
- the credential `Account` was restored with the same Argon2id hash;
- `Session.token` was backfilled again from `Session.id`;
- `User` again had 18 foreign keys;
- Better Auth signed in the fixture user again and created a new provider
  session.

## Cleanup state

- The throwaway database is dropped by the test in `finally`.
  `select datname from pg_database where datname like 'letters_phase6%'`
  returned no rows after the run.
- The throwaway baseline worktree is removed after the probe.
- `db-test` is stopped with `npm run test:db:down` after the independent
  verifier reruns this rehearsal.
- No production or shared database was contacted.

## Files

- `tests/phase6-rollback.db.test.ts` — rehearsal test.
- `docs/phase-6-rollback.md` — this report.
- Reused without modification: `scripts/apply-sql.mjs`,
  `scripts/verify-phase6-migration.mjs`,
  `docs/migrations/phase6-better-auth-rollback.sql`.
