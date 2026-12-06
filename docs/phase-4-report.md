# Phase 4 implementation report

Date: 2026-12-06. Status words follow `PLAN.md`: **Implemented in code**,
**Partial**, **Missing**, **Unverified**.

## Status

Phase 4 is **Implemented in code**, with focused unit tests passing for matter
fields, correspondence filtering, streaming upload policy, future-date handling,
Graph/local document storage, financial formulas, canonical
dashboard/register/export filters, financial-year fallback, export truncation,
migration/rollback helpers and standalone secret cleanup. The database
invariants are exercised by `tests/phase4-migration.db.test.ts` against an
isolated local test database. This report covers the implementation delivered in
Tasks 0-12, the documentation close-out in Task 13 and the Task 14 runtime
completion.

The live Microsoft Graph development path is verified by Task 14's read-only
spike and write/read-back/cleanup smoke. The Phase 4 database migration is
**Verified at runtime** on 2026-12-06 against the repository's isolated loopback
test database: five migrations applied, no schema drift, 13 database test files
(64 tests) passed, and the rollback guard, rollback and forward reapply were
rehearsed in a disposable database. No production database write, storage
migration, deployment or production migration was performed. Browser/UI
acceptance remains pending; the test database is seeded and the app can be
started against it. The additive migration is present in the worktree, not
committed by this task, and still requires the migration owner, verified backup
and preflights in `docs/operator-runbook.md` §10 before production.

No production writes, credential values, Graph URLs or Graph object IDs are
recorded here.

## Acceptance criteria

| Criterion                                                              | Status                            | Evidence / boundary                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-04 — timeline and table show the same authorized correspondence     | Implemented in code / DB tested   | Both views consume the scoped `getMatterDetail` result; the Documents table is filterable. DB correspondence tests pass; browser UI acceptance remains pending.                                                                        |
| AC-05 — allowed document up to the configured limit                    | Implemented in code / DB tested   | Streaming routes, runtime policy, exact 50 MiB / 10-file / 500 MiB boundaries, allowlist, scanning and CLEAN-only download. No browser/clamd run here; the development Graph simple and session upload paths were verified in Task 14. |
| AC-06 — initial amount historically intact; revisions reasoned/audited | Implemented in code / DB verified | Application revision rules and audit exist; the DB trigger rejects initial-amount changes and the DB test suite passes.                                                                                                                |
| AC-07 — dashboard, register and export reconcile                       | Implemented in code / DB verified | Canonical filters, FY fallback, formulas and DB-backed dashboard/register/export reconciliation tests pass; export truncation is explicit.                                                                                             |

## Delivered behavior

### Matter data and correspondence

- Create/persist priority, due date, owner and HO handler through
  `lib/claims/create-claim.ts` and `lib/validation/matter.ts`; priority is
  nullable but enforced as `Low`, `Medium`, `High` or `Critical` by the Phase 4
  `NOT VALID` check.
- The per-matter Documents tab supports text, direction, party, date and sort
  controls through `lib/correspondence-filters.ts` and
  `components/matters/correspondence-filters.tsx`.

### Uploads and future dates

- Claims and letters stream through `/api/uploads/claims` and
  `/api/uploads/claims/[id]/letters`. The Proxy `matcher` excludes
  `api/uploads`; the current UI uses those routes. Legacy compatibility Server
  Actions remain, are bounded by the 1 MB non-file body limit, and apply the
  same runtime policy; do not use them for large uploads.
- Runtime settings own `maxFileSizeBytes`, `allowedFileExtensions` and
  `futureDatePolicy`. The seeded 50 MiB (52,428,800 bytes) ceiling is accepted
  exactly; more is rejected. At most 10 files and 500 MiB (524,288,000 bytes)
  per letter are accepted exactly; an 11th file is rejected. A create request
  may contain at most 10 letters. Multipart fields, headers and parts are
  separately bounded.
- The broad runtime allowlist is `pdf`, `doc`, `docx`, `xls`, `xlsx`, `jpg`,
  `jpeg`, `png`, `msg`, `eml`.
- `letterDate` and `receivedSentDate` use the future-date policy; `dueDate` is
  excluded. `warn` saves the value and records `futureDateWarnings` in the
  `correspondence.create` audit metadata; `block` rejects it with a field error.
  The business date is computed in `APP_TIMEZONE`.
- Staging, hash verification, MIME checks, scanning and CLEAN-only promotion live
  in `lib/uploads/staging.ts` and `lib/storage.ts`. Outside development/test, a
  missing `CLAMAV_HOST` or unreachable clamd fails closed; the local EICAR-only
  fallback is development/test only.

### Documents: Graph, local storage and quarantine

- A SharePoint/Graph provider is selected when any of the five documented
  `GRAPH_*` variables is set. A partial configuration fails closed rather than
  falling back to LOCAL.
- Graph uses an app-only identity. The deployment grants `Sites.Selected` (or an
  equivalent least-privilege site-scoped grant) with read/write access to the
  target site/drive only. All five values come from the secret manager.
- The exact Graph hierarchy is
  `<Entity.code>/<Project.code>/Claims/<Matter.id>/documents/<file>`. `Document.storageKey`
  holds the provider item key; clients never receive Graph URLs.
- LOCAL mode keeps
  `<entityCode>/<projectCode>/<matterNumber>/<correspondenceId>/<documentId>_<fileName>`.
- Infected files move to local `QUARANTINE_ROOT` (default
  `./storage/quarantine`), outside `DOCUMENTS_ROOT` and the Graph library. They
  are never downloadable and are not migrated. The pre-Phase-4
  `<DOCUMENTS_ROOT>/.quarantine` location is left in place.
- Application code reads only environment variables and never
  `sharepoint_creds.md`. Only the local development Graph smoke script and the
  isolated live test read that ignored file. `npm run graph:spike` is read-only;
  `npm run graph:smoke` is the required development write check.
- `npm run documents:migrate` is a dry run unless `--execute`; it migrates only
  CLEAN LOCAL documents, verifies local and remote SHA-256, writes a resumable
  manifest and never deletes local originals. `npm run documents:revert` is a
  dry run unless `--execute`; it switches a document to LOCAL only after the
  provider key, document hash and local hash match the manifest. The Graph item
  is not deleted.
- `npm run build` runs `postbuild` →
  `scripts/clean-standalone-secrets.mjs`, which removes `.env`, `.env.local`,
  `.env.production`, `.env.development`, `.env.test`, `.env.staging`,
  multi-suffix names such as `.env.production.local` and `.env.test.local`,
  `sharepoint_creds.md`, `*_creds.md`, `*_credentials.md`, `*.secret` and
  `*.secrets` from `.next/standalone` only. `.env.example` and other templates
  are preserved. `outputFileTracingExcludes` also excludes secrets, backups,
  local storage and `.superpowers`.

### Financials, filters and exports

- Canonical formulas: `outstandingAmount = approvedAmount - settledAmount` and
  dashboard `Balance claim = currentClaimedAmount - settledAmount`. Neither
  clamps.
- The Phase 4 migration makes `Matter.initialClaimedAmount` immutable after
  creation with a trigger. It adds no amount cross-field constraint; the
  read-only preflight reports legacy violations.
- Dashboard `df_*` filters stay dashboard-only. Drill-downs translate to the
  canonical register/export contract. `statusCategory`, `openOnly`,
  `approvedOnly`, `settledOnly`, `financialYear`, `dateField` and the legacy
  aliases have one parser per surface. KPI links request the claimed, approved,
  received and balance register columns, so each tile's measure is visible on
  the rows it opens. Export is built from the same canonical filters and rows
  but uses its own export column keys; dashboard export does not carry register
  column selections.
- Financial year is 1 April to 31 March (UTC) of the latest correspondence
  letter date, falling back to `createdAt` when no letter exists.
- Exports are capped at 500,000 rows (1,000 × 500), marked explicitly through
  `X-Export-Truncated`, file notices, the register warning and audit metadata.
  Truncation is never silent.

## Deployment status for the operator

The five code/config gaps found by the Task 13 independent review were repaired
in Task 14 and are covered by `tests/phase4-deployment-config.test.ts`:

- `docker-compose.yml` forwards the five `GRAPH_*` variables, `DOCUMENTS_ROOT`,
  `STAGING_ROOT`, `QUARANTINE_ROOT` and `APP_ORIGIN`, and mounts disposable
  named document, staging and quarantine volumes for non-production use. The
  image creates those roots with `node` ownership and the LOCAL sentinel before
  start. A reviewed production override is still required for real host/remote
  paths and secret-manager injection.
- `docker/entrypoint.sh` supports `MIGRATION_DATABASE_URL` for the owner deploy
  while the runtime `DATABASE_URL` stays restricted, and an explicit
  `SKIP_DB_MIGRATIONS=true` after an out-of-band migration. The default remains
  "migrate before start".
- `scripts/clean-standalone-secrets.mjs` now matches supported multi-suffix
  `.env.*.local` names while preserving `.env.example` and other templates.
- `.gitignore` and `.dockerignore` now ignore generic credential filenames
  without hiding credential templates.
- The obsolete `graph-spike --smoke` placeholder branch has been removed;
  `npm run graph:smoke` is the real development write/read-back/cleanup smoke.

Remaining operator/deployment items, not code defects:

- The legacy `createClaimWithLetters`/`addLetterToMatter` Server Actions remain
  available for small compatibility forms. The current UI streams through
  `/api/uploads`; the legacy actions are bounded by the 1 MB action body.
- `npm run graph:*`, `documents:*`, `reset:*`, `verify:append-only` and
  `npx prisma7` require a repository checkout with Node and `node_modules`; they
  are not in the runtime image.
- The rollback SQL has no override for SHAREPOINT rows; an approved retention
  decision still requires an authorized DBA to repoint/delete them first.
- Production rollout still requires the Graph/permission, backup, migration and
  DBA approvals recorded in `PLAN.md`; no production action was taken here.

## Migration and rollback

The additive migration is
`prisma/migrations/20261206090000_phase4_documents_financials`. It adds
`StorageProvider`, `Document.storageProvider` (default `LOCAL`),
`Document.storageKey`, the `initialClaimedAmount` trigger, the `NOT VALID`
priority check and the exact-legacy allowlist backfill.

Preconditions: Phase 3 migrations applied, verified backup, migration-owner
`DATABASE_URL`, priority preflight returns no legacy free-text rows, and the
amount preflight is reviewed. The app entrypoint runs `prisma7 migrate deploy`
with the runtime URL; production must supply a migration-owner URL to that step
or disable it and migrate out of band. The restricted `letters_app` role cannot
apply DDL.

`docs/migrations/phase4-rollback.sql` requires a verified backup and a stopped
or previous application image. It sets `ON_ERROR_STOP`, so a refusal exits
non-zero and aborts the transaction. It refuses when the Phase 4 columns are
absent, or while any SHAREPOINT document exists, then drops the trigger,
priority constraint, provider columns and enum. It does not revert the
allowlist backfill or delete local/quarantined files. The manual rollback does
not change the Prisma migration record: Prisma 7.10.1's `migrate resolve
--rolled-back` only accepts failed migrations and returns P3012 for this
successful one. To reapply forward, restore the pre-rollback backup or recreate
the database, or (disposable rehearsal only) delete only this migration's
`_prisma_migrations` row after verifying the rollback and run `db:deploy`.
`documents:revert` covers only manifest-listed documents with a verified local
copy; Graph-native uploads must be exported/repointed by an authorized DBA
before dropping the provider columns.

## Validation evidence

Documentation tests were written first and failed RED before the docs were
updated. The focused command is:

```bash
npx vitest run --project unit tests/docs-phase4.test.ts
```

RED evidence: the initial 14/14 tests failed; the Phase 4 report did not exist
and the runbook still contained the pending-Task-13 procedure and older upload
text. The final suite adds an implementation.md status/evidence assertion.

GREEN evidence and the repository checks are:

| Command                                                   | Result                     | Notes                                                                                                    |
| --------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------- |
| `npx vitest run --project unit tests/docs-phase4.test.ts` | PASS — 15/15               | docs focused; RED was 14/14 before the docs update; the final suite adds the implementation.md assertion |
| `npm test`                                                | PASS — 79 files, 879 tests | unit project after Task 14 repairs and runtime completion                                                |
| `npm run lint`                                            | PASS — no findings         | eslint                                                                                                   |
| `npm run typecheck`                                       | PASS — no errors           | `next typegen` + `tsc --noEmit`                                                                          |
| `npm run format:check`                                    | FAIL — 5 files             | only the pre-existing ignored `.superpowers/` scratch files; all repository Phase 4 files pass           |

`npm run test:db` and migration deploy/diff were subsequently run during Task 14
runtime completion: five migrations applied to the isolated `letters_test`
database, `db:status` reported current, `migrate diff` exited 0 with no
difference, and the 13 DB test files / 64 tests passed twice. Rollback and
forward reapply were rehearsed in the disposable `letters_phase4_rollback`
database. See the Task 14 runtime table below. `npm run test:graph-live` was not
run separately; the approved development `graph:spike` and `graph:smoke` were
run directly with sanitized output.

Workspace hygiene: `package-lock.json` was restored to `HEAD` and hashes identically
(no dependency or lockfile change). `docs/workflow-and-audit.md` and
`docs/dependency-gaps.md` contain only semantic corrections (history-table count,
`prisma7` command, stale lockfile statement), not formatting-only churn.

## Independent review and repairs

An independent operator/security review read the runbook against source and
scripts on paper/non-production. It made no edits, ran no write/build/test/DB/
Graph command, and did not read or print any credential file. Initial verdict:
**NOT READY**.

Repaired after review:

- The committed compose file now forwards Graph/document environment variables
  and mounts non-production document/staging/quarantine volumes; a reviewed
  production override is still required for real paths.
- The entrypoint supports `MIGRATION_DATABASE_URL` and explicit
  `SKIP_DB_MIGRATIONS=true` after the owner migration, with the safe default
  unchanged.
- Standalone cleanup covers supported multi-suffix `.env.*.local` names, and
  `.gitignore`/`.dockerignore` use generic credential patterns with template
  exceptions.
- Moved `graph:smoke` to the development gate only; production rollout relies on
  `graph:spike`, health and one authorized read.
- Qualified “Server Actions are not an upload path” to note the remaining
  compatibility actions and their 1 MB body limit.
- Clarified that rollback has no SHAREPOINT override and that an approved
  retention decision needs an authorized DBA repoint/delete first.
- Added “where to run” guidance for commands requiring a repository checkout,
  quoted shell placeholders, `.env` export and `mkdir -p ./backups` for backup,
  preflight wording that separates priority remediation from amount review, and
  a non-production migration/rollback rehearsal.
- Corrected the rclone sidecar wording, 29-grant reset count, five append-only
  history tables, `.env.example` ClamAV/table guidance, “first seven” dashboard
  projects, credential-file readers (smoke plus isolated live test), and the
  retention/reset distinction.

Task 14 repairs are recorded in the validation section of this report. The
reviewer’s first read caught the report while its validation table still said
PENDING; the table now contains the final observed results. No production action
was taken. Graph/production deployment remains gated on the external approvals
and runtime evidence described under “Remaining risks”, not on those five
code/config gaps.

## Task 14 independent verification and repairs

Task 14 reran the branch-wide checks, repaired the five Task 13 code/config gaps,
and added the received/balance register columns so the “Received amount” and
“Balance claim” KPI links expose the measures they summarise. Independent
reviews also led to these concrete repairs: a 64-byte cap on multipart boundary
padding; pre-PUT Graph upload-session host validation; an out-of-scope/closed
matter preflight before add-letter staging; unsetting the owner URL after migrate;
forwarding `MIGRATION_DATABASE_URL`/`SKIP_DB_MIGRATIONS` through compose; image
creation of storage roots and the LOCAL sentinel; `ON_ERROR_STOP` plus an
unapplied-schema guard in rollback; immutable initial amount in dev fixtures;
hyphen/underscore credential variants and symlink cleanup; and a non-zero
rejected-amount reconciliation fixture. Exact evidence:

| Check                             | Result                      | Evidence / boundary                                                                                                                                                                                                               |
| --------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run db:validate`             | PASS                        | Prisma 7 schema valid                                                                                                                                                                                                             |
| `npm run lint`                    | PASS                        | no findings                                                                                                                                                                                                                       |
| `npm run typecheck`               | PASS                        | `next typegen` + `tsc --noEmit`                                                                                                                                                                                                   |
| `npm run format:check`            | FAIL — 5 pre-existing files | only ignored `.superpowers/` scratch files; no Phase 4 file remains                                                                                                                                                               |
| `npm test`                        | PASS — 79 files, 879 tests  | unit project                                                                                                                                                                                                                      |
| `npm run build`                   | PASS                        | standalone build; `postbuild` cleanup ran; 7 dynamic-FS tracing warnings (known, non-fatal)                                                                                                                                       |
| `docker compose config --quiet`   | PASS                        | compose interpolation/volume syntax valid                                                                                                                                                                                         |
| `git diff --check`                | PASS                        | no whitespace errors (Git prints CRLF normalization warnings only)                                                                                                                                                                |
| `package-lock.json`               | PASS — identical to HEAD    | `git hash-object` equals `HEAD:package-lock.json`                                                                                                                                                                                 |
| `npm run graph:spike` (dev file)  | PASS                        | token/site/drive/root children 200; `writeTested: false`                                                                                                                                                                          |
| `npm run graph:smoke` (dev file)  | PASS                        | upload/read-back/download SHA-256 match; generated item and synthetic entity/project folders removed                                                                                                                              |
| Graph session upload (dev file)   | PASS                        | forced upload-session path; stat and read-back hash match; generated folder removed                                                                                                                                               |
| Graph cleanup sweep               | PASS                        | no leftover `GRAPH-SMOKE-*` entity/project folders; selected drive is the approved DEV drive, not the production drive                                                                                                            |
| Secret scan                       | PASS                        | no `.env*`/credential files in `.next/standalone`; no Graph/SharePoint secret values in tracked, untracked, or build files. `.env.example`/README contain only the documented local placeholder.                                  |
| `npm run db:deploy` + `db:status` | PASS — 5 migrations         | applied to `letters_test` on the loopback-bound Compose `db` service; status up to date                                                                                                                                           |
| `prisma7 migrate diff`            | PASS — exit 0               | no difference for Prisma-modelled objects; trigger/check validity verified separately by catalog and tests                                                                                                                        |
| `npm run test:db`                 | PASS — 13 files, 64 tests   | run twice on the same isolated database; no cross-suite pollution                                                                                                                                                                 |
| Rollback/reapply rehearsal        | PASS — disposable DB        | absence guard refused (exit 3), rollback removed Phase 4 objects, `resolve --rolled-back` returned P3012 as expected, history-row removal + `db:deploy` restored all objects; backfill proven by the transactional migration test |
| Browser/UI acceptance             | READY, NOT RUN              | `letters_test` is migrated and seeded with the documented admin/dev fixtures; login/session writes stay in the isolated test DB; no app was started here                                                                          |

Security review confirmed the upload routes re-check authentication, same-origin,
create scope, closed state, letter ownership and file policy; downloads require
`CLEAN`, view/download scope and return 404 outside scope. Graph access uses the
approved development drive only; production access was not used. A gitignored
local `.opencode` tool config contains unrelated tool API tokens; it is outside
the repository/build artifacts and is now excluded from the Docker context.

## Remaining risks

- Deployment is not ready for Graph/production until the reviewed production
  override, external Graph permissions, backup, migration and DBA approvals are
  recorded. The five Task 13 code/config gaps are repaired in Task 14.
- The Phase 4 migration, rollback and forward reapply passed in an isolated local
  database, but no production-target rehearsal, backup restore or deployment has
  been executed.
- Live Graph spike/smoke passed against the approved development drive, but
  production permissions, document migration and revert have not been executed.
- An authenticated user with `create` can stream a create request up to the
  documented 10 × 500 MiB (5 GiB) ceiling before the project-scope check. The
  add-letter route now rejects out-of-scope/closed matters before parsing, but
  the create route cannot resolve its project until the multipart body is read.
  Staged files are cleaned on failure, but no request rate limiter exists. This
  is a residual authenticated-user DoS/storage risk, not a cross-scope data
  exposure.
- Production should pin `APP_ORIGIN`; when it is unset, the same-origin guard
  also considers trusted proxy forwarding headers. Do not let a proxy forward
  client-supplied `X-Forwarded-Host`/`X-Forwarded-Proto`.
- Health reports `checks.clamav = skipped` when `CLAMAV_HOST` is unset; uploads
  still fail closed outside development/test. Operators must not read `skipped`
  as proof that uploads are available.
- `documents:migrate --limit` applies after loading all LOCAL document rows; it
  bounds work per run but not the initial query size.
- The local EICAR fallback remains available in development/test by design and
  is not a production control.
- Pre-Phase-4 `<DOCUMENTS_ROOT>/.quarantine` files need a separate forensic or
  storage-reset decision.
- Export truncation is explicit, not eliminated; sets above 500,000 rows remain
  capped.
- The workflow/party baseline and production host/TLS/WAF controls remain
  outside this phase's acceptance.
