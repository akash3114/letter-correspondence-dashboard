# Phase 5 — Gate 1 Better Auth Compatibility Spike Report

**Status:** Read-only Gate 1 inspection complete (Gate 1a). Compatibility sign-off is **not** granted (Gate 1b deferred to Gate 1R).
**Gate 1R:** Executed 2026-12-07 in this same worktree; see §13. Installed-package import, adapter construction and Next handler construction are proven; full compatibility sign-off is still **not** granted.
**Date:** 2026-12-07
**Repository:** `D:\github-copilot\copilot-worktrees\letter-correspondence-dashboard\feat-didactic-disco`
**Branch:** `feat/implement-auth-phases`
**Baseline SHA:** `76a6558237d09d3185a15b2a1e6af3afab4b22be`
**Baseline commit:** `Merge pull request #23 from akash3114/feat/phase-4-sharepoint-graph-1ce`
**Working tree at start:** clean (`git status --porcelain` produced no output).
**Scope:** PLAN.md §9 / implementation.md Phase 5, Gate 1 only.
**Prepared with:** `opencode-go/deepseek-v4.1-flash` (primary execution model). No subagent or model handoff was used.

---

## 0. Authority, resolved gates and hard boundaries

This report records a **read-only compatibility spike**. It is not implementation authorization.

Gate positions applied to this read-only report:

| Decision | Resolved position used here                                                                                                                                                                                                                                |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.13     | Position supplied for this work: a **read-only spike only**. No package, lockfile, schema, code, credential or deployment action is authorized. `PLAN.md` §6 still states 6.13–6.17 remain open until recorded in an approval record.                      |
| 6.14     | Position supplied for this work: the existing `User` UUID is canonical. All 17 `User`-referencing foreign keys and all history rows must keep the same user IDs.                                                                                           |
| 6.15     | Position supplied for this work: preserve Argon2id hashes **if and only if** custom verification is proven. Rehash or admin-led reset remains a separately approved exception.                                                                             |
| 6.16     | Position supplied for this work: preserve the current controls or prove approved equivalents: lockout, idle timeout, forced password change, admin reset/deactivation, session revocation, audit vocabulary, deny-wins authorization and proxy-as-UX-only. |
| 6.17     | Position supplied for this work: defer cutover. No migration, session invalidation, production deploy or backup/restore action is authorized by this report.                                                                                               |

These are working positions for scope control, not a signed repository approval record. They must not be interpreted as Gate 1R, Gate 2, package, migration or cutover authorization.

**Hard boundary observed:** no dependency install, no `package.json` or `package-lock.json` change, no Prisma schema or migration change, no application/test/env change, no database connection or migration, no test suite that mutates state, no commit, no push and no deploy. The only write in this task is this report.

---

## 1. Baseline and exact installed versions

### 1.1 Git baseline

```text
git rev-parse HEAD
76a6558237d09d3185a15b2a1e6af3afab4b22be

git branch --show-current
feat/implement-auth-phases

git status --porcelain=v1
(no output)
```

### 1.2 Exact versions at the pinned stack

| Component              |   `package.json` declaration | `package-lock.json` | Installed `node_modules/<pkg>/package.json` | Evidence note                                                       |
| ---------------------- | ---------------------------: | ------------------: | ------------------------------------------: | ------------------------------------------------------------------- |
| Next.js                |                     `16.4.6` |            `16.4.6` |                                    `16.4.6` | `package.json:50`; lockfile v3; installed package read directly     |
| React                  |                     `19.3.0` |            `19.3.0` |                                    `19.3.0` | `package.json:52`                                                   |
| React DOM              |                     `19.3.0` |            `19.3.0` |                                    `19.3.0` | `package.json:53`                                                   |
| `@prisma/client`       |                     `7.10.1` |            `7.10.1` |                                    `7.10.1` | `package.json:42`; Prisma 7 runtime client                          |
| `@prisma/adapter-pg`   |                     `7.10.1` |            `7.10.1` |                                    `7.10.1` | `package.json:41`                                                   |
| `@prisma/prisma7`      |                     `7.10.1` |            `7.10.1` |                                    `7.10.1` | `package.json:44`; preserved Prisma 7 CLI alias                     |
| `prisma` (default CLI) |                `8.0.0-rc.36` |       `8.0.0-rc.36` |                               `8.0.0-rc.36` | `package.json:69`; **not** the Prisma 7 CLI                         |
| `@prisma/orm-postgres` |                `8.0.0-rc.25` |       `8.0.0-rc.25` |                               `8.0.0-rc.25` | `package.json:43`; installed but not used by routes                 |
| `@node-rs/argon2`      |                     `^2.2.2` |             `2.2.2` |                                     `2.2.2` | `package.json:40`; current Argon2id provider                        |
| `@types/node`          |                   `^24.19.4` |           `24.19.4` |                                   `24.19.4` | Declaration targets Node 24 types                                   |
| Node.js runtime        |           no `engines` field |                   — |                                           — | Observed `v26.12.0`; README targets Node 24 LTS (`README.md:15-17`) |
| npm                    |                            — |                   — |                                           — | Observed `11.20.0`                                                  |
| Prisma generator       | `provider = "prisma-client"` |                   — |                                           — | `prisma/schema.prisma:1-4`; output `../generated/prisma`            |

Lockfile format: `lockfileVersion 3`.

`package.json` line references in this table are the post-Gate 1R working-tree manifest. Baseline (HEAD) ranges are recorded in §2.1 and §7.

**Important version correction:** PLAN.md treats “Prisma 7.10.1” as one uniform pin. The actual repository has a split stack: the runtime client and the preserved Prisma 7 CLI alias are `7.10.1`, while the default `prisma` CLI is `8.0.0-rc.36` and `@prisma/orm-postgres` is `8.0.0-rc.25`. Better Auth’s Prisma adapter documentation explicitly says Prisma ORM 8 is not supported yet. The repository’s use of a Prisma 8 RC CLI alongside a Prisma 7 client is therefore a compatibility risk that must be tested, not assumed safe.

**Environment correction:** PLAN.md and implementation.md describe the target as Node 24. The actual runtime here is Node `v26.12.0`. Better Auth compatibility rows below are therefore marked **Unverified** for the exact runtime, not silently treated as Node 24.

---

## 2. Better Auth footprint inventory

### 2.1 Result: no Better Auth footprint

| Surface                     | Result                                                                       | Evidence                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `package.json` dependencies | No `better-auth`, `@better-auth/*` or `better-auth/*` package                | Baseline (HEAD) manifest: `package.json:38-55` dependencies; `:57-72` devDependencies. Post-Gate 1R ranges are in §13.6. |
| `package-lock.json`         | **0** package entries whose path contains `better-auth`                      | Read lockfile with Node; `better-auth entries 0`                                                                         |
| `node_modules`              | No `node_modules/better-auth` directory                                      | Direct filesystem check                                                                                                  |
| API route                   | No `app/api/auth` directory                                                  | `app/api` contains only `documents`, `export`, `health`, `uploads`                                                       |
| Prisma schema               | No Better Auth `user`, `session`, `account`, `verification` tables or fields | `prisma/schema.prisma`; current `User` at `:223-261`, `Session` at `:300-311`                                            |
| Application imports         | No source import of `better-auth`                                            | Repository grep: matches only PLAN.md, implementation.md, docs and `techstack.md:9`                                      |
| Environment                 | No `BETTER_AUTH_SECRET` or auth URL variables                                | `.env.example:1-94`                                                                                                      |
| Tests                       | No test references Better Auth                                               | `tests/**` inventory and grep                                                                                            |
| Documentation               | `techstack.md:9` records only “Better Auth planned later”                    | `techstack.md:9`                                                                                                         |

**Conclusion:** at the baseline SHA, Better Auth is not installed, configured, routed or modelled. This is consistent with PLAN.md §9.1. The stale part of the plan is the **count and citations**, not the “not installed” conclusion.

---

## 3. Identity inventory — 17 `User` foreign keys

### 3.1 Count and method

The current schema and migrations contain **17** foreign keys whose referenced table is `"User"("id")`. A read-only SQL scan returned exactly 17:

```powershell
(Select-String -Path prisma/migrations/*/migration.sql -Pattern 'REFERENCES "User"\("id"\)' | Measure-Object).Count
17
```

This supersedes PLAN.md’s earlier count of **11** `User` foreign keys. The increase comes from the Phase 3 workflow configuration/routing tables added after that count was written.

### 3.2 The 17-FK inventory

All 17 use `ON DELETE RESTRICT ON UPDATE RESTRICT`. No `User` FK cascades.

|   # | Referencing table.column            | Nullable? | Constraint                               | Migration location                                               |
| --: | ----------------------------------- | --------- | ---------------------------------------- | ---------------------------------------------------------------- |
|   1 | `UserScopeGrant.userId`             | NOT NULL  | `UserScopeGrant_userId_fkey`             | `20261125123133_init/migration.sql:458`                          |
|   2 | `Session.userId`                    | NOT NULL  | `Session_userId_fkey`                    | `20261125123133_init/migration.sql:470`                          |
|   3 | `Matter.ownerUserId`                | NULL      | `Matter_ownerUserId_fkey`                | `20261125123133_init/migration.sql:488`                          |
|   4 | `Matter.hoHandlerUserId`            | NULL      | `Matter_hoHandlerUserId_fkey`            | `20261125123133_init/migration.sql:491`                          |
|   5 | `Matter.createdBy`                  | NOT NULL  | `Matter_createdBy_fkey`                  | `20261125123133_init/migration.sql:500`                          |
|   6 | `Matter.updatedBy`                  | NOT NULL  | `Matter_updatedBy_fkey`                  | `20261125123133_init/migration.sql:503`                          |
|   7 | `Correspondence.createdBy`          | NOT NULL  | `Correspondence_createdBy_fkey`          | `20261125123133_init/migration.sql:515`                          |
|   8 | `Document.uploadedBy`               | NOT NULL  | `Document_uploadedBy_fkey`               | `20261125123133_init/migration.sql:530`                          |
|   9 | `AmountRevision.userId`             | NOT NULL  | `AmountRevision_userId_fkey`             | `20261125123133_init/migration.sql:539`                          |
|  10 | `WorkflowEvent.userId`              | NOT NULL  | `WorkflowEvent_userId_fkey`              | `20261125123133_init/migration.sql:554`                          |
|  11 | `AuditEvent.userId`                 | NULL      | `AuditEvent_userId_fkey`                 | `20261125123133_init/migration.sql:557`                          |
|  12 | `WorkflowConfigVersion.createdBy`   | NOT NULL  | `WorkflowConfigVersion_createdBy_fkey`   | `20261130090000_phase3_workflow_configuration/migration.sql:186` |
|  13 | `WorkflowConfigVersion.publishedBy` | NULL      | `WorkflowConfigVersion_publishedBy_fkey` | `20261130090000_phase3_workflow_configuration/migration.sql:189` |
|  14 | `WorkflowApprovalTarget.userId`     | NULL      | `WorkflowApprovalTarget_userId_fkey`     | `20261130090000_phase3_workflow_configuration/migration.sql:204` |
|  15 | `WorkflowApproval.userId`           | NOT NULL  | `WorkflowApproval_userId_fkey`           | `20261130090000_phase3_workflow_configuration/migration.sql:225` |
|  16 | `WorkflowStageDecision.userId`      | NOT NULL  | `WorkflowStageDecision_userId_fkey`      | `20261203090000_dynamic_workflow_routing/migration.sql:123`      |
|  17 | `WorkflowRoutingEvent.userId`       | NULL      | `WorkflowRoutingEvent_userId_fkey`       | `20261203090000_dynamic_workflow_routing/migration.sql:132`      |

**Not in the 17:** `User.roleId` references `Role`, `User.departmentId` references `Department`, and `User.customRoleId` references `CustomRole`. `WorkflowStageDecision.assigneeId` is a plain `TEXT` column with no foreign key (`20261203090000_dynamic_workflow_routing/migration.sql:52`), so it is not part of the identity FK inventory.

### 3.3 Identity conclusion

- Canonical identity is a UUID `User.id` (`prisma/schema.prisma:224`).
- Every account/history surface listed above points at that UUID.
- Any replacement of `User` with provider-shaped tables would require rewriting **17** foreign keys plus preserving history; this is the A3 option and remains not recommended under 6.14.
- The preferred direction remains A1 (canonical existing `User` with adapter mapping) or A2 (parallel provider identity linked one-to-one), as recorded in PLAN.md §9.4. Neither is proven at the installed stack.

---

## 4. Current auth/control baseline (what must not regress)

| Control                | Current implementation                                                                                                                                                         | Exact evidence                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Sign-in identity       | Trimmed username + password Server Action; admin-created usernames are lower-cased; unknown/inactive users return `invalid_credentials`                                        | `lib/auth/index.ts:69-184`; `app/(auth)/login/login-form.tsx:14-37`; `app/(workspace)/admin/users/actions.ts:83`        |
| Password hash          | Argon2id via `@node-rs/argon2`, `m=19456`, `t=2`, `p=1`; minimum 12 characters                                                                                                 | `lib/auth/password.ts:3,6,15-24`; `tests/password.test.ts:14-22`                                                        |
| Session store          | `Session` UUID primary key is used as the cookie value; `expiresAt`, `lastSeenAt`, `ip`, `userAgent`                                                                           | `prisma/schema.prisma:300-311`; `lib/auth/session.ts:8-18`                                                              |
| Cookie                 | `letters_session`, httpOnly, SameSite=Lax, `secure` in production, fixed 7-day `maxAge`                                                                                        | `lib/auth/session.ts:20-28`; `lib/auth/constants.ts:1`                                                                  |
| Idle timeout           | Settings-driven, server-enforced, sliding refresh with guarded `updateMany` and stale-row deletion                                                                             | `lib/auth/index.ts:186-297`; `lib/auth/policy.ts:1-19`                                                                  |
| Lockout                | `failedLoginCount`/`lockedUntil` on `User`, row-locked in login transaction; default 5 failures / 15 minutes                                                                   | `lib/auth/index.ts:79-150`; `lib/auth/lockout.ts:3-18`; `lib/settings.ts:21-28`                                         |
| Forced password change | `mustChangePassword` default true; `requireUser` redirects to `/change-password`; change clears flag and revokes other sessions                                                | `prisma/schema.prisma:236`; `lib/auth/index.ts:299-376`                                                                 |
| Admin lifecycle        | Admin create, update/deactivate, reset; deactivation/reset revoke all sessions; last active Super Admin guard                                                                  | `app/(workspace)/admin/users/actions.ts:77-283`                                                                         |
| Audit vocabulary       | `auth.login.failed`, `auth.login.locked`, `auth.login.succeeded`, `auth.logout`, `auth.password.changed`, `user.created`, `user.updated`, `user.password_reset`, `user.seeded` | `lib/auth/index.ts:91-176,366-398`; `app/(workspace)/admin/users/actions.ts:112-125,274-281`; `prisma/seed/seed.ts:381` |
| Authorization          | `can`/`scopeWhere` remain authoritative; provider must not supply role/grants                                                                                                  | `lib/authz.ts:108-135,211-250`; `lib/auth/index.ts:276-296`                                                             |
| Proxy                  | Presence-only cookie redirect and cookie refresh; never authorizes data                                                                                                        | `proxy.ts:5-44`                                                                                                         |
| Signup                 | No signup route or screen; only admin create                                                                                                                                   | `app/(auth)` contains only login and change-password; `app/(workspace)/admin/users/actions.ts:77-128`                   |

### 4.1 Intended test coverage (not executed here)

No tests were run. These files are evidence of intended coverage only:

- `tests/auth.db.test.ts:92-177` — login/session/logout, lockout threshold/duration, idle timeout shortening/lengthening.
- `tests/auth.db.test.ts:179-262` — admin reset session revocation, password-change revocation, audit rows.
- `tests/auth.db.test.ts:451+` — last active Super Admin guard.
- `tests/lockout.test.ts:4-27` — pure lockout threshold/duration.
- `tests/password.test.ts:8-23` — 12-character policy and `$argon2id$` hash/verify.
- `tests/proxy.test.ts:19-42` — presence-only redirect and cookie refresh.
- `tests/first-login.test.ts:125-341` — forced change, redirect safety, landing paths.
- `tests/auth-policy.test.ts` — settings bounds.
- `tests/seed.db.test.ts:51-76` — seeded user audit and Argon2id prefix.

---

## 5. Compatibility matrix at the pinned stack

### 5.1 Status rules used

- **Supported** — documented and proven against the exact installed package versions in this repository.
- **Unsupported** — a documented contradiction or a current-code assumption that cannot work without replacement.
- **Unverified** — documentation indicates a possible path, but no installed Better Auth package evidence exists at the exact versions, or no local runtime proof exists.

**No row is marked Supported.** Better Auth is not installed, so no Better Auth API, option, hook, adapter or schema has been exercised at the installed versions. Documentation-only claims are recorded as documentation, not support.

### 5.2 Matrix

|   # | Requirement                                                         | Gate 1 status                        | Documentation evidence (not proof)                                                                                                                                                                          | Current local source                                                                                                                           | Why this status                                                                                                                                                                             |
| --: | ------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|   1 | Canonical existing `User` UUID preserved across 17 FKs              | **Unverified**                       | `user.fields`/`user.modelName` mapping and `advanced.database.generateId: "uuid"` are documented (`/docs/reference/options`; `/docs/concepts/database#id-generation`)                                       | `prisma/schema.prisma:223-261`; 17 FKs in §3                                                                                                   | No installed adapter; no proof that an existing `User` table can be mapped while keeping all 17 FK targets unchanged.                                                                       |
|   2 | Adapter can map provider-required core fields onto existing columns | **Unverified**                       | `modelName` + `fields` mapping and `additionalFields` are documented (`/docs/reference/options`)                                                                                                            | `User` lacks `name`, `emailVerified`, `image`, `createdAt`, `updatedAt`; `Session` lacks `token`, `createdAt`, `updatedAt`, `ipAddress` naming | A mapping may require additive columns and a backfill. Exact mapping is not proven.                                                                                                         |
|   3 | Existing Argon2id hashes verify unchanged                           | **Unverified**                       | Custom `emailAndPassword.password.hash`/`.verify` documented, including an `@node-rs/argon2` example (`/docs/authentication/email-password#configuration`; `/docs/reference/options#emailandpassword`)      | `User.passwordHash` (`schema.prisma:226`); `lib/auth/password.ts:15-24`                                                                        | Better Auth stores credential passwords in an `account` row (`providerId = "credential"`), not on `User`. Existing hashes need account-row backfill or a custom adapter; neither is proven. |
|   4 | Prisma 7 adapter compatibility                                      | **Unverified**                       | Adapter guide uses Prisma 7 + PostgreSQL and `prismaAdapter(prisma, { provider: "postgresql" })` (`/docs/adapters/prisma`)                                                                                  | `@prisma/client` 7.10.1; generator `prisma-client`; `prisma7` scripts                                                                          | Exact `@better-auth/prisma-adapter` version is not installed. Prisma 7.10.1 + this generator + Node 26 are untested with the adapter.                                                       |
|   5 | Prisma 8 adapter path                                               | **Unsupported**                      | Adapter docs: “Prisma ORM 8 … is not supported by the adapter yet” (`/docs/adapters/prisma`)                                                                                                                | `prisma` CLI `8.0.0-rc.36`; `@prisma/orm-postgres` `8.0.0-rc.25`; client still `7.10.1`                                                        | A Prisma 8 adapter path cannot be claimed. The repo’s Prisma 8 RC CLI coexistence must be isolated from the adapter decision.                                                               |
|   6 | Next.js 16 App Router integration                                   | **Unverified**                       | `toNextJsHandler`, `auth.api.getSession({ headers })`, `nextCookies()` and Next 16 `proxy.ts` are documented (`/docs/integrations/next`)                                                                    | Next `16.4.6`; `proxy.ts:5-44`; Server Actions in `lib/auth/actions.ts`                                                                        | Documentation says Next 16 is compatible, but no Better Auth route/handler was installed or exercised at 16.4.6.                                                                            |
|   7 | Session token/cookie interoperates with current `letters_session`   | **Unsupported** as-is                | Better Auth uses an opaque, signed `session_token` cookie with `better-auth` prefix; cookie name/prefix/attributes are configurable (`/docs/concepts/cookies`; `/docs/concepts/session-management`)         | `isSessionId()` accepts only UUIDs (`lib/auth/session.ts:8-13`); cookie is `letters_session` (`lib/auth/constants.ts:1`)                       | A provider token is not a UUID and would be rejected by current code. This is a known replacement point, not a hidden blocker.                                                              |
|   8 | Native settings-driven idle timeout                                 | **Unsupported** as native equivalent | Better Auth has static `session.expiresIn`, `updateAge`, `disableSessionRefresh`; no documented per-request app-setting idle logic (`/docs/concepts/session-management`; `/docs/reference/options#session`) | `getAuthPolicy()` reads `Setting` per request (`lib/auth/settings.ts:5-12`); sliding refresh in `lib/auth/index.ts:186-297`                    | Native Better Auth expiry is configuration-time, not database-setting-time. Equivalent behaviour needs a custom wrapper or provider hooks, unverified.                                      |
|   9 | Native per-user lockout threshold/duration                          | **Unsupported** as native equivalent | Built-in rate limiting is documented, but not the current `failedLoginCount`/`lockedUntil` per-user model (`/docs/reference/options#ratelimit`)                                                             | `lib/auth/index.ts:79-150`; `lib/auth/lockout.ts:3-18`                                                                                         | Provider rate limiting is not the same control. A custom before/after hook or app-owned login wrapper must be proven; no proof yet.                                                         |
|  10 | Forced password change                                              | **Unverified**                       | `additionalFields` with `input: false` can expose server-owned fields (`/docs/concepts/database#extending-core-schema`)                                                                                     | `mustChangePassword` (`schema.prisma:236`); `requireUser` (`lib/auth/index.ts:299-308`)                                                        | Plausible via a server-owned field + wrapper, but mapping and session response behaviour are untested.                                                                                      |
|  11 | Admin create/reset/deactivate and session revocation                | **Unverified**                       | `revokeSessions`/`revokeOtherSessions` and database session storage are documented (`/docs/concepts/session-management`)                                                                                    | `app/(workspace)/admin/users/actions.ts:77-283`                                                                                                | Existing admin actions are app-owned. They must also revoke provider session rows; the transaction/dual-write behaviour is unproven.                                                        |
|  12 | Signup disabled and privilege fields not client-settable            | **Unverified**                       | `emailAndPassword.disableSignUp`, `disabledPaths`, and `additionalFields.input: false` are documented (`/docs/reference/options#emailandpassword`; `/docs/concepts/database`)                               | No signup route; admin-only create (`app/(workspace)/admin/users/actions.ts:77-128`)                                                           | A documented switch exists, but direct endpoint probes at the installed version have not been run.                                                                                          |
|  13 | Hooks and audit parity                                              | **Unverified**                       | `hooks.before/after`, `databaseHooks`, `ctx.context.returned`/`newSession` documented (`/docs/concepts/hooks`; `/docs/reference/options#hooks`)                                                             | `logAudit(tx, ...)` writes in the caller’s transaction (`lib/audit.ts:18-31`)                                                                  | Provider hooks may not run inside the application transaction. Same-row audit coupling and exact action names are unproven.                                                                 |
|  14 | Additive schema migration and rollback                              | **Unverified**                       | Better Auth CLI generates Prisma schema; Prisma migration is applied separately (`/docs/adapters/prisma#schema-generation--migration`)                                                                      | `prisma/schema.prisma`; `package.json:16-21`; existing migrations                                                                              | Additive migration is plausible, but no Better Auth schema was generated. Rollback rehearsal and backup evidence are absent.                                                                |
|  15 | Optional email + no `name` versus username plugin                   | **Unverified**                       | Username plugin signup requires `email` and `name`; plugin adds `username`/`displayUsername` fields (`/docs/plugins/username`)                                                                              | `email String?` non-unique; `displayName` only (`prisma/schema.prisma:227-228`)                                                                | Existing rows lack `name` and may lack email. A mapping/synthetic email is possible in principle, but not proven.                                                                           |
|  16 | Proxy remains presence-only and never authorizes data               | **Unverified**                       | Provider cookies must still be verified server-side; a cookie-existence check is not authorization (`/docs/integrations/next`)                                                                              | `proxy.ts:5-44`; protected route presence check and cookie refresh                                                                             | Provider integration must not move `can`/`scopeWhere` decisions into Proxy. Direct route/action probes are required in Gate 1R.                                                             |
|  17 | Deny-wins `can`/`scopeWhere` authorization remains authoritative    | **Unverified**                       | Provider identity may map into `CurrentUser`, but provider metadata must not supply role/grants                                                                                                             | `lib/authz.ts:108-135,211-250`; `lib/auth/index.ts:276-296`                                                                                    | Gate 1R must prove provider identity cannot elevate role, grants or scope and that current deny precedence is unchanged.                                                                    |

### 5.3 Matrix interpretation

- The matrix contains **no Supported row** because no Better Auth package exists at the pinned versions.
- The matrix contains four explicit **Unsupported** results: Prisma 8 adapter path, the current UUID-only session cookie assumption, native settings-driven idle timeout, and native per-user lockout. These are not proof that adoption is impossible; they are proof that **drop-in** adoption is not possible without replacement code or an approved equivalent.
- Every other row is **Unverified**, not because the documentation is silent, but because documentation alone is not installed-version proof.

---

## 6. Detailed findings

### 6.1 Identity and schema mapping

Current canonical identity is `User.id String @id @default(uuid()) @db.Uuid` (`prisma/schema.prisma:224`). The 17 FKs in §3 all target it. `User` currently has `username`, `passwordHash`, `displayName`, optional `email`, `roleId`, optional `departmentId`, optional `customRoleId`, `isActive`, lockout fields, `passwordChangedAt` and `mustChangePassword` (`prisma/schema.prisma:223-261`).

Better Auth’s core model expects a user record with at least `name`, `email`, `emailVerified`, `image`, `createdAt` and `updatedAt`, a session record with `token`, `userId`, `expiresAt`, `createdAt`, `updatedAt`, `ipAddress`, `userAgent`, and an `account` record holding credentials (`/docs/concepts/database`; `/docs/authentication/email-password`). The local `User` and `Session` do not carry all of those columns, and there is no `Account` table.

**Finding:** A1 (canonical `User` + field mapping + additive columns) is the least disruptive direction under 6.14, but it is **Unverified** until a sandbox proves that the adapter can map the missing fields without changing `User.id` or any of the 17 FK targets. A2 (parallel identity) remains a fallback but adds dual-write complexity.

### 6.2 Password and Argon2id

The current hash is produced by `hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 })` (`lib/auth/password.ts:6,15-17`) and verified by `verify(hash, password)` (`:19-24`). Existing hashes are Argon2id strings; `tests/password.test.ts:18` asserts the `$argon2id$` prefix.

Better Auth documents a custom password interface:

```ts
emailAndPassword: {
  password: {
    hash: async (password) => hashPassword(password),
    verify: async ({ hash, password }) => verifyPassword({ password, hash }),
  },
}
```

Source: `/docs/authentication/email-password#configuration` and `/docs/reference/options#emailandpassword`. Better Auth stores credential passwords in the `account` table with `providerId = "credential"`; it does not read `User.passwordHash` natively.

**Finding:** 6.15’s default (preserve Argon2id, no reset) remains technically plausible only if Gate 1R proves **both** of these:

1. Existing `User.passwordHash` values can be represented in credential `account` rows (backfill with the same hash string, no plaintext, no rehash), or the adapter can map the credential hash to the existing column.
2. The custom `verify` function receives the existing hash and succeeds unchanged.

Neither is proven. No bulk plaintext rehash is possible. B2/B3 (wrapper rehash-on-login or admin-led reset) remain explicit 6.15 exceptions, not defaults.

### 6.3 Prisma adapter and version surface

Better Auth’s adapter guide is written for Prisma 7 + PostgreSQL, uses `prismaAdapter(prisma, { provider: "postgresql" })`, and explicitly says Prisma ORM 8 is not supported (`/docs/adapters/prisma`).

The repository’s actual surface is mixed:

- Runtime client: `@prisma/client` `7.10.1`.
- Preserved Prisma 7 CLI: `@prisma/prisma7` `7.10.1`, invoked as `prisma7` by `package.json:16-21`.
- Default CLI: `prisma` `8.0.0-rc.36`.
- Prisma 8 runtime package: `@prisma/orm-postgres` `8.0.0-rc.25` (installed but not used by routes, per `implementation.md:17-25`).
- Generator: `provider = "prisma-client"`, output `../generated/prisma` (`prisma/schema.prisma:1-4`).

**Finding:** The adapter’s documented Prisma 7 path is directionally aligned with the runtime client, but the repository has Prisma 8 RC tooling alongside it. Gate 1R must prove the exact package set resolves without peer-dependency conflict and that the generator output is accepted by the adapter. The Prisma 8 adapter path is **Unsupported** and must not be used as the integration target.

### 6.4 Next.js integration

Better Auth documents `/api/auth/[...all]` with `toNextJsHandler`, server-side `auth.api.getSession({ headers: await headers() })`, `nextCookies()` for Server Actions, and Next 16 `proxy.ts` support (`/docs/integrations/next`). It also states that a cookie-existence check is not authorization.

The local app already has the correct architectural separation: `proxy.ts` only checks cookie presence and refreshes the cookie (`proxy.ts:5-44`), while `requireUser()` and `can`/`scopeWhere` perform server-side authorization (`lib/auth/index.ts:299-308`; `lib/authz.ts:108-135,211-250`).

**Finding:** The planned route shape is compatible in principle. At Next `16.4.6`, no Better Auth handler exists, so the integration is **Unverified**. `nextCookies()` will be required for Server Action sign-in/sign-out/change-password flows; whether the existing `redirect()`-based flows need restructuring must be proven in the sandbox.

### 6.5 Session token and cookie

Current session identity is the `Session.id` UUID and the cookie value is that UUID (`lib/auth/session.ts:8-18`; `lib/auth/index.ts:157-169`). Better Auth uses an opaque, signed `session_token` cookie, default prefix `better-auth`, and stores a separate `token` on the session row (`/docs/concepts/cookies`; `/docs/concepts/session-management`).

**Finding:** The current `isSessionId()` UUID regex (`lib/auth/session.ts:8-13`) will reject a provider token. This is an **Unsupported as-is** assumption and a required replacement point: server-side verification must move from UUID parsing to provider session lookup, and the cookie name/prefix/attributes must be configured or the app must adopt the provider cookie. This is exactly the kind of change PLAN.md §9.4 D anticipated; it is not a reason to weaken authorization because `proxy.ts` stays UX-only.

### 6.6 Idle timeout

Current idle policy is dynamic: `getAuthPolicy()` reads `Setting` per request (`lib/auth/settings.ts:5-12`), `getCurrentUser()` computes an idle cutoff, refreshes `lastSeenAt`/`expiresAt` with a guarded `updateMany`, and deletes stale rows (`lib/auth/index.ts:186-297`). Defaults are 1800 seconds, range 60–604800 (`lib/auth/policy.ts:1-19`; `lib/settings.ts:21-28`).

Better Auth’s documented session controls are `expiresIn`, `updateAge` and `disableSessionRefresh` (`/docs/concepts/session-management`; `/docs/reference/options#session`). These are configuration-time values, not per-request database settings.

**Finding:** Native idle parity is **Unsupported**. An equivalent requires a wrapper around `auth.api.getSession()` that applies the current `Setting`-driven idle cutoff and refresh/delete semantics. That wrapper is **Unverified** and must be part of Gate 1R, including the case where an administrator shortens or lengthens the timeout while sessions are live.

### 6.7 Lockout

Current lockout is per-user and transactional: `SELECT ... FOR UPDATE` on `User`, failed-count increment, `lockedUntil` at the configured threshold, audit `auth.login.locked`/`auth.login.failed`, and reset on successful login (`lib/auth/index.ts:79-150`). Defaults are 5 failures / 900 seconds (`lib/auth/policy.ts:1-7`; `lib/settings.ts:21-28`). Admin reset clears failure state (`app/(workspace)/admin/users/actions.ts:263-272`).

Better Auth documents rate limiting, not this per-user lockout model (`/docs/reference/options#ratelimit`).

**Finding:** Native lockout parity is **Unsupported**. A custom `hooks.before`/`hooks.after` implementation or an app-owned login wrapper is **Unverified**; the provider’s rate limiter is not an acceptable substitute for the current per-user control under 6.16.

### 6.8 Forced password change and admin lifecycle

Forced change is a database flag checked on every request: `mustChangePassword` defaults true (`prisma/schema.prisma:236`), `requireUser()` redirects to `/change-password` (`lib/auth/index.ts:304-306`), and `changePassword()` re-verifies the current password, revokes other sessions and clears the flag (`lib/auth/index.ts:310-376`).

Admin lifecycle is app-owned: create (`app/(workspace)/admin/users/actions.ts:77-128`), update/deactivate (`:130-245`), reset (`:247-283`). Deactivation and reset delete all `Session` rows (`:209-211`, `:273`). The last active Super Admin guard is at `:186-203`.

**Finding:** Forced change is **Unverified** but plausible via a server-owned `additionalFields` entry plus the existing `requireUser` wrapper. Admin lifecycle is **Unverified**: if Better Auth owns sessions, every admin reset/deactivation must also revoke provider sessions, and the dual-write must be proven atomic or at least fail-safe. No provider admin plugin is required or assumed.

### 6.9 Signup and privileged fields

There is no public signup route. `app/(auth)` contains only login and change-password. User creation exists only in the admin-only `createUserAction` (`app/(workspace)/admin/users/actions.ts:77-128`).

Better Auth documents `emailAndPassword.disableSignUp`, `disabledPaths`, and `additionalFields.input: false` for server-owned fields (`/docs/reference/options#emailandpassword`; `/docs/concepts/database#extending-core-schema`).

**Finding:** The documented switches exist, but direct endpoint probes are **Unverified**. Gate 1R must prove that `/sign-up/email` and any account-creating endpoint are disabled or unauthorized, and that a direct request cannot set `roleId`, grants, `isActive`, `mustChangePassword`, `emailVerified` or any privilege field. The existing admin-only path must remain the only user-creation path.

### 6.10 Hooks and audit

Current audit writes use `logAudit(tx, ...)` inside the caller’s transaction (`lib/audit.ts:18-31`). The action vocabulary is listed in §4.

Better Auth documents `hooks.before`/`hooks.after`, `databaseHooks`, and `ctx.context.returned`/`newSession` (`/docs/concepts/hooks`; `/docs/reference/options#hooks`). `databaseHooks` run after commit when the operation is transactional; they are not a drop-in replacement for same-transaction audit rows.

**Finding:** Audit parity is **Unverified**. The design must either keep application-owned operations writing `AuditEvent` in the same transaction, or prove that provider hooks can produce the same actor UUID, action string, entity and metadata. Provider-native telemetry or email is not an acceptable substitute.

### 6.11 Migration and rollback

Current migrations are additive Prisma SQL under `prisma/migrations/`; the database scripts use `prisma7` (`package.json:16-21`). Better Auth’s CLI can generate the provider schema, but it does not apply the migration; Prisma migration is a separate step (`/docs/adapters/prisma#schema-generation--migration`).

**Finding:** An additive provider-table migration is plausible but **Unverified**. No Better Auth schema was generated, no drift check was run, and no rollback rehearsal exists. Under 6.17, cutover is deferred; any future rollback must restore the pre-migration dump and invalidate provider-only sessions, while keeping the 17 FK identity rows intact. The existing operator backup procedure has no restore evidence (`docs/operator-runbook.md:§4`), so Gate 1R/2 cannot rely on it without a separate rehearsal.

---

## 7. Stale citation reconciliation

The following citations in PLAN.md/implementation.md are stale against the baseline SHA. They are recorded here so later phases do not copy them forward.

| Stale claim / citation                                              | Actual at baseline                                                                                                                              | Reconciliation                                                             |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `package.json:26-43` “no Better Auth package”                       | Baseline (HEAD) dependencies are `package.json:38-55`; devDependencies `:57-72` (post-Gate 1R ranges are in §13.6)                              | Substance is true at baseline, line range is stale.                        |
| `package.json:28-36` “Prisma … 7.10.1”                              | Baseline (HEAD) `@prisma/client`/`@prisma/adapter-pg`/`@prisma/prisma7` at `package.json:40-43`; default `prisma` CLI at `:67` is `8.0.0-rc.36` | Split the Prisma 7 client/CLI from the Prisma 8 RC CLI.                    |
| “11 `User`-referencing FKs” (PLAN §6.14, §9.4 A, correction log)    | **17** FKs, including Phase 3 workflow tables                                                                                                   | Use §3 inventory.                                                          |
| `schema.prisma:171-197` for `User`                                  | `User` is `prisma/schema.prisma:223-261`                                                                                                        | Citation stale.                                                            |
| `schema.prisma:235-246` for `Session`                               | `Session` is `prisma/schema.prisma:300-311`                                                                                                     | Citation stale.                                                            |
| `app/(app)/admin/users/actions.ts`                                  | `app/(app)` does not exist; actual file is `app/(workspace)/admin/users/actions.ts`                                                             | Path stale throughout PLAN §9 and §9.8.                                    |
| `app/(app)/admin/users/actions.ts:135-175` for deactivation         | Deactivation/update is `app/(workspace)/admin/users/actions.ts:130-245`; session revocation `:209-211`                                          | Citation stale.                                                            |
| `lib/auth/index.ts:253-262` for `requireUser`                       | `requireUser` is `lib/auth/index.ts:299-308`                                                                                                    | Citation stale.                                                            |
| `lib/auth/index.ts:174-251` for idle timeout                        | `getCurrentUser` sliding/idle logic is `lib/auth/index.ts:186-297`                                                                              | Citation stale.                                                            |
| `lib/auth/index.ts:100-143` for lockout                             | Lockout branch is `lib/auth/index.ts:112-150`; full login is `:69-184`                                                                          | Citation stale.                                                            |
| `lib/auth/index.ts:57-172` for login/audit                          | Login is `lib/auth/index.ts:69-184`; audit-related branches are `:91-176`                                                                       | Citation stale.                                                            |
| `lib/auth/index.ts:320-351` for password/audit                      | Password change is `lib/auth/index.ts:310-376`; logout/audit is `:378-398`                                                                      | Citation stale.                                                            |
| `app/(app)/admin/users/actions.ts:70-121` for create                | Create is `app/(workspace)/admin/users/actions.ts:77-128`                                                                                       | Citation stale.                                                            |
| `app/(app)/admin/users/actions.ts:123-193` for update/deactivate    | Update/deactivation is `:130-245`; last-admin guard is `:186-203`                                                                               | Citation stale.                                                            |
| `app/(app)/admin/users/actions.ts:195-231` for reset                | Reset is `app/(workspace)/admin/users/actions.ts:247-283`; session revocation is `:273`                                                         | Citation stale.                                                            |
| `lib/authz.ts:40-49,51-78` for authorization                        | `can` is `lib/authz.ts:108-135`; `scopeWhere` is `:211-250`                                                                                     | Citation stale.                                                            |
| `prisma/seed/seed.ts:193-200` for seeded user                       | Seeded-user audit/action code is `prisma/seed/seed.ts:379-385`                                                                                  | Citation stale.                                                            |
| `node_modules/` and generated Prisma client “absent” (PLAN §8/§9.7) | `node_modules` is present; Prisma client is generated under `generated/prisma` per `schema.prisma:3`                                            | Environment claim stale; tests still not run.                              |
| Node 24 target (`README.md:15-17`; implementation.md Phase 5)       | Runtime observed `v26.12.0`; `@types/node` `24.19.4`                                                                                            | Environment drift must be resolved before package compatibility is signed. |
| `techstack.md:9` “Argon2 password hashing”                          | Actual provider is Argon2id (`lib/auth/password.ts:6`; `tests/password.test.ts:18`)                                                             | Terminology stale; behaviour is Argon2id.                                  |
| `tests/auth.db.test.ts:385-419` for last-admin guard                | Last-admin guard test begins at `tests/auth.db.test.ts:451`                                                                                     | Citation stale.                                                            |

**Not stale:** “No Better Auth package, route or table” is still true. “No signup screen” is still true. “Email optional/non-unique and no `name`” is still true. “UUID session cookie” is still true.

---

## 8. Unresolved compatibilities and blocker owners

|   # | Unresolved compatibility                                                                      | Why it blocks sign-off                                                                  | Owner / decision                       |
| --: | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------- |
|   1 | Existing Argon2id hashes live on `User`, while Better Auth credentials live in `account` rows | 6.15 cannot be proven until a hash-preserving account-row/backfill path is exercised    | IT security + dependency owner (6.15)  |
|   2 | Current session cookie value is a UUID; provider token is opaque                              | Current `isSessionId()` rejects provider sessions; replacement verification is required | IT security + process owner (6.16)     |
|   3 | Provider core schema requires fields absent from `User`/`Session`/`Account`                   | Mapping may require additive columns and backfill; no proof yet                         | IT + business data owner (6.14)        |
|   4 | 17-FK identity preservation with existing UUIDs                                               | Any table replacement is a coordinated 17-FK/history migration; A1 mapping unproven     | IT + business data owner (6.14)        |
|   5 | Native idle timeout is not settings-driven                                                    | Current control is dynamic per request; provider config is static                       | IT security + process owner (6.16)     |
|   6 | Native lockout is not per-user transactional                                                  | Provider rate limiting is not equivalent                                                | IT security + process owner (6.16)     |
|   7 | Prisma 7.10.1 + `prisma-client` generator + Node 26 + Prisma 8 RC CLI coexistence             | Exact adapter package compatibility is untested; Prisma 8 adapter path unsupported      | Dependency owner (R15)                 |
|   8 | Email/name requirements versus optional email/no `name`                                       | Username plugin’s illustrated signup requires both; existing rows may not satisfy       | IT + business data owner (6.14)        |
|   9 | Signup disablement and privileged-field rejection                                             | Documented switches exist but direct endpoint probes are unrun                          | IT security + process owner (6.16/R18) |
|  10 | Audit parity and transaction coupling                                                         | Hooks/databaseHooks do not automatically preserve `logAudit(tx)` semantics              | IT security + process owner (6.16/R18) |
|  11 | Additive migration and rollback rehearsal                                                     | No provider schema generated; no restore evidence                                       | IT + business sponsor (6.17)           |

None of these is recorded as a proven fatal incompatibility. Each is recorded as an unresolved item that prevents a **Supported** status at the pinned stack.

---

## 9. Gate 1 exit decision

### 9.1 Gate 1a — read-only evidence

**PASS.** The repository was inspected read-only; the footprint, 17-FK identity inventory, current controls, exact versions and stale citations are recorded above.

### 9.2 Gate 1b — compatibility sign-off

**NOT PASS / DEFERRED.** A written compatibility matrix exists, but it cannot honestly certify support for any Better Auth-dependent requirement without an installed-package sandbox. The matrix therefore returns:

- **Unsupported** for the Prisma 8 adapter path, the current UUID-only session cookie assumption, native settings-driven idle timeout and native per-user lockout.
- **Unverified** for every other Better Auth-dependent row.
- **Supported** for none.

### 9.3 What Gate 1 does and does not authorize

- **Does:** record the read-only evidence, reconcile stale citations, and define the exact sandbox questions for Gate 1R.
- **Does not:** authorize Gate 2 design sign-off, any package install, any lockfile change, any schema/migration, any application code, any credential, any database action or any deployment.

### 9.4 Gate 1 conclusion

No documented incompatibility proves that adoption is impossible. The spike does prove that adoption cannot be a drop-in replacement: the current UUID cookie/session model, dynamic idle timeout, per-user lockout and `User.passwordHash` storage all require explicit replacement or wrapper work. Gate 2 must not begin until Gate 1R resolves the Unverified rows and records whether 6.15/6.16 require an approved exception.

---

## 10. Proposed Gate 1R — separately approved sandbox step

Gate 1R is **not authorized by this report** and is **not an installed-package step now**. It is a proposed, separately approved sandbox step.

### 10.1 Purpose

Convert the documentation-only matrix into installed-version evidence without touching this worktree’s dependencies, schema, code or database.

### 10.2 Preconditions

- Sponsor, IT security and the dependency owner approve a time-boxed sandbox under 6.13.
- Use an isolated copy/worktree and a disposable PostgreSQL database; no production credentials, no production dump, no real user data.
- Dependency owner owns the exact candidate package versions and reviews the lockfile diff and `npm audit --omit=dev`.
- No app code merge, no migration applied to a shared database, no deployment.

### 10.3 Minimum sandbox checks

1. Record sandbox baseline SHA and exact candidate versions for `better-auth`, `@better-auth/prisma-adapter` and any CLI package.
2. Install only in the sandbox; record `package-lock.json` diff and audit output; confirm the install does not modify this worktree.
3. Generate the Better Auth schema into the scratch database; compare it with the canonical `User`/`Session`/`Account`/`Verification` shape and list every additive column/table.
4. Create one existing-style user with an Argon2id `User.passwordHash`; backfill one credential `account` row with the same hash; prove custom `password.verify` logs that user in unchanged. Record whether the hash is read from `User` or `Account`.
5. Prove `User.id` remains the same UUID before/after; prove the 17 FKs still join; prove no FK is rewritten or dropped.
6. Prove server-side `getSession` rejects forged/expired/malformed/unknown tokens and that `proxy.ts` remains UX-only.
7. Prove custom cookie name/prefix/attributes and the `nextCookies()` Server Action flow; record actual `SameSite`, `Secure`, `HttpOnly` and `Max-Age` values at the installed version.
8. Prove dynamic idle-timeout parity with the current `Setting`-driven behaviour (shorten, lengthen, expire, cannot revive).
9. Prove per-user lockout parity (threshold, duration, admin reset, audit rows) or record that a custom wrapper/hook is required.
10. Prove forced-change and admin reset/deactivation session revocation, including dual-write behaviour.
11. Probe `/sign-up/email` and all account-creating endpoints directly; prove `disableSignUp`/`disabledPaths` behaviour and that `roleId`, grants, `isActive`, `mustChangePassword` and `emailVerified` cannot be client-set.
12. Prove hook/audit parity for login success/failure/lock, logout, password change/reset and user changes; record whether same-transaction audit is possible.
13. Prove the Prisma 7.10.1 adapter with the `prisma-client` generator and the repository’s Prisma 8 RC CLI coexistence; repeat on Node 24 and Node 26 and record the supported runtime.
14. Rehearse an additive migration and a rollback on the disposable database; record whether provider-only sessions are invalid after rollback and whether any user ID/grant/history row changes.
15. Produce a signed Gate 1R matrix with every row moved to **Supported**, **Unsupported** or a documented **Unverified** residual with an owner.

### 10.4 Gate 1R exit

- Every matrix row is resolved or explicitly escalated.
- If a required control is unsupported, escalate under 6.15/6.16 rather than weakening it.
- If Gate 1R passes, proceed to Gate 2 design sign-off (6.14–6.17), still with no production action.
- If Gate 1R fails, record the failing requirement and stop; do not install in this worktree or begin Gate 2.

---

## 11. No-action attestation and verification

### 11.1 Actions taken

- Read `PLAN.md` §9, `implementation.md`, `package.json`, `package-lock.json`, `prisma/schema.prisma`, all `prisma/migrations/*/migration.sql`, `lib/auth/*`, `app/(auth)/*`, `app/(workspace)/admin/users/actions.ts`, `proxy.ts`, `lib/audit.ts`, `lib/settings.ts`, `techstack.md`, `README.md`, `.env.example` and auth-related tests.
- Read Better Auth documentation through the configured Better Auth MCP (`/docs/adapters/prisma`, `/docs/authentication/email-password`, `/docs/integrations/next`, `/docs/plugins/username`, `/docs/reference/options`, `/docs/concepts/session-management`, `/docs/concepts/cookies`, `/docs/concepts/database`, `/docs/concepts/hooks`). Documentation was used as **documented evidence**, not installed-version proof.
- Read exact installed versions from `node_modules/*/package.json` and `package-lock.json`.
- Counted `REFERENCES "User"("id")` with a read-only PowerShell/Select-String query; result 17.
- Ran `git status`, `git diff`, `git rev-parse`, `node -v` and `npm -v`.

### 11.2 Actions explicitly not taken

- No `npm install`, `npm ci`, `npm update` or package-manager write.
- No edit to `package.json` or `package-lock.json`.
- No Prisma schema, migration, generate, validate, migrate, seed or `db push`.
- No application, test, env-var or configuration change.
- No database connection, query, migration, seed or test.
- No `npm test`, `npm run test:db`, `npm run db:*`, `npm run build`, `npm run lint`, `npm run typecheck` or `npm run format`.
- No commit, push, pull request, deploy or external write.
- No external credentials or production data used.

### 11.3 Changed files

At the end of this task, the only changed file is:

```text
docs/phase-5-better-auth-gate-report.md
```

`package.json`, `package-lock.json`, `prisma/schema.prisma`, migrations, application code, tests and `.env.example` remain unchanged.

---

## 12. Next required approval

**Gate 1R — separately approved read-only-to-sandbox compatibility step.**

Required approvers: **sponsor, IT security and dependency owner**, acting under resolved decision 6.13. Gate 1R must be approved as an isolated sandbox with its own worktree/copy and disposable database. It must not install packages into this worktree, must not modify this repository’s lockfile, and must not touch production.

Until that approval is recorded, the correct state is:

> **Gate 1a state (historical):** Better Auth was **not installed**; Gate 1 read-only evidence is complete; Gate 1 compatibility sign-off is **not** granted; Gate 2 design sign-off is **not** authorized; cutover remains deferred under 6.17. This state is superseded by the Gate 1R record in §13.

---

## 13. Gate 1R — installed-package compatibility execution record

**Executed:** 2026-12-07
**Repository/worktree:** `D:\github-copilot\copilot-worktrees\letter-correspondence-dashboard\feat-didactic-disco`
**Branch:** `feat/implement-auth-phases`
**Baseline SHA:** `76a6558237d09d3185a15b2a1e6af3afab4b22be`
**Execution model:** `opencode-go/deepseek-v4.1-flash`. No subagent or model handoff was used.
**Result:** **PASS-with-conditions** for the install/import/adapter-construction layer. Gate 1b compatibility sign-off is **not** granted; runtime parity remains unproven.

### 13.1 Exact approval and scope

The user explicitly approved package installation in **this same worktree**, not an isolated sandbox and not a disposable copy, for Gate 1R only. The approval covers:

- Installing the exact candidate Better Auth packages into this worktree.
- Updating only `package.json` and `package-lock.json`.
- Running import, adapter-construction and validation probes.
- Updating this report.

The approval does **not** cover Better Auth auth-code implementation, cutover, schema/migration changes, `.env` changes, application/test changes, database connections, or deployment. This record is a task-level approval for Gate 1R; it is not a signed 6.13–6.17 approval record.

**Hard boundaries observed:**

- No `prisma/schema.prisma`, migration, `lib/auth`, `app/api/auth`, `.env`, test or application-code edit.
- No `db:migrate`, `db:deploy`, `db:seed`, `test:db`, `auth migrate`, `create-admin`, or real-database connection.
- No `git checkout`, commit, push or deploy.
- The only persistent writes are `package.json`, `package-lock.json` and this report.

### 13.2 Candidate version decision

| Package                       | Selected version | Evidence                                                                                 |
| ----------------------------- | ---------------: | ---------------------------------------------------------------------------------------- |
| `better-auth`                 |         `1.7.29` | `npm view better-auth@1.7.29 dist-tags` returned `latest: 1.7.29`; no beta selected.     |
| `@better-auth/prisma-adapter` |         `1.7.29` | Same stable release line as `better-auth`; adapter peer metadata read from the registry. |
| `@better-auth/core`           |         `1.7.29` | Transitive dependency of `better-auth@1.7.29`; also an adapter peer.                     |
| `@better-auth/utils`          |          `0.5.1` | Transitive dependency of `better-auth@1.7.29`; satisfies adapter peer `^0.4.2            |     | ^0.5.0`. |

Registry peer metadata for `@better-auth/prisma-adapter@1.7.29`:

```json
{
  "prisma": "^5.0.0 || ^6.0.0 || ^7.0.0",
  "@prisma/client": "^5.0.0 || ^6.0.0 || ^7.0.0",
  "@better-auth/core": "^1.7.29",
  "@better-auth/utils": "^0.4.2 || ^0.5.0"
}
```

The Better Auth MCP documentation for the 1.7 line (`/docs/adapters/prisma`) states that the guide uses Prisma 7 and that “Prisma ORM 8 has a different client API and is not supported” by the adapter. This supports, but does not replace, the registry and runtime evidence below.

### 13.3 Dry-run and peer-conflict evidence

Command:

```powershell
npm install --dry-run --no-audit --no-fund better-auth@1.7.29 @better-auth/prisma-adapter@1.7.29
```

Result: **FAIL (expected), exit code 1** with `ERESOLVE`:

```text
npm error While resolving: letter-correspondence-dashboard@0.1.0
npm error Found: prisma@8.0.0-rc.36
npm error   dev prisma@"8.0.0-rc.36" from the root project
npm error   peerOptional prisma@"*" from @prisma/client@7.10.1
npm error Could not resolve dependency:
npm error peerOptional prisma@"^5.0.0 || ^6.0.0 || ^7.0.0" from better-auth@1.7.29
npm error Fix the upstream dependency conflict, or retry this command with --force
npm error or --legacy-peer-deps ...
```

The only reported conflict is the root `prisma@8.0.0-rc.36` CLI against the `better-auth`/adapter peer range `^5 || ^6 || ^7`. `@prisma/client@7.10.1` is inside the peer range and is satisfied. No second conflict was reported. Because the dry-run proves this is the only conflict, `--legacy-peer-deps` was used, **not** `--force`.

**P1 peer policy (recorded):** `--legacy-peer-deps` is an explicit Gate 1R exception caused by `prisma@8.0.0-rc.36`; `@prisma/client@7.10.1` satisfies the adapter/Better Auth peer range. The Gate 1R install policy is that `npm ci` requires `--legacy-peer-deps`; with that flag the lockfile is reproducible. `--force` is not used and no `.npmrc` is added.

Measured qualification (npm `11.20.0`, 2026-12-07): `npm ci --dry-run --legacy-peer-deps --ignore-scripts --no-audit --no-fund` exits `0` (§13.8). In a throwaway empty directory containing only this `package.json` and `package-lock.json`, `npm ci --ignore-scripts --no-audit --no-fund` also exited `0` and installed 847 packages, because `npm ci` installs the locked tree without re-resolving peers. That install is still peer-invalid at the `prisma@8.0.0-rc.36` edge (`npm ls` exits `1`), and any command that re-resolves peers (`npm install`) fails with `ERESOLVE` without the flag. The flag is therefore mandatory policy even though `npm ci` alone does not enforce the peer check.

### 13.4 Install commands and repair cycles

Primary install:

```powershell
npm install --save-exact --legacy-peer-deps --no-audit --no-fund better-auth@1.7.29 @better-auth/prisma-adapter@1.7.29
```

**Repair cycle 1 — `vite` peer pruning.** `--legacy-peer-deps` pruned `vite@8.3.8`, which npm 11 had auto-installed as a peer of `vitest@5.1.2`. `npm test` then failed with `ERR_MODULE_NOT_FOUND: Cannot find package 'vite'`. The exact version already present in the baseline lockfile was restored as an explicit dev dependency:

```powershell
npm install --save-dev --save-exact --legacy-peer-deps --no-audit --no-fund vite@8.3.8
```

**Repair cycle 2 — `temporal-polyfill` peer pruning.** `--legacy-peer-deps` also pruned `temporal-polyfill@1.0.8`, a non-optional peer of `@prisma/orm-postgres@8.0.0-rc.25`. `@prisma/orm-postgres/config` is imported by `prisma.config.ts:3-6`, so the peer is needed for the Prisma CLI config, not for application runtime code. The exact baseline version was first restored and was then moved to the dev dependency block:

```powershell
npm install --save-dev --save-exact --legacy-peer-deps --no-audit --no-fund temporal-polyfill@1.0.8
```

npm reported `Removing dependencies.temporal-polyfill in favor of devDependencies.temporal-polyfill`. `package.json:72` is now the single declaration; no duplicate `dependencies` entry remains. No application file imports `temporal-polyfill`.

Both repairs restore packages and versions that were already present at the baseline SHA as auto-installed peers; they do not introduce new software versions.

**npm install-scripts warning:** npm 11 reported that install scripts for `@prisma/engines@7.10.1`, `prisma@7.10.1` and `esbuild@0.28.2` were not covered by `allowScripts`. `db:validate`, `typecheck`, `test` and `lint` all passed without approving those scripts. A fresh CI install policy still needs a decision (§13.11, item 13).

### 13.5 Installed versions and resolution

| Component                     |     Installed | Resolution note                                                                        |
| ----------------------------- | ------------: | -------------------------------------------------------------------------------------- |
| Node.js                       |    `v26.12.0` | Runtime observed; target remains Node 24.                                              |
| npm                           |     `11.20.0` | Observed.                                                                              |
| `better-auth`                 |      `1.7.29` | Exact.                                                                                 |
| `@better-auth/prisma-adapter` |      `1.7.29` | Exact; also a dependency of `better-auth`.                                             |
| `@better-auth/core`           |      `1.7.29` | Deduped.                                                                               |
| `@better-auth/utils`          |       `0.5.1` | Deduped.                                                                               |
| `@prisma/client`              |      `7.10.1` | Deduped into the adapter/Better Auth subtree; satisfies peer.                          |
| `prisma` (default CLI)        | `8.0.0-rc.36` | **Invalid** against the adapter/Better Auth peer range.                                |
| `@prisma/prisma7`             |      `7.10.1` | Preserved Prisma 7 CLI; ships its own `prisma@7.10.1`.                                 |
| `@prisma/orm-postgres`        | `8.0.0-rc.25` | Unused by routes; `temporal-polyfill@1.0.8` restored as a dev dependency for its peer. |
| `vite`                        |       `8.3.8` | Explicit dev dependency (`package.json:74`); baseline version.                         |
| `temporal-polyfill`           |       `1.0.8` | Explicit dev dependency (`package.json:72`); baseline version.                         |

`npm ls better-auth @better-auth/prisma-adapter @better-auth/core @better-auth/utils prisma @prisma/client vite temporal-polyfill --depth=1` exits **1** with `ELSPROBLEMS`, and the only problem is the expected `prisma@8.0.0-rc.36 invalid: "^5.0.0 || ^6.0.0 || ^7.0.0"` edge. There is no second invalid edge.

### 13.6 `package.json` and lockfile diff

`package.json` additions (4): two runtime dependencies and two dev dependencies.

```json
"dependencies": {
  "@better-auth/prisma-adapter": "1.7.29",
  "better-auth": "1.7.29"
},
"devDependencies": {
  "temporal-polyfill": "1.0.8",
  "vite": "8.3.8"
}
```

`package-lock.json` compared structurally with `git show HEAD:package-lock.json`:

| Measure                                | Result                                                                                                                                                                                                                                                                           |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lockfileVersion`                      | `3` → `3`                                                                                                                                                                                                                                                                        |
| Package entries                        | `1007` → `1024` (+17, 0 removed)                                                                                                                                                                                                                                                 |
| Packages added                         | **17** (Better Auth 1.7.29 stack)                                                                                                                                                                                                                                                |
| Packages removed                       | **0**                                                                                                                                                                                                                                                                            |
| Version changes                        | **1**: `node_modules/vite/node_modules/postcss` `8.5.33` → `8.5.34` (also carries a `dev` flag change)                                                                                                                                                                           |
| Existing entries changed               | **196** of 1007: 194 changed only `dev`/`devOptional`/`peer` flags, the root `""` declaration entry changed to move `temporal-polyfill` to `devDependencies` and add `better-auth`/`@better-auth/prisma-adapter`/`vite`, and the `postcss` entry above changed version plus flag |
| `node_modules/temporal-polyfill` flags | baseline `peer: true` → `dev: true`; version unchanged at `1.0.8`                                                                                                                                                                                                                |

The 17 added packages are:

```text
@better-auth/core, @better-auth/drizzle-adapter, @better-auth/kysely-adapter,
@better-auth/memory-adapter, @better-auth/mongo-adapter,
@better-auth/prisma-adapter, @better-auth/telemetry, @better-auth/utils,
@better-fetch/fetch, @noble/ciphers, better-auth, better-call, jose, kysely,
nanostores, rou3, set-cookie-parser
```

No other top-level dependency version changed. The single `postcss` patch is a semver-compatible transitive re-resolution under `vite` (`^8.5.32`), not a new direct dependency. `git diff --numstat` reports **510 insertions and 160 deletions** for `package-lock.json` (514/160 including the four `package.json` additions); the deletions are the flag normalization and declaration moves above, not package removals.

### 13.7 Import, adapter and Next construction probe

A temporary probe (deleted after use; never part of the tree) did the following against a dummy URL `postgresql://gate1r:gate1r@127.0.0.1:5432/gate1r_dummy?schema=public&connect_timeout=1`:

1. Imported `betterAuth` from `better-auth`.
2. Imported `prismaAdapter` from both `@better-auth/prisma-adapter` and the documented `better-auth/adapters/prisma`.
3. Instantiated the generated Prisma 7 client with `PrismaPg` and a dummy connection string.
4. Called `prismaAdapter(prisma, { provider: "postgresql" })`.
5. Called `betterAuth({ database: adapter, secret: "...", baseURL: "http://localhost:3000", emailAndPassword: { enabled: true, disableSignUp: true }, plugins: [nextCookies()] })`.
6. Called `toNextJsHandler(auth)`.

Observed result:

| Probe                                                          | Result                                            |
| -------------------------------------------------------------- | ------------------------------------------------- |
| `typeof betterAuth`                                            | `function`                                        |
| `typeof prismaAdapter`                                         | `function`                                        |
| `better-auth/adapters/prisma` vs `@better-auth/prisma-adapter` | Same function (`true`)                            |
| Prisma client construction                                     | Succeeded (`PrismaClient` + `PrismaPg`, no query) |
| Adapter construction                                           | Succeeded                                         |
| `betterAuth(...)` construction                                 | Succeeded                                         |
| `auth.api.getSession`                                          | `function`                                        |
| Handler methods                                                | `GET`, `POST`, `PATCH`, `PUT`, `DELETE`           |
| `nextCookies`                                                  | `function`                                        |
| Native ESM imports                                             | Passed (`node` directly, not only via `tsx`)      |

No query was issued and no connection was attempted; `$disconnect()` only closes the unconnected client. `signUpEmail` is present in `auth.api` even with `disableSignUp: true`; whether it rejects at runtime was **not** probed without a database (§13.11, item 8).

### 13.8 Validation commands and results

| Command                                                                                                                           | Result                  | Evidence                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$env:DATABASE_URL='postgresql://gate1r:gate1r@127.0.0.1:5432/gate1r_dummy?schema=public&connect_timeout=1'; npm run db:validate` | **PASS**                | Prisma schema loaded; “The schema at prisma\schema.prisma is valid”. No connection.                                                                                    |
| `npm ci --dry-run --legacy-peer-deps --ignore-scripts --no-audit --no-fund`                                                       | **PASS**                | `up to date in 2s`, exit 0; lockfile reproducible under the recorded peer policy.                                                                                      |
| `npm run typecheck`                                                                                                               | **PASS**                | `next typegen` succeeded; `tsc --noEmit` produced no errors. Re-run after the manifest move: exit 0.                                                                   |
| `npm test`                                                                                                                        | **PASS**                | `80` test files, `892` tests passed, `38.00s`; unit project excludes `*.db.test.ts`. Re-run after the manifest move: `80` files, `892` tests passed, `44.42s`, exit 0. |
| `npm run lint`                                                                                                                    | **PASS**                | Exit 0, no output, including the re-run after the manifest move.                                                                                                       |
| `npm audit --omit=dev --json`                                                                                                     | **FAIL (pre-existing)** | Exit 1; metadata `{critical: 1, high: 0, moderate: 0, low: 0, info: 0, total: 1}`; only `cross-spawn` (not direct); no fix installed.                                  |
| `npm ls ...`                                                                                                                      | **FAIL (expected)**     | Exit 1; only the documented `prisma@8.0.0-rc.36` invalid edge, re-checked after the manifest move.                                                                     |
| `npm run build`                                                                                                                   | **Not run**             | Optional; a build could execute DB-backed prerender paths. Kept out of the no-database boundary.                                                                       |
| Better Auth CLI scratch schema                                                                                                    | **Unverified**          | `@better-auth/cli` is not installed and generating into the repo would violate the file boundary. No `$env:TEMP` scratch config was attempted.                         |
| `test:db` / migration / seed / auth CLI                                                                                           | **Not run**             | Explicitly prohibited; no real database.                                                                                                                               |

### 13.9 Audit result

`npm audit --omit=dev --json` on the current locked tree reports **1 vulnerable package** at **critical** severity (`metadata.total: 1`, `critical: 1`, all other counts `0`). That package is `cross-spawn@7.0.6`, built from three advisories:

- **Critical**: `cross-spawn 7.0.0 – 7.1.0` — command injection on Windows when spawning batch files (`GHSA-ghv9-86vm-4v8m`).
- **High**: argument injection on Windows via backslashes before a double quote (`GHSA-m6qr-m48x-3xhh`).
- **High**: command injection on Windows when the command is not a plain program name or path (`GHSA-w3gc-668g-rf8f`).

Installed `cross-spawn@7.0.6`; this exact version exists at the baseline SHA. In the current tree it is reached through `eslint@9.39.5`, `prisma@8.0.0-rc.36`/`execa`, `@prisma/dev`, and `shadcn`/`@dotenvx/dotenvx`.

**Baseline comparison (measured):** a lockfile-only `npm audit --omit=dev --json` against `git show HEAD:package.json` and `HEAD:package-lock.json` in a throwaway directory reports **3** vulnerable packages: `cross-spawn` (critical), `tar` (high) and `minimatch` (low). The current locked tree reports only `cross-spawn`, so the critical `cross-spawn` finding is pre-existing and not a Better Auth regression, while the `--omit=dev` audit surface is smaller than at HEAD because existing entry `dev` flags changed during Gate 1R. `npm audit fix` was **not** run and no audit fix was installed.

This is a pre-existing repository finding, not a Better Auth regression. Remediation belongs to the dependency owner and should be recorded separately.

### 13.10 Effect on the Gate 1 matrix

Gate 1R moves only the installed-package layer; it does not move any parity row to full **Supported**:

| Matrix row                            | Gate 1R effect                                                                                                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4 — Prisma 7 adapter compatibility    | **Partially proven**: exact packages install, import, and construct against `@prisma/client@7.10.1`. Adapter queries/mapping remain **Unverified**.                    |
| 5 — Prisma 8 adapter path             | **Unsupported confirmed**: registry peers and MCP docs both exclude Prisma ORM 8; `npm ls` marks `prisma@8.0.0-rc.36` invalid.                                         |
| 6 — Next.js 16 App Router integration | **Partially proven**: `toNextJsHandler`, `nextCookies` and `auth.api.getSession` resolve and construct under Next 16.4.6. Request/session flow remains **Unverified**. |
| All other rows                        | **Unchanged**: still **Unverified** or **Unsupported** as recorded in §5.                                                                                              |

### 13.11 Remaining blockers and independent no-go findings

These are blockers to a drop-in/sign-off conclusion, not proof that adoption is impossible:

1. **No runtime adapter proof.** No table read/write, model mapping, session lookup or `getSession` request was executed. A database-backed probe is still required.
2. **Argon2id preservation unproven (6.15).** Better Auth credentials live in `account` rows; preserving `User.passwordHash` needs a backfill or custom adapter, and custom `password.verify` was not exercised.
3. **Session cookie mismatch (6.16).** The current `letters_session` value is a UUID checked by `isSessionId()`; Better Auth’s opaque token still requires replacement verification.
4. **Idle-timeout parity (6.16).** Native `expiresIn`/`updateAge` is not the current per-request `Setting`-driven idle policy; a wrapper is still unproven.
5. **Lockout parity (6.16).** Native rate limiting is not the current transactional per-user `failedLoginCount`/`lockedUntil` control.
6. **Audit parity (6.16).** Same-transaction `logAudit(tx, ...)` semantics are not proven with provider hooks.
7. **Admin lifecycle dual-write.** Reset/deactivation must revoke provider sessions atomically or fail-safe; unproven.
8. **Signup and privileged-field probing.** `disableSignUp` is configured, but `signUpEmail` still exists in `auth.api`; direct endpoint rejection was not runtime-probed.
9. **Schema/migration/rollback.** No Better Auth schema was generated; no additive migration or rollback was rehearsed. CLI scratch generation is **Unverified**.
10. **Prisma 8 peer exception.** `--legacy-peer-deps` is an explicit Gate 1R exception caused by `prisma@8.0.0-rc.36`; `@prisma/client@7.10.1` satisfies the adapter/Better Auth peer range. The installed tree is internally inconsistent by npm’s own peer rules and `npm ls` exits 1 on that single edge. The adapter is validated against `@prisma/client@7.10.1`, not the Prisma 8 RC CLI. No `--force` and no `.npmrc` are used.
11. **Node runtime drift.** Observed Node `v26.12.0` against the Node 24 target; no Node 24 run was performed.
12. **Pre-existing audit finding.** `cross-spawn@7.0.6` carries one critical and two high advisories; the installed version and finding pre-exist at HEAD and are not introduced by Gate 1R. At HEAD the same `--omit=dev` audit also flagged `tar` (high) and `minimatch` (low); the current locked tree reports only `cross-spawn` after the `dev`-flag changes.
13. **npm 11 install-scripts policy.** Prisma/esbuild install scripts were blocked; current validations pass, but fresh CI/onboarding install behaviour needs an explicit policy.
14. **Reproducibility.** `npm ci` requires `--legacy-peer-deps` under the recorded policy and is reproducible with that flag: `npm ci --dry-run --legacy-peer-deps --ignore-scripts --no-audit --no-fund` exits 0. On npm `11.20.0` a clean-directory `npm ci` without the flag also exits 0 because `npm ci` does not re-resolve peers, but it installs the same peer-invalid tree, and `npm install` fails with `ERESOLVE`. The flag is therefore mandatory policy, not optional.
15. **Production-only install unverified.** `npm ci --dry-run --omit=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund` exits 0 but resolves without `prisma` and `temporal-polyfill`, which are devDependencies while `@better-auth/prisma-adapter` and `@prisma/orm-postgres` declare them as peers. No deployed/build artifact was exercised, so runtime and Prisma-CLI behaviour under a prod-only install remains unproven.

### 13.12 Gate 2 next decision

**Gate 1R result: PASS-with-conditions for the install/import layer; not a Gate 1b compatibility sign-off.**

Recommendation:

- Record Gate 1R as complete for package resolution, exact versions, import/adapter construction and baseline validation.
- Do **not** begin Gate 2 implementation or cutover. Gate 2 design work may begin only after the sponsor, IT security and dependency owner accept:
  - the `prisma@8.0.0-rc.36` peer exception and the `--legacy-peer-deps` requirement; `@prisma/client@7.10.1` is satisfied;
  - the explicit `vite@8.3.8` and `temporal-polyfill@1.0.8` **devDependency** pins as peer-pruning repairs;
  - the remaining Node 24-vs-26 and install-scripts decisions.
- Before Gate 2 exit, complete a database-backed Gate 1R-2 covering items 1–9 above, and record the 6.15/6.16 exception decisions if any control cannot be preserved.
- Cutover remains deferred under 6.17.

### 13.13 Changed files and attestation

Persistent changes:

```text
M  package.json
M  package-lock.json
?? docs/phase-5-better-auth-gate-report.md
```

- `package.json`: +`better-auth@1.7.29`, +`@better-auth/prisma-adapter@1.7.29`, +`vite@8.3.8` (devDependency repair), +`temporal-polyfill@1.0.8` (devDependency repair; single declaration at `package.json:72`).
- `package-lock.json`: 17 Better Auth-stack additions, 0 removals, one nested `postcss` patch, peer-flag normalization, and `temporal-polyfill` `peer: true` → `dev: true`.
- No change to `prisma/schema.prisma`, migrations, `lib/auth`, `app/api/auth`, `.env`, tests or application code.
- Temporary probe files were created outside the tracked tree and deleted.
- No `git checkout`, commit, push, migration, seed, `test:db`, auth CLI command or real-database connection was performed.

### 13.14 Gate 1R evidence-repair pass (2026-12-07)

Scope of this pass: correct the report's `package.json` line references, lockfile counts and wording, `temporal-polyfill` placement, and the peer policy. No Better Auth implementation, schema/migration, application/test/`.env` change, database action, commit or deploy was performed.

**Manifest move.** `temporal-polyfill@1.0.8` was moved from `dependencies` to `devDependencies` with npm:

```powershell
npm install --save-dev --save-exact --legacy-peer-deps --no-audit --no-fund temporal-polyfill@1.0.8
```

npm output: `npm warn idealTree Removing dependencies.temporal-polyfill in favor of devDependencies.temporal-polyfill` and `up to date in 1s`. `vite@8.3.8` remains an explicit devDependency at `package.json:74`; `better-auth@1.7.29` and `@better-auth/prisma-adapter@1.7.29` remain exact at `package.json:46` and `:39`.

**Verification after the move.**

| Command                                                                                                                                      | Result                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm ci --dry-run --legacy-peer-deps --ignore-scripts --no-audit --no-fund`                                                                  | **PASS**, exit 0, `up to date in 2s`; lockfile is reproducible under the recorded peer policy. |
| `npm run typecheck`                                                                                                                          | **PASS**, exit 0; `next typegen` and `tsc --noEmit` clean.                                     |
| `npm test`                                                                                                                                   | **PASS**, exit 0; 80 files, 892 tests, `44.42s`.                                               |
| `npm run lint`                                                                                                                               | **PASS**, exit 0, no output.                                                                   |
| `npm audit --omit=dev --json`                                                                                                                | Exit 1; `{critical: 1, total: 1}`, only `cross-spawn` (not direct). No fix installed.          |
| `npm ls better-auth @better-auth/prisma-adapter @better-auth/core @better-auth/utils prisma @prisma/client vite temporal-polyfill --depth=1` | Exit 1 (`ELSPROBLEMS`); only the `prisma@8.0.0-rc.36` invalid edge.                            |

**Repair cycles in this pass:** one manifest move (`--save-dev`), then re-verification; no peer-pruning reoccurred, no version changed, and no second install repair was needed. `temporal-polyfill` stayed at `1.0.8`, `vite` at `8.3.8`, and both Better Auth packages at `1.7.29`.

**Persistent changes in this pass:** `package.json`, `package-lock.json` and this report. No `.npmrc` was added because no evidence required one; `--force` was not used.
