# Better Auth Phase 6 Non-Production Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement Better Auth 1.7.29 as the credential/session provider for this application in a disposable non-production database, preserving every existing authentication, lifecycle, audit and authorization control, and rehearse rollback.

**Architecture:** Keep the existing `User` UUID as canonical identity. Map Better Auth's core `User.name` to `User.displayName` and `User.email` to a new nullable unique `User.authEmail`; add provider `Session` fields and an `Account` table; backfill credential `Account.password` from the existing Argon2id `User.passwordHash`. Better Auth signs users in and issues a signed `letters_session` cookie; the application keeps its own login transaction for lockout, reads the provider session through a narrow seam, and continues to enforce idle timeout, forced change, admin reset/deactivation, audit and deny-wins RBAC.

**Tech Stack:** Node 24 LTS, Next.js 16.4.6 App Router (Proxy, Route Handlers, Server Actions), React 19.3, TypeScript 5, Prisma 7.10.1 with `prisma-client` + `@prisma/adapter-pg`, Better Auth 1.7.29 with `@better-auth/prisma-adapter` 1.7.29, Vitest 5.1, PostgreSQL 16 in Docker.

**Spec:** `docs/phase-5-better-auth-gate-report.md`; `PLAN.md` §9; `implementation.md` Phase 6; read-only Savant analysis of 2026-12-07 (Prisma 7.10.1, cross-spawn 7.1.2, Node 24, `name → displayName`, `email → authEmail`, disposable `db-test`).

---

## Authority and Scope

The user approved **non-production implementation plus rollback rehearsal**. This plan is the only artifact produced by the planning task; no implementation, package, schema, migration or database action has been performed.

Approved decisions carried forward:

- Default Prisma tooling is **7.10.1**; Better Auth is **1.7.29**; `cross-spawn` is **7.1.2**; runtime is **Node 24**.
- Better Auth maps `name → displayName` and `email → authEmail`; `authEmail` is **nullable and unique**.
- Add a **disposable Docker PostgreSQL `db-test` service**; use it for all Phase 6 validation.
- **No production credentials, production database, deployment or cutover.**
- Preserve the existing UUID `User.id`, all **17** existing `User` foreign keys and all history rows.
- Preserve lockout, idle timeout, forced password change, reset/deactivation, audit vocabulary, deny-wins RBAC and no public signup.
- **6.17 remains deferred:** no production cutover and no deliberate invalidation of production sessions. Rollback rehearsal is non-production only.

## Gate 2 Design Record (Approved Inputs)

| Decision                      | Chosen design                                                                                                                                                                                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Identity (6.14)               | A1: existing `User` UUID is canonical; no table replacement, no ID rewrite, all 17 existing FKs untouched.                                                                                                                                                                                                                     |
| Email/name (6.14)             | `user.fields.name = "displayName"`; `user.fields.email = "authEmail"`; `authEmail` is nullable and unique; no synthetic deliverable email; username remains the login identifier. If the installed 1.7.29 adapter rejects a null email on username sign-in, stop and escalate under 6.14; do not invent a deliverable address. |
| Username login                | `username({ displayUsername: false })`; existing `username` is the provider lookup field.                                                                                                                                                                                                                                      |
| Password (6.15)               | B1: preserve Argon2id hashes; backfill one credential `Account` per user with the same hash; custom `password.verify` uses `@node-rs/argon2`; no rehash/reset.                                                                                                                                                                 |
| Sessions/cookie (6.16)        | Provider session token replaces the UUID cookie value; signed `letters_session` (production `__Secure-letters_session`); app-owned `getCurrentUser` maps provider identity into the existing `CurrentUser`; Proxy remains presence-only.                                                                                       |
| Lockout/idle/lifecycle (6.16) | App-owned login transaction keeps lockout before provider sign-in; app-owned idle refresh/deletion; forced change, admin reset/deactivation and audit unchanged.                                                                                                                                                               |
| Authorization (6.16)          | `can()`/`scopeWhere()` remain authoritative; provider metadata never supplies role or grants.                                                                                                                                                                                                                                  |
| Endpoint hardening            | Public `/api/auth` route is read-only for sessions; every mutation is in `disabledPaths`; server-only `getInternalAuth()` is used by the app and never exported to a client.                                                                                                                                                   |
| Migration/rollback            | Additive provider columns/tables plus credential/session backfill; non-production forward/rollback/forward rehearsal; **6.17 cutover and production session invalidation remain deferred**.                                                                                                                                    |

## Global Constraints

- Node `>=24.11 <25` (`.nvmrc` = `24`); Docker `ARG NODE_VERSION=24`; CI `node-version: 24`. Do not run acceptance commands on Node 26.
- `prisma` and `@prisma/prisma7` are exactly `7.10.1`; `@prisma/client` and `@prisma/adapter-pg` stay `7.10.1`.
- `better-auth` and `@better-auth/prisma-adapter` stay exactly `1.7.29`.
- `overrides.cross-spawn` is exactly `7.1.2`; `npm audit --omit=dev` must show **0 critical**.
- Database access is only `TEST_DATABASE_URL` pointing at loopback `db-test`. Never use `DATABASE_URL` from `.env`, `MIGRATION_DATABASE_URL`, `letters_app`, staging or production.
- Never run `prisma db push`, `prisma migrate dev` or any migration against a non-test database. `prisma7 migrate deploy` with `DATABASE_URL=TEST_DATABASE_URL` is the only allowed migration command.
- Additive schema only: no `DROP`/rename of existing `User`, `Session` or the 17 `User` FK columns. New `Account` is the only new `User` FK; it may use `ON DELETE CASCADE` because it is credential plumbing, not history.
- Existing Argon2id hashes are preserved byte-for-byte. No rehash, mass reset, plaintext export or password logging.
- Lockout defaults are settings-driven: 5 failures / 900 s, range 1–100 / 60–604800 s.
- Idle timeout is settings-driven: default 1800 s, range 60–604800 s; cookie `Max-Age` stays 604800 s.
- Cookie attributes remain `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production; production name is `__Secure-letters_session`, development/test name is `letters_session`.
- `mustChangePassword` still redirects to `/change-password`; admin reset/deactivation still revoke every session; at least one active Super Admin remains.
- Audit action names are unchanged: `auth.login.failed`, `auth.login.locked`, `auth.login.succeeded`, `auth.logout`, `auth.password.changed`, `user.created`, `user.updated`, `user.password_reset`, `user.seeded`, plus existing `user.*`/`role.*`.
- `can()` and `scopeWhere()` remain the only authorization source. Provider metadata never supplies role, grants, `isActive`, `mustChangePassword` or `emailVerified`.
- No public signup, email verification, password-reset email, SSO, MFA or user deletion endpoints.
- Proxy remains a presence-only UX redirect; it never authorizes data.
- Every task starts in a **fresh session**, reads this task and the spec, and ends with an independent verifier session that does not edit.
- Do not commit `.env`, credentials, database dumps, `storage/`, `generated/` or the Gate 1R report unless Task 0 explicitly stages it.

## Prohibited Code Changes and Database Actions

| Prohibited                                                                                                        | Why                                    |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Any write to a production/staging database, production `DATABASE_URL`, `MIGRATION_DATABASE_URL` or `letters_app`  | No production authority; 6.17 deferred |
| `prisma db push`, `prisma migrate reset`, `prisma migrate dev` against a shared database                          | Destructive/drift risk                 |
| Dropping, renaming or rewriting `User.id`, `Session.id`, `User.passwordHash` or any of the 17 existing FK columns | Identity/history preservation          |
| Rehashing, resetting or exporting existing passwords; logging hashes or plaintext                                 | 6.15 preservation                      |
| Enabling `/sign-up/*`, email verification, password-reset email, SSO/MFA/account deletion                         | Scope exclusions and no public signup  |
| Moving `can`/`scopeWhere` decisions into `proxy.ts` or trusting provider role/grants                              | Deny-wins RBAC                         |
| Disabling lockout/idle/forced-change/admin revocation/audit to make Better Auth fit                               | 6.16 parity                            |
| Production cutover, production session invalidation, deployment or backup restore                                 | 6.17 deferred                          |
| `npm install --force` or `.npmrc` peer hacks                                                                      | Dependency policy                      |
| Editing the 17 existing FK definitions to “fix” migration order                                                   | History/identity risk                  |

## Review Focus

1. **Existing user with `email = null` or a duplicate email** — must still sign in by username; `authEmail` stays null and no unique-index failure occurs. Pinned by Task 3's backfill test and Task 5's login test.
2. **Locked or inactive user with a valid provider cookie** — must be rejected before any data is returned; lockout expiry must still follow `Setting`. Pinned by Task 5's lockout/inactive tests.
3. **Administrator changes idle timeout while a session is live** — shortening must expire/delete it; lengthening must extend an unexpired one; an expired session cannot be revived. Pinned by Task 5's idle tests.
4. **Direct `/api/auth/sign-up/email` or `/api/auth/sign-in/username` request** — must not create a user, bypass lockout or establish a privileged session. Pinned by Task 4's provider probe and Task 7's endpoint probe.
5. **Password reset/change and rollback** — `User.passwordHash` and `Account.password` stay identical; old code + old schema can sign in after rollback; provider-only sessions are invalid. Pinned by Task 6's dual-write test and Task 9's rehearsal.

## File Map

| Action | Path                                                                                                                                                                                                                                                                                                                                       | Responsibility                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Modify | `package.json`, `package-lock.json`                                                                                                                                                                                                                                                                                                        | Pin Prisma 7.10.1, Node 24, cross-spawn 7.1.2; test-db scripts     |
| Create | `.nvmrc`                                                                                                                                                                                                                                                                                                                                   | Node 24                                                            |
| Delete | `prisma.config.ts`, `db:contract` script, `@prisma/orm-postgres`, `temporal-polyfill`, `generated/prisma8` references                                                                                                                                                                                                                      | Park Prisma 8 RC default tooling                                   |
| Modify | `Dockerfile`, `tsconfig.json`, `eslint.config.mjs`                                                                                                                                                                                                                                                                                         | Remove Prisma 8 copies; Node 24                                    |
| Modify | `docker-compose.yml`, `.env.example`, `README.md`                                                                                                                                                                                                                                                                                          | Disposable `db-test`, auth env                                     |
| Create | `scripts/test-db-deploy.mjs`, `scripts/apply-sql.mjs`, `scripts/verify-phase6-migration.mjs`                                                                                                                                                                                                                                               | Guarded test DB migration/apply/verification                       |
| Modify | `prisma/schema.prisma`                                                                                                                                                                                                                                                                                                                     | `authEmail`, provider `Session` columns, `Account`, `Verification` |
| Create | `prisma/migrations/20261207120000_phase6_better_auth/migration.sql`                                                                                                                                                                                                                                                                        | Additive migration + backfill                                      |
| Create | `docs/migrations/phase6-better-auth-rollback.sql`                                                                                                                                                                                                                                                                                          | Non-production rollback                                            |
| Modify | `prisma/seed/seed.ts`, `prisma/seed/access.ts`                                                                                                                                                                                                                                                                                             | Create credential `Account` rows                                   |
| Modify | `app/(workspace)/admin/users/actions.ts`                                                                                                                                                                                                                                                                                                   | Create/reset dual-write `Account`                                  |
| Create | `lib/auth/better-auth.ts`, `lib/auth/provider.ts`                                                                                                                                                                                                                                                                                          | Provider config and narrow session seam                            |
| Create | `lib/auth/credential-account.ts`                                                                                                                                                                                                                                                                                                           | Credential account create/update/upsert                            |
| Create | `app/api/auth/[...all]/route.ts`                                                                                                                                                                                                                                                                                                           | Better Auth route, mutations disabled                              |
| Modify | `lib/auth/index.ts`, `lib/auth/actions.ts`, `lib/auth/session.ts`, `lib/auth/constants.ts`                                                                                                                                                                                                                                                 | App login/session/lifecycle seam                                   |
| Modify | `proxy.ts`                                                                                                                                                                                                                                                                                                                                 | Exclude `/api/auth`; keep presence-only                            |
| Modify | `.github/workflows/ci.yml`, `vitest.config.ts`                                                                                                                                                                                                                                                                                             | Node 24, auth test secret, test DB, test env setup                 |
| Create | `tests/setup.ts`                                                                                                                                                                                                                                                                                                                           | Test-only `BETTER_AUTH_SECRET`/`BETTER_AUTH_URL` before imports    |
| Create | `tests/toolchain.test.ts`, `tests/test-db-config.test.ts`, `tests/better-auth-schema.db.test.ts`, `tests/better-auth-migration.db.test.ts`, `tests/better-auth-config.test.ts`, `tests/better-auth-provider.db.test.ts`, `tests/better-auth-seam.db.test.ts`, `tests/better-auth-endpoints.db.test.ts`, `tests/phase6-rollback.db.test.ts` | Task tests                                                         |
| Modify | `tests/auth.db.test.ts`, `tests/first-login.test.ts`, `tests/proxy.test.ts`, `tests/seed.db.test.ts`, `tests/reset-application-data.db.test.ts`                                                                                                                                                                                            | Provider seam and Account fixtures                                 |
| Create | `docs/phase-6-verification.md`, `docs/phase-6-rollback.md`                                                                                                                                                                                                                                                                                 | Independent evidence                                               |

## Execution Protocol

1. Start each task in a fresh session. Read this file, the task, `PLAN.md` §9, `docs/phase-5-better-auth-gate-report.md` and the files named in the task.
2. Write the failing test first. Run the exact command and record the failure.
3. Implement only what the task names. Do not “fix” neighboring code.
4. Run the task's validation commands. If a pre-existing failure appears, record it and do not mask it.
5. Commit locally with the task's scoped files (no push, no PR, no deploy). If the operator's git policy forbids commits, record `git diff` and a `git stash create` SHA instead and use that as the rollback point.
6. Dispatch a **fresh verifier session** with the task, the diff and the validation commands. The verifier does not edit. A task is complete only when the verifier returns PASS with evidence.
7. If the verifier fails, repair only from its concrete evidence, re-run, then re-verify.

---

### Task 0: Baseline and Guardrails

**Files:** No code change. Record baseline in the task log.

**Interfaces:** None.

- [ ] Verify `git status --short`; preserve the existing Gate 1R changes to `package.json`, `package-lock.json` and untracked `docs/phase-5-better-auth-gate-report.md`. Do not discard them.
- [ ] Record `git rev-parse HEAD`, `node -v`, `npm -v`, `docker compose version`.
- [ ] Confirm no `.env` value points at production; confirm `TEST_DATABASE_URL` is unset or loopback.
- [ ] Create the baseline commit only if the operator allows commits: `git add package.json package-lock.json docs/phase-5-better-auth-gate-report.md && git commit -m "chore: record better-auth gate 1r baseline"`. This is the rollback point for Task 1.
- [ ] Verifier gate: fresh session confirms the baseline commit contains only the Gate 1R files and that no credential value is committed.
- [ ] Rollback: `git reset --soft HEAD~1` (or restore the recorded stash SHA).

---

### Task 1: Package and Toolchain Alignment

**Files:**

- Modify: `package.json`, `package-lock.json`, `Dockerfile`, `tsconfig.json`, `eslint.config.mjs`, `README.md`, `implementation.md`
- Create: `.nvmrc`, `tests/toolchain.test.ts`
- Delete from the default path: `prisma.config.ts`, `db:contract` script, `@prisma/orm-postgres`, `temporal-polyfill`, `generated/prisma8` references
- Modify: `.github/workflows/ci.yml`

**Interfaces:** None. The package manager is the interface.

**Test first (`tests/toolchain.test.ts`):**

- [ ] Assert `package.json.devDependencies.prisma === "7.10.1"`, `@prisma/prisma7 === "7.10.1"`, `@prisma/client === "7.10.1"`, `@prisma/adapter-pg === "7.10.1"`.
- [ ] Assert `better-auth === "1.7.29"` and `@better-auth/prisma-adapter === "1.7.29"`.
- [ ] Assert `overrides["cross-spawn"] === "7.1.2"` and `engines.node === ">=24.11 <25"`.
- [ ] Assert `.nvmrc` trims to `24`; `Dockerfile` contains `ARG NODE_VERSION=24`; CI contains `node-version: 24`.
- [ ] Assert `package.json` has no `@prisma/orm-postgres`, no `db:contract`, and no `prisma.config.ts` reference; `tsconfig.json`/`eslint.config.mjs` have no `generated/prisma8`.
- [ ] Read `package-lock.json`; assert `node_modules/prisma` version `7.10.1` and `node_modules/cross-spawn` version `7.1.2`.
- [ ] Run `npm test -- tests/toolchain.test.ts`. Expected: FAIL on Prisma 8.0.0-rc.36, cross-spawn 7.0.6, missing engines/.nvmrc.

**Implementation:**

- [ ] Set `prisma` to `7.10.1`; keep `@prisma/prisma7` `7.10.1` and `prisma7.config.ts` as migration owner.
- [ ] Add `"cross-spawn": "7.1.2"` beside the existing `effect` override.
- [ ] Add `"engines": { "node": ">=24.11 <25" }`; create `.nvmrc` with `24`.
- [ ] Delete `prisma.config.ts`, the `db:contract` script, `@prisma/orm-postgres`, `temporal-polyfill`, and `generated/prisma8` references in `tsconfig.json`, `eslint.config.mjs`, `Dockerfile` and `.dockerignore` if present.
- [ ] Update `Dockerfile` COPY lines to remove `prisma.config.ts`; keep `prisma7.config.ts`.
- [ ] Update `README.md` Node/test-db instructions and `implementation.md` to state that Prisma 8 RC contract tooling is parked and the default is Prisma 7.10.1.
- [ ] Update CI to `node-version: 24`, remove any `--legacy-peer-deps`, add `--config prisma7.config.ts` to every `prisma7` command, and add `BETTER_AUTH_SECRET` only in Task 4.
- [ ] Run these exact installs, then `npm ci` with no `--legacy-peer-deps`:
  ```powershell
  npm install --save-dev --save-exact prisma@7.10.1
  npm uninstall @prisma/orm-postgres temporal-polyfill
  npm install --save-exact better-auth@1.7.29 @better-auth/prisma-adapter@1.7.29
  npm install
  npm ci
  ```
  If `npm ci` still needs the flag, stop: the Prisma 8 removal is incomplete.

**Validation:**

```powershell
node -v
npm ci
npm ls prisma @prisma/client @prisma/prisma7 cross-spawn better-auth --depth=0
npm audit --omit=dev --json
npm test -- tests/toolchain.test.ts
npm run typecheck
```

Expected: Node `v24.x`; `prisma@7.10.1`; `cross-spawn@7.1.2`; audit `critical: 0`; test PASS; typecheck PASS.

**Independent verifier gate:** Fresh session inspects `git diff package.json package-lock.json`, confirms only the pins/removals above, reruns the commands, and confirms no `--force`, no `.npmrc`, no Prisma 8 default CLI.

**Rollback:** `git revert <task-commit>` (or restore the Task 0 stash), then `npm ci`. No database action.

---

### Task 2: Disposable Docker PostgreSQL `db-test`

**Files:**

- Modify: `docker-compose.yml`, `.env.example`, `README.md`, `package.json`, `tests/support/test-db.ts`
- Create: `scripts/test-db-deploy.mjs`, `tests/test-db-config.test.ts`

**Interfaces:**

```ts
// scripts/test-db-deploy.mjs
// Reads TEST_DATABASE_URL, refuses non-loopback/production-looking URLs,
// spawns: prisma7 migrate deploy --config prisma7.config.ts
// with DATABASE_URL set only in the child process.
```

**Test first (`tests/test-db-config.test.ts`):**

- [ ] Assert `docker-compose.yml` has a `db-test` service, `image: postgres:16`, `profiles: ["test"]`, a loopback-only port bound to `${TEST_POSTGRES_PORT:-5433}:5432`, a `tmpfs` for `/var/lib/postgresql/data`, and a `pg_isready` healthcheck.
- [ ] Assert no `postgres_data`/named volume is attached to `db-test`; teardown must discard data.
- [ ] Assert `.env.example` contains `TEST_POSTGRES_USER`, `TEST_POSTGRES_PASSWORD`, `TEST_POSTGRES_DB`, `TEST_POSTGRES_PORT=5433`, and `TEST_DATABASE_URL` using `127.0.0.1:5433` and a `_test` database.
- [ ] Assert `package.json` has `test:db:up`, `test:db:down`, `db:test:deploy`.
- [ ] Assert `tests/support/test-db.ts` and `scripts/test-db-deploy.mjs` reject a URL whose host is not `127.0.0.1`/`localhost`, whose database name does not contain `test`, or whose username is `letters_app`.
- [ ] Run `npm test -- tests/test-db-config.test.ts`. Expected: FAIL (service/scripts absent).

**Implementation:**

- [ ] Add `db-test` exactly as above with `POSTGRES_USER: ${TEST_POSTGRES_USER:-letters_test}`, `POSTGRES_PASSWORD: ${TEST_POSTGRES_PASSWORD:-letters_test_local}`, `POSTGRES_DB: ${TEST_POSTGRES_DB:-letters_test}`, `tmpfs`, healthcheck, and `profiles: ["test"]`.
- [ ] Add `test:db:up`: `docker compose --profile test up -d --wait db-test`.
- [ ] Add `test:db:down`: `docker compose --profile test rm -sf db-test`.
- [ ] Add `db:test:deploy`: `node scripts/test-db-deploy.mjs`.
- [ ] Add the URL guard to `tests/support/test-db.ts` and `scripts/test-db-deploy.mjs`. The guard must run before any query.
- [ ] Document that `db-test` is disposable and must never receive a production dump.

**Validation:**

```powershell
docker compose --profile test config
npm run test:db:up
npm run db:test:deploy
npm run test:db -- tests/auth.db.test.ts
npm run test:db:down
docker compose --profile test ps
```

Expected: config valid; `db-test` healthy; baseline DB tests PASS; after teardown no `db-test` container.

**Independent verifier gate:** Fresh session starts `db-test`, queries `SELECT current_database(), inet_server_addr()` and confirms `letters_test`/loopback, checks port 5433 is bound only to `127.0.0.1`, and confirms teardown leaves no container or volume.

**Rollback:** Remove the `db-test` service/scripts/env lines; `npm run test:db:down`. No host data remains.

---

### Task 3: Better Auth Mapping, Schema, Additive Migration and Backfill

**Files:**

- Modify: `prisma/schema.prisma`, `prisma/seed/seed.ts`, `prisma/seed/access.ts`, `scripts/reset-application-data.ts`, `tests/support/test-db.ts`
- Create: `prisma/migrations/20261207120000_phase6_better_auth/migration.sql`, `docs/migrations/phase6-better-auth-rollback.sql`, `scripts/apply-sql.mjs`, `scripts/verify-phase6-migration.mjs`
- Create: `tests/better-auth-schema.db.test.ts`, `tests/better-auth-migration.db.test.ts`

**Interfaces (Prisma):**

```prisma
model User {
  // existing fields unchanged
  authEmail      String?   @unique
  emailVerified  Boolean   @default(false)
  image          String?
  createdAt      DateTime  @default(now()) @db.Timestamptz(3)
  updatedAt      DateTime  @updatedAt @db.Timestamptz(3)
  accounts       Account[]
}

model Session {
  // existing fields unchanged
  token      String   @unique
  createdAt  DateTime @default(now()) @db.Timestamptz(3)
  updatedAt  DateTime @updatedAt @db.Timestamptz(3)
}

model Account {
  id                    String    @id @default(uuid()) @db.Uuid
  accountId             String
  providerId            String
  userId                String    @db.Uuid
  accessToken           String?
  refreshToken          String?
  idToken               String?
  accessTokenExpiresAt  DateTime? @db.Timestamptz(3)
  refreshTokenExpiresAt DateTime? @db.Timestamptz(3)
  scope                 String?
  password              String?
  createdAt             DateTime  @default(now()) @db.Timestamptz(3)
  updatedAt             DateTime  @updatedAt @db.Timestamptz(3)
  user                  User      @relation(fields: [userId], references: [id], onDelete: Cascade, onUpdate: Restrict)

  @@unique([providerId, accountId])
  @@index([userId])
}

model Verification {
  id         String   @id @default(uuid()) @db.Uuid
  identifier String
  value      String
  expiresAt  DateTime @db.Timestamptz(3)
  createdAt  DateTime @default(now()) @db.Timestamptz(3)
  updatedAt  DateTime @updatedAt @db.Timestamptz(3)

  @@index([identifier])
}
```

**Test first (`tests/better-auth-schema.db.test.ts`):**

- [ ] Query `information_schema.columns`: `User.authEmail` nullable, `User.emailVerified` not null default false, `User.image`, `User.createdAt`, `User.updatedAt`; `Session.token` not null, `Session.createdAt`, `Session.updatedAt`.
- [ ] Query constraints: `User_authEmail_key` unique; `Session_token_key` unique; `Account` unique `(providerId, accountId)`; `Account_userId_fkey` exists with `ON DELETE CASCADE`.
- [ ] Query `pg_constraint` for FKs referencing `"User"("id")`: exactly the **17 existing names** plus `Account_userId_fkey`; assert none of the 17 is missing or redefined.
- [ ] Assert every `User` created by the seed has exactly one `Account` with `providerId = 'credential'`, `accountId = user.id`, `password = User.passwordHash`; assert every `Session` has a non-null, unique `token`.
- [ ] Run `npm run test:db -- tests/better-auth-schema.db.test.ts`. Expected: FAIL (columns/tables absent).

**Test first (`tests/better-auth-migration.db.test.ts`):**

- [ ] Invoke `node scripts/verify-phase6-migration.mjs` and assert exit 0.
- [ ] The script creates a throwaway database, applies every migration before `20261207120000_phase6_better_auth`, inserts two users with the same email plus one user with null email, one legacy session, one `UserScopeGrant`, one `AuditEvent`, applies the Phase 6 migration, then asserts: exactly one duplicate gets `authEmail`, the other stays null, the null-email user stays null, credential accounts exist for all users with `password = User.passwordHash`, the legacy session token is `Session.id::text`, grant/audit IDs are unchanged, and the 17 FK names are unchanged.
- [ ] Run `npm run test:db -- tests/better-auth-migration.db.test.ts`. Expected: FAIL (migration/script absent).

**Implementation:**

- [ ] Add the Prisma fields/models above. Do not rename or remove any existing field.
- [ ] Write the additive migration:
  - Add the `User` columns:
    ```sql
    ALTER TABLE "User"
      ADD COLUMN "authEmail" TEXT,
      ADD COLUMN "emailVerified" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN "image" TEXT,
      ADD COLUMN "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
    ```
  - Backfill `authEmail` from `User.email` only for the first row per `lower(email)`:
    ```sql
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
    ```
  - Add the `Session` columns and backfill:
    ```sql
    ALTER TABLE "Session"
      ADD COLUMN "token" TEXT,
      ADD COLUMN "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
    UPDATE "Session" SET "token" = "id"::text WHERE "token" IS NULL;
    ALTER TABLE "Session" ALTER COLUMN "token" SET NOT NULL;
    ALTER TABLE "Session" ALTER COLUMN "updatedAt" DROP DEFAULT;
    CREATE UNIQUE INDEX "Session_token_key" ON "Session"("token");
    ```
  - After backfilling, drop the temporary defaults on the `@updatedAt` columns:
    ```sql
    ALTER TABLE "User" ALTER COLUMN "updatedAt" DROP DEFAULT;
    ALTER TABLE "Account" ALTER COLUMN "updatedAt" DROP DEFAULT;
    ALTER TABLE "Verification" ALTER COLUMN "updatedAt" DROP DEFAULT;
    ```
    `createdAt` keeps its `CURRENT_TIMESTAMP` default; Prisma/`@updatedAt` owns `updatedAt` for new writes.
  - Create `"Account"` exactly as:
    ```sql
    CREATE TABLE "Account" (
      "id" UUID NOT NULL DEFAULT gen_random_uuid(),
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
    ```
  - Create `"Verification"` exactly as:
    ```sql
    CREATE TABLE "Verification" (
      "id" UUID NOT NULL DEFAULT gen_random_uuid(),
      "identifier" TEXT NOT NULL,
      "value" TEXT NOT NULL,
      "expiresAt" TIMESTAMPTZ(3) NOT NULL,
      "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "Verification_pkey" PRIMARY KEY ("id")
    );
    CREATE INDEX "Verification_identifier_idx" ON "Verification"("identifier");
    ```
  - Backfill credentials exactly as:
    ```sql
    INSERT INTO "Account" ("id","accountId","providerId","userId","password","createdAt","updatedAt")
    SELECT gen_random_uuid(), u."id", 'credential', u."id", u."passwordHash", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM "User" u
    WHERE NOT EXISTS (
      SELECT 1 FROM "Account" a
      WHERE a."providerId" = 'credential' AND a."accountId" = u."id"
    );
    ```
  - No `DROP`, no FK rewrite, no change to `User.passwordHash`.
- [ ] Add `docs/migrations/phase6-better-auth-rollback.sql`: drop `Verification`, drop `Account`, drop `Session_token_key`, drop the three `Session` columns, drop `User_authEmail_key`, drop the five `User` columns. Do not touch `User.passwordHash`, `User.id`, `Session.id`, grants, audit or history.
- [ ] Add `scripts/apply-sql.mjs` using `pg` with the same loopback/`_test` guard; execute a SQL file inside one transaction.
- [ ] Add `scripts/verify-phase6-migration.mjs` as described; it must refuse non-loopback/`_test` URLs and must drop the throwaway database in `finally`.
- [ ] Update `prisma/seed/seed.ts` to create the admin's credential `Account` in the same transaction with the same hash.
- [ ] Update `prisma/seed/access.ts` to create missing credential accounts and update `Account.password` whenever it writes a new `User.passwordHash` (including `resetCredentials`).
- [ ] Update `scripts/reset-application-data.ts` only if needed; with `Account` cascade, user deletion removes accounts automatically. Add an assertion that no account remains for deleted users.
- [ ] Update every direct `db.session.create` fixture (at least `tests/auth.db.test.ts` and `tests/reset-application-data.db.test.ts`) to set a unique `token` (for example `randomUUID()`), because `Session.token` is now required and unique.
- [ ] Update `tests/support/test-db.ts` fixtures only if they need `Account` rows for login tests.

**Validation:**

```powershell
npm run db:validate
npm run test:db:up
npm run db:test:deploy
npm run test:db -- tests/better-auth-schema.db.test.ts tests/better-auth-migration.db.test.ts
$env:DATABASE_URL=$env:TEST_DATABASE_URL; npx prisma7 migrate diff --config prisma7.config.ts --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```

Expected: schema valid; tests PASS; drift exit 0.

**Independent verifier gate:** Fresh session runs `node scripts/verify-phase6-migration.mjs`, counts the 17 existing FK names against the Gate report list, confirms `Account` is the only new `User` FK, confirms no `DROP` of an existing column, and confirms `User.passwordHash` values are byte-identical before/after.

**Rollback:** `node scripts/apply-sql.mjs docs/migrations/phase6-better-auth-rollback.sql` against `TEST_DATABASE_URL`; assert the Phase 6 columns/tables are gone, `User`/`Session` rows and 17 FKs remain, then reapply the forward SQL with `node scripts/apply-sql.mjs prisma/migrations/20261207120000_phase6_better_auth/migration.sql` (not `migrate deploy`, because the migration history still records it). Never run the rollback against a shared database.

---

### Task 4: Better Auth Provider Config, Route and Cookie

**Files:**

- Create: `lib/auth/better-auth.ts`, `lib/auth/provider.ts`, `app/api/auth/[...all]/route.ts`, `tests/setup.ts`
- Modify: `lib/auth/constants.ts`, `lib/auth/session.ts`, `proxy.ts`, `.env.example`, `docker-compose.yml`, `Dockerfile`, `.github/workflows/ci.yml`, `vitest.config.ts`
- Create: `tests/better-auth-config.test.ts`, `tests/better-auth-provider.db.test.ts`
- Modify: `tests/proxy.test.ts`

**Interfaces:**

```ts
// lib/auth/constants.ts
export const SESSION_COOKIE_BASE_NAME = "letters_session";
export const SESSION_COOKIE_NAME =
  process.env.NODE_ENV === "production"
    ? "__Secure-letters_session"
    : "letters_session";

// lib/auth/provider.ts
export type ProviderSession = {
  sessionId: string;
  userId: string;
  token: string;
};
export async function signInWithUsername(input: {
  username: string;
  password: string;
}): Promise<ProviderSession>;
export async function getProviderSession(): Promise<ProviderSession | null>;
export async function revokeProviderSession(
  session: ProviderSession,
): Promise<void>;

// lib/auth/better-auth.ts
export function createAuth(overrides?: {
  disabledPaths?: string[];
}): ReturnType<typeof betterAuth>;
export function getAuth(): ReturnType<typeof betterAuth>; // public route, mutations disabled
export function getInternalAuth(): ReturnType<typeof betterAuth>; // server-only sign-in, no disabled paths
```

**Test first (`tests/better-auth-config.test.ts`):**

- [ ] `createAuth()` constructs with `user.modelName === "User"`, `user.fields.name === "displayName"`, `user.fields.email === "authEmail"`; `session.modelName === "Session"`, `session.fields.ipAddress === "ip"`; `account.modelName === "Account"`.
- [ ] `emailAndPassword.enabled === true`, `disableSignUp === true`, `requireEmailVerification === false`; `password.hash`/`password.verify` are the Argon2id helpers.
- [ ] `advanced.cookies.session_token.name === SESSION_COOKIE_BASE_NAME`; `advanced.useSecureCookies` is production-only; `session.expiresIn === 604800`; `session.disableSessionRefresh === true`.
- [ ] `disabledPaths` includes `/sign-up/email`, `/sign-in/email`, `/sign-in/username`, `/sign-out`, `/update-user`, `/change-password`, `/change-email`, `/request-password-reset`, `/reset-password`, `/is-username-available`, `/list-sessions`, `/revoke-session`, `/revoke-sessions`, `/revoke-other-sessions`, `/update-session`.
- [ ] Plugin order ends with `nextCookies()`; `username({ displayUsername: false })` is present.
- [ ] Run `npm test -- tests/better-auth-config.test.ts`. Expected: FAIL (module absent).

**Test first (`tests/better-auth-provider.db.test.ts`):**

- [ ] Create a user with `displayName`, null `authEmail`, `mustChangePassword = false`, and a credential `Account` whose `password` is an Argon2id hash.
- [ ] `const testAuth = createAuth({ disabledPaths: [] })`; `POST /api/auth/sign-in/username` with `origin: http://localhost:3000`, the seeded username/password returns 200 and a `Set-Cookie` whose name is `letters_session`; `GET /api/auth/get-session` with that cookie returns the user id; wrong password returns 401. Do **not** exercise sign-up success; `disableSignUp` must remain true even in the test config, and `User.roleId` has no provider default.
- [ ] Production config `POST /api/auth/sign-up/email` returns 404 and creates no row; this is the no-public-signup proof. `POST /api/auth/sign-in/username` also returns 404; `GET /api/auth/get-session` without a cookie returns 200 with null/empty session.
- [ ] `getInternalAuth().api.signInUsername({ body, headers: new Headers() })` returns a token; this is the server-side seam used by the app. The public `auth` route must never expose it.
- [ ] Cookie attributes: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=604800`; in `NODE_ENV=production` the name is `__Secure-letters_session` and `Secure` is present.
- [ ] Run `npm run test:db -- tests/better-auth-provider.db.test.ts`. Expected: FAIL.

**Implementation:**

- [ ] Add `tests/setup.ts` setting test-only defaults **before imports**: `process.env.BETTER_AUTH_SECRET ||= "test-only-not-a-production-secret-32chars"` and `process.env.BETTER_AUTH_URL ||= "http://localhost:3000"`. Add `setupFiles: ["./tests/setup.ts"]` to all three Vitest projects in `vitest.config.ts`. Do not use this value in compose or CI.
- [ ] `lib/auth/better-auth.ts`: add `import "server-only";`; lazy `getAuth()` (public, full `disabledPaths`) and `getInternalAuth()` (server-only, `disabledPaths: []`); `createAuth(overrides)` reads the env inside the function (no module-scope throw) and uses `prismaAdapter(db, { provider: "postgresql" })`, `baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000"`, `secret: process.env.BETTER_AUTH_SECRET` (throw if missing), `emailAndPassword: { enabled: true, disableSignUp: true, requireEmailVerification: false, password: { hash: hashPassword, verify: ({ hash, password }) => verifyPassword(hash, password) } }`.
- [ ] `user: { modelName: "User", fields: { name: "displayName", email: "authEmail" } }`; `session: { modelName: "Session", fields: { ipAddress: "ip" }, expiresIn: 604800, disableSessionRefresh: true }`; `account: { modelName: "Account" }`; `verification: { modelName: "Verification" }`.
- [ ] `advanced: { database: { generateId: "uuid" }, cookiePrefix: "letters", cookies: { session_token: { name: SESSION_COOKIE_BASE_NAME } }, useSecureCookies: process.env.NODE_ENV === "production", ipAddress: { ipAddressHeaders: ["x-forwarded-for"] } }`.
- [ ] `plugins: [username({ displayUsername: false, minUsernameLength: 3, maxUsernameLength: 64 }), nextCookies()]`.
- [ ] `disabledPaths` list exactly as tested; `trustedOrigins: [process.env.APP_ORIGIN ?? baseURL]` so the existing canonical origin remains authoritative when set.
- [ ] `lib/auth/provider.ts`: add `import "server-only";`; `signInWithUsername` calls `getInternalAuth().api.signInUsername({ body, headers: await headers() })`; then `const row = await db.session.findUnique({ where: { token: result.token }, select: { id: true } });` throw if missing; return `{ sessionId: row.id, userId: result.user.id, token: result.token }`. `getProviderSession` calls `getInternalAuth().api.getSession({ headers: await headers() })` and returns `{ sessionId: session.session.id, userId: session.session.userId, token: session.session.token }`. `revokeProviderSession` deletes the session row by `session.sessionId`. The public route never imports `getInternalAuth`.
- [ ] `app/api/auth/[...all]/route.ts`: `export const runtime = "nodejs";` and lazy `GET`/`POST` handlers calling `getAuth().handler(request)`. Do not add client-facing mutation methods.
- [ ] `proxy.ts`: add `api/auth` to the matcher exclusion so direct probes reach the handler; keep the presence-only redirect and cookie refresh.
- [ ] `.env.example`: add `BETTER_AUTH_SECRET` (local-only, at least 32 characters) and `BETTER_AUTH_URL=http://localhost:3000`; comments forbid production reuse.
- [ ] `docker-compose.yml` app env: `BETTER_AUTH_SECRET: ${BETTER_AUTH_SECRET:?...}` and `BETTER_AUTH_URL: ${BETTER_AUTH_URL:-http://localhost:${APP_PORT:-3000}}`.
- [ ] `Dockerfile` build stage: set a build-only placeholder `BETTER_AUTH_SECRET` only if `next build` evaluates the module; never copy it to the runtime stage.
- [ ] CI: set `BETTER_AUTH_SECRET` to a CI-only value; set `BETTER_AUTH_URL=http://localhost:3000`.

**Validation:**

```powershell
npm test -- tests/better-auth-config.test.ts
npm run test:db -- tests/better-auth-provider.db.test.ts
npm test -- tests/proxy.test.ts
npm run typecheck
```

**Independent verifier gate:** Fresh session runs the provider DB test and independently uses `fetch` against the Next dev server with `db-test`: production config returns 404 for sign-up/sign-in mutations, `GET /api/auth/get-session` returns 200/null, and the `Set-Cookie` from the test config has the required attributes.

**Rollback:** Delete the new provider/route files; restore `constants.ts`, `session.ts`, `proxy.ts`, `.env.example`, compose and CI. No database action.

---

### Task 5: App Auth Seam — Login, Session, Idle, Lockout, Forced Change, Logout

**Files:**

- Modify: `lib/auth/index.ts`, `lib/auth/actions.ts`, `lib/auth/session.ts`, `tests/auth.db.test.ts`, `tests/first-login.test.ts`
- Create: `tests/better-auth-seam.db.test.ts`

**Interfaces:**

```ts
export type LoginResult =
  | { ok: true; user: CurrentUser }
  | { ok: false; reason: "invalid_credentials" | "locked" };

export async function getCurrentUser(): Promise<CurrentUser | null>;
export async function requireUser(options?: {
  allowPasswordChange?: boolean;
}): Promise<CurrentUser>;
```

**Test first (`tests/better-auth-seam.db.test.ts` and updated existing tests):**

- [ ] Mock `@/lib/auth/provider` in DB tests: `signInWithUsername` creates/returns a `Session` row; `getProviderSession` returns the current fake session; `revokeProviderSession` deletes it.
- [ ] Create a credential `Account` for every DB-test fixture user that calls `changePassword` or the real provider path; add `token: randomUUID()` to every direct `Session` create.
- [ ] `login` success: provider is called only after the row-locked password check; a `Session` row with a non-UUID token exists; audit `auth.login.succeeded` has the user UUID.
- [ ] `login` wrong password: provider is **not** called; `failedLoginCount` increments; audit `auth.login.failed`; return `invalid_credentials`.
- [ ] `login` at threshold: `lockedUntil` set; return `locked`; provider not called; audit `auth.login.locked`.
- [ ] `login` inactive user: provider not called; `invalid_credentials`; audit `auth.login.failed` reason `inactive_user`.
- [ ] Provider rejects after the app verified (simulated): return `invalid_credentials`; write `auth.login.failed` reason `provider_rejected`; do not increment the failure count.
- [ ] `getCurrentUser` with a valid provider session returns the DB role/grants; with an opaque non-UUID cookie, UUID-shaped unknown cookie, forged/expired cookie, or deactivated user returns null.
- [ ] `getCurrentUser` shortening/lengthening `sessionIdleTimeoutSeconds` expires/extends the live session and deletes stale rows; an expired session cannot be revived.
- [ ] `mustChangePassword` still redirects to `/change-password`; `changePassword` updates both `User.passwordHash` and `Account.password`, keeps the current session, revokes others and writes `auth.password.changed`.
- [ ] `logout` deletes the provider session row, clears the cookie and writes `auth.logout`.
- [ ] `loginAction` uses `result.user` for `landingPathFor`, not a second `getCurrentUser()` read of an uncommitted cookie.
- [ ] Run `npm run test:db -- tests/better-auth-seam.db.test.ts tests/auth.db.test.ts tests/first-login.test.ts`. Expected: FAIL (provider seam/login result not implemented).

**Implementation:**

- [ ] `login()`:
  1. Trim username; load `Setting` policy.
  2. In `db.$transaction`, `SELECT ... FOR UPDATE` the user by username; unknown/inactive/locked handling and Argon2 verify exactly as today; on failure update counters + audit; on success reset counters and return `{ userId }`.
  3. After commit, call `signInWithUsername({ username, password })`; if it throws, audit `provider_rejected` and return `invalid_credentials`.
  4. Audit `auth.login.succeeded` in a transaction; load the full `CurrentUser` via a shared `loadCurrentUser(userId)` helper; return `{ ok: true, user }`.
- [ ] `loadCurrentUser(userId)` owns the existing role/custom-role/department/grants select and `mergeEffectiveAccess`.
- [ ] `getCurrentUser()`: `await connection()`; `getProviderSession()`; if null return null; query `Session` by `id`, require `userId` match and `isActive`; apply the existing guarded idle `updateMany`/stale delete; call `loadCurrentUser`.
- [ ] Remove `readSessionId`/`isSessionId`/`setSessionCookie` usage from `lib/auth/index.ts`; keep `clearSessionCookie` for logout. `lib/auth/session.ts` keeps cookie constants/clear only.
- [ ] `changePassword()` uses `getProviderSession()` for the current session; row-locks `User`; verifies current password; updates `User.passwordHash` and `Account.password`; deletes other `Session` rows; audits.
- [ ] `logout()` uses `getProviderSession()`; deletes the row; clears cookie; audits.
- [ ] `loginAction` redirects with `result.user`; do not call `getCurrentUser()` after login.

**Validation:**

```powershell
npm run test:db -- tests/better-auth-seam.db.test.ts tests/auth.db.test.ts tests/first-login.test.ts
npm test -- tests/auth-policy.test.ts tests/lockout.test.ts tests/password.test.ts tests/proxy.test.ts
npm run typecheck
```

**Independent verifier gate:** Fresh session uses a real `createAuth({ disabledPaths: [] })` session cookie to call `getCurrentUser`, then tampers with the cookie and confirms null; inspects `lib/auth/index.ts` for the order “lockout check → app verify → provider sign-in” and for no `isSessionId` UUID assumption.

**Rollback:** `git revert <task-commit>`; the old UUID session code returns. No database action beyond deleting test sessions.

---

### Task 6: Admin Lifecycle, Seed and Reset Dual-Write

**Files:**

- Modify: `app/(workspace)/admin/users/actions.ts`, `prisma/seed/seed.ts`, `prisma/seed/access.ts`, `scripts/reset-application-data.ts`, `Dockerfile`
- Modify: `tests/auth.db.test.ts`, `tests/seed.db.test.ts`, `tests/reset-application-data.db.test.ts`, `tests/admin-users.test.ts`

**Interfaces:** None new; reuse `createCredentialAccount(tx, userId, passwordHash)` and `updateCredentialPassword(tx, userId, passwordHash)` from `lib/auth/credential-account.ts`.

**Test first:**

- [ ] `createUserAction` creates exactly one `User` and one credential `Account` with the same Argon2id hash; `authEmail` equals the submitted email or null; audit `user.created` actor is the admin.
- [ ] Duplicate `authEmail` returns a user-facing error and creates no `User`/`Account`/audit row.
- [ ] `resetUserPasswordAction` updates both hashes, sets `mustChangePassword`, clears lockout, revokes all sessions, audits `user.password_reset`.
- [ ] `updateUserAction` deactivation revokes sessions and keeps `Account`; reactivation works; last active Super Admin guard still fails closed.
- [ ] `prisma/seed/seed.ts` creates the admin's credential `Account`; `prisma/seed/access.ts` creates accounts for new users and updates them on credential reset.
- [ ] `scripts/reset-application-data.ts` leaves no orphan `Account` rows after deleting non-admin users.
- [ ] Run `npm run test:db -- tests/auth.db.test.ts tests/seed.db.test.ts tests/reset-application-data.db.test.ts` and `npm test -- tests/admin-users.test.ts`. Expected: FAIL (Account rows absent).

**Implementation:**

- [ ] Add `lib/auth/credential-account.ts` with `createCredentialAccount`, `updateCredentialPassword` (upsert) and `getCredentialAccount`. Add `COPY lib/auth/credential-account.ts ./lib/auth/credential-account.ts` to the Dockerfile runtime stage because `prisma/seed` runs there with `tsx`.
- [ ] Use it in `createUserAction`, `resetUserPasswordAction`, `seed.ts`, `seed/access.ts`.
- [ ] Set `authEmail` in every user create/update that sets `email`; handle P2002 as a duplicate-email error.
- [ ] Keep all existing audit names, actor IDs and transaction boundaries.
- [ ] Do not change the last-admin guard or the session-revocation order.
- [ ] Add `Account` cleanup assertion to reset tests; rely on the cascade or delete explicitly if the cascade is not used.

**Validation:**

```powershell
npm run test:db -- tests/auth.db.test.ts tests/seed.db.test.ts tests/reset-application-data.db.test.ts
npm test -- tests/admin-users.test.ts
npm run typecheck
```

**Independent verifier gate:** Fresh session runs a create → reset → login → change-password sequence against `db-test`; asserts `User.passwordHash` and `Account.password` are equal after each step and that audit rows use the original actor UUID.

**Rollback:** `git revert <task-commit>`; accounts created in the test DB can be discarded by `npm run test:db:down` / `up`.

---

### Task 7: Endpoint, Audit and RBAC Hardening

**Files:**

- Modify: `lib/auth/better-auth.ts`, `app/api/auth/[...all]/route.ts`, `proxy.ts`, `lib/auth/index.ts`
- Create: `tests/better-auth-endpoints.db.test.ts`
- Modify: `tests/authz.test.ts`, `tests/proxy.test.ts`, `tests/audit.test.ts`

**Interfaces:** None new. The public surface is the route handler and `disabledPaths`.

**Test first:**

- [ ] With production `auth`, direct `POST /api/auth/sign-up/email` returns 404 and creates no `User`, `Session` or `Account` row.
- [ ] Direct `POST /api/auth/sign-in/username` returns 404 and does not create a session; the admin login Server Action still works through the server-only `getInternalAuth().api.signInUsername` seam.
- [ ] Direct `POST /api/auth/update-user`, `/change-password`, `/change-email`, `/request-password-reset`, `/reset-password`, `/is-username-available`, `/sign-out`, `/revoke-sessions` return 404.
- [ ] A direct body containing `roleId`, `isActive`, `mustChangePassword`, `emailVerified`, `scopeGrants` cannot set them; no privilege escalation.
- [ ] Forged/expired/malformed/UUID-shaped-unknown cookies return null from server verification; proxy still lets a cookie-only request through but `requireUser` rejects it.
- [ ] Audit rows still use the exact vocabulary and actor UUIDs for login success/failure/lock, logout, password change, reset, create and update.
- [ ] `can()`/`scopeWhere()` deny-wins tests and persona tests are unchanged; no role/grant is read from provider metadata.
- [ ] Run `npm run test:db -- tests/better-auth-endpoints.db.test.ts tests/auth.db.test.ts` and `npm test -- tests/authz.test.ts tests/proxy.test.ts tests/audit.test.ts`. Expected: FAIL (endpoint probes/guards absent).

**Implementation:**

- [ ] Ensure the production `disabledPaths` list covers every mutation above; keep `/get-session` enabled.
- [ ] Route handler exports only `GET`/`POST` and delegates to `getAuth().handler(request)` or `toNextJsHandler(getAuth())` created lazily inside the handler; no custom body parsing that bypasses Better Auth.
- [ ] `proxy.ts` matcher excludes `api/auth`; protected paths remain presence-only.
- [ ] `getCurrentUser` continues to load role/grants from the DB, never from `session.user` provider fields.
- [ ] Add tests that assert DB row counts before/after each direct probe.
- [ ] Do not add new audit actions; map provider outcomes into the existing vocabulary.

**Validation:**

```powershell
npm run test:db -- tests/better-auth-endpoints.db.test.ts tests/auth.db.test.ts
npm test -- tests/authz.test.ts tests/proxy.test.ts tests/audit.test.ts
npm run lint
```

**Independent verifier gate:** Fresh session starts the dev server against `db-test`, sends direct `curl`/`fetch` requests to every disabled path, records statuses and DB counts, and runs the existing AC-01/AC-08/AC-09/AC-13/AC-14 persona tests. No writes may occur from disabled paths.

**Rollback:** `git revert <task-commit>`; restore the matcher/disabled list. No database action.

---

### Task 8: Independent Verification (Fresh Session)

**Files:** Create `docs/phase-6-verification.md` only.

**Interfaces:** None.

- [ ] Fresh session with no prior context reads this plan, the diff and the Gate report. It does not edit code.
- [ ] Run and record:
  - `node -v` (24.x), `npm ci`, `npm run db:validate`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db`, `npm run build`.
  - `npm audit --omit=dev --json` (0 critical).
  - `npm run test:db:up`, `npm run db:test:deploy`, then the DB suites, then `npm run test:db:down`.
  - Migration drift: `$env:DATABASE_URL=$env:TEST_DATABASE_URL; npx prisma7 migrate diff --config prisma7.config.ts --from-config-datasource --to-schema prisma/schema.prisma --exit-code`.
- [ ] Verify identity: 17 existing FK names still present; `User.id` values and `User.passwordHash` values unchanged for fixture users; `Account` is the only new `User` FK.
- [ ] Verify controls: lockout threshold/duration; idle shorten/lengthen/expire; forced change; reset/deactivation revocation; last-admin guard; audit vocabulary; deny-wins RBAC; proxy presence-only; no public signup.
- [ ] Verify no production credentials/URLs in the diff, logs or committed files.
- [ ] Write PASS/FAIL per item with exact commands and outputs to `docs/phase-6-verification.md`.
- [ ] Verifier gate: another fresh reviewer reads the report and re-runs any failed/ambiguous item; repair only from concrete evidence.
- [ ] Rollback: none (read-only task). If verification fails, stop; do not proceed to Task 9 or any release.

---

### Task 9: Rollback Rehearsal (Non-Production Only)

**Files:**

- Create: `tests/phase6-rollback.db.test.ts`, `docs/phase-6-rollback.md`
- Reuse: `scripts/apply-sql.mjs`, `scripts/verify-phase6-migration.mjs`, `docs/migrations/phase6-better-auth-rollback.sql`

**Interfaces:**

```ts
// tests/phase6-rollback.db.test.ts
// Creates/uses a throwaway database; applies forward, seeds fixtures,
// applies rollback, asserts old schema/login, reapplies forward.
```

**Test first:**

- [ ] Assert `docs/migrations/phase6-better-auth-rollback.sql` exists and contains no `DROP TABLE "User"`, `DROP TABLE "Session"` or `DROP COLUMN "passwordHash"`.
- [ ] Run the rehearsal:
  1. Create a throwaway database from `TEST_DATABASE_URL` with the guard.
  2. Apply all migrations before Phase 6; insert a user with Argon2id hash, a session, a scope grant, an audit row, and a matter/history fixture.
  3. Apply the Phase 6 migration; assert the user UUID, grant/audit IDs and history are unchanged; assert one credential account with the same hash; assert login through `createAuth({ disabledPaths: [] })` works.
  4. Apply the rollback SQL; assert `Account`/`Verification` and Phase 6 columns are gone; assert `User`/`Session`/grant/audit/history rows remain; assert the old UUID-session login path (current HEAD code before Phase 6, in a throwaway worktree) still signs in with the same password.
  5. Assert provider-only sessions are invalid after rollback; reapply the Phase 6 SQL with `scripts/apply-sql.mjs` (not `migrate deploy`, because `_prisma_migrations` still records it) and assert login works again.
  6. Drop the throwaway database in `finally`.
- [ ] Run `npm run test:db -- tests/phase6-rollback.db.test.ts`. Expected: FAIL (script/SQL absent).

**Implementation:**

- [ ] Write the rehearsal test and `docs/phase-6-rollback.md` with exact commands, timings and results.
- [ ] Use a baseline worktree at the Task 0 commit for the old-code login check; set only its `TEST_DATABASE_URL` to the throwaway DB. Do not modify the main worktree.
- [ ] Do not touch production, do not invalidate production sessions, do not deploy. This is a rehearsal only; **6.17 remains deferred**.

**Validation:**

```powershell
npm run test:db -- tests/phase6-rollback.db.test.ts
node scripts/verify-phase6-migration.mjs
```

Expected: forward/rollback/forward PASS; old login PASS after rollback; provider-only sessions invalid; no production action.

**Independent verifier gate:** Fresh session reruns the rehearsal and checks the report's claims against `git`/DB evidence. It must confirm the 17 FKs and identity/history rows are unchanged and that no production credential was used.

**Rollback:** Drop the throwaway database; `npm run test:db:down`; no host or production changes.

---

## Definition of Done

- [ ] Tasks 1–7 implemented, each with a fresh verifier PASS.
- [ ] `db-test` is disposable, loopback-only, and torn down after every run.
- [ ] `prisma`/`@prisma/prisma7` 7.10.1; Better Auth 1.7.29; `cross-spawn` 7.1.2; Node 24.
- [ ] `name → displayName` and `email → authEmail` mapping proven; `authEmail` nullable unique.
- [ ] 17 existing `User` FKs and all fixture `User.id`/history rows unchanged; `Account` is the only new `User` FK.
- [ ] Existing Argon2id hashes sign in unchanged; `Account.password` and `User.passwordHash` stay in sync.
- [ ] Lockout, idle timeout, forced change, reset/deactivation, audit vocabulary, deny-wins RBAC, proxy presence-only and no public signup all proven.
- [ ] Direct provider mutation endpoints return 404 and create no rows.
- [ ] Task 8 independent verification report PASS.
- [ ] Task 9 rollback rehearsal PASS, including old-code login after rollback.
- [ ] No production credentials, database, migration, cutover, session invalidation or deployment; **6.17 remains deferred**.
