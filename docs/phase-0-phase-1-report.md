# Phase 0 baseline and Phase 1 implementation report

Date: 2026-11-28. Absolute project directory:
`D:\github-copilot\copilot-worktrees\letter-correspondence-dashboard\feat-shiny-funicular`.
Status words follow `PLAN.md`: **Implemented in code**, **Partial**, **Missing**, **Unverified**.
This report records observed facts only; it does not silently change business decisions.

## Phase 0 — repository baseline (confirmed)

- Git branch `feat/plan-letter-dashboard`, HEAD `95e2d5a` ("Merge pull request #9 from
  akash3114/feat/scope-gap-assessment"). Working tree was clean at the start of this task
  (`git status --short` produced no output).
- `PLAN.md` is the current-state assessment (v1 scope document is provisional). Its
  "Verification notes" say dependencies are absent; **that note is stale for this
  worktree**. Empirically, `node_modules/` is installed, `node_modules/.bin` has the tool
  binaries, and the generated Prisma client is at `generated/prisma/` (not
  `node_modules/.prisma/client`, which is absent). `node_modules/next/dist/docs/` is present.
- Runtime/tooling observed: Node `v26.12.0`, npm `11.20.0`; pinned versions from
  `package.json`: Next `16.4.6`, React `19.3.0`, Prisma / `@prisma/client` /
  `@prisma/adapter-pg` `7.10.1`, Vitest `5.1.2`, TypeScript `^5`.
- `AGENTS.md` and `node_modules/next/AGENTS.md` require reading the local Next.js guide
  before touching Next.js code. `node_modules/next/dist/docs/01-app/02-guides/data-security.md`
  was read: Server Actions are directly reachable by POST and must re-verify auth and
  per-resource authorization; client-supplied FormData and params must be validated;
  authorization belongs in the server-only data layer.

### Exact check commands (from `package.json`) and baseline outcomes

All checks below were run from the absolute project directory with no install, migration
or environment change:

| Command                | Script                         | Baseline result                                                                        |
| ---------------------- | ------------------------------ | -------------------------------------------------------------------------------------- |
| `npm run test`         | `vitest run --project unit`    | PASS — 23 test files, 151 tests passed, 14.44 s                                        |
| `npm run lint`         | `eslint`                       | PASS — no findings                                                                     |
| `npm run typecheck`    | `next typegen && tsc --noEmit` | PASS — route types generated, no type errors                                           |
| `npm run db:validate`  | `prisma validate`              | PASS — `prisma/schema.prisma` valid                                                    |
| `npm run format:check` | `prettier --check .`           | PASS — all matched files formatted                                                     |
| `npm run test:db`      | `vitest run --project db`      | NOT RUN at baseline - no test database available then; later verified live (see below) |
| `npm run build`        | `next build`                   | NOT RUN at baseline; run after implementation (see results below)                      |

`npm run test:db` is deliberately not treated as passing at baseline. No dependency was
installed and no lockfile was changed. An initial close-out attempt was blocked because
`letters_test` did not exist on the configured server (P1003). That blocker was later
removed by supplying a live database through **process-local** `DATABASE_URL` and
`TEST_DATABASE_URL`; the exact outcomes are recorded in “Live database verification”
below. No database, migration or destructive reset was created by any of these runs.

### Unresolved `PLAN.md` decisions relevant to Phase 1

These are recorded, not decided here. Phase 1 implements the provisional baseline only
where `PLAN.md` already states a requirement; it does not choose an open business option.
**Subsequent approval:** 6.10, 6.11 and 6.12 below were approved on 2026-11-28 and are
recorded in the "Approved decisions" section below and in `PLAN.md` section 6A.

- **§6.2** — workflow/status catalogue and reopen-request semantics; mechanism for the
  required completion-submission supporting document. Owner: Head Office process owner.
  Phase 1 does not edit statuses, transitions, seeds or ageing behaviour.
- **§6.10** — self-verification prevention rule. Owner: Head Office process owner. The
  provisional baseline requires that PM cannot self-verify/close (AC-08); Phase 1 adds the
  identity guard only, without changing role defaults or transition configuration.
- **§6.12** — confidentiality flag (scope §14 decision #8). Unresolved; conditional R14.
  Phase 1 adds no new access dimension.
- **§6.11** — acceptance owner and tester personas not nominated. Phase 1 tests are
  focused unit/persona tests, not UAT or signed acceptance.
- **§6.13–§6.17** — Better Auth adoption is user-directed but gated. Explicitly excluded
  from Phase 1: no package, route, schema, migration or lockfile change.
- **Other open decisions (§6.1, §6.3–§6.9)** — financial formulas, document repository,
  recovery targets, retention, password policy, hosting, file limits and validated masters
  remain open and are untouched by Phase 1.

### Phase 1 scope boundaries

- **In scope (PLAN.md R2):** end-to-end scoped create (project picker + Server Action) for
  project-scoped ALLOW grants and matching DENY grants; scoped export permission and scoped
  export row filtering; `view_audit` on per-matter audit and an admin audit guard aligned
  with authorization; submitter/verifier identity separation on workflow `verify`/`close`;
  focused persona/unit tests for all four areas.
- **Out of scope:** Better Auth (R15–R19), append-only DB setup (R3), document/storage
  integration and file-size policy (R6), master/status/transition editors (R4), broader
  workflow configuration or reopen semantics (R5), financial formulas/DB immutability (R7),
  dashboard drill-down/filter contract and export cap (R8), R1/R9–R14, dependency changes,
  migrations, deployment and any change to money/date semantics or audit action vocabulary.

## Phase 1 — implementation

### Changed files (vs HEAD)

Implementation (8 files):

- `lib/authz.ts` — added `canAny` and `projectScopeWhere`; `can`/`scopeWhere` unchanged.
- `lib/matters.ts` — `getMatterFormOptions(user?)` project scoping;
  `listRegisterMatters(user, query, action = "view")`; `listMatterAudit` `view_audit` guard.
- `app/(workspace)/claims/actions.ts` — scoped create gate in `createClaimWithLetters`.
- `app/(workspace)/claims/new/page.tsx` — passes `requireUser()` to the picker helper.
- `app/api/export/route.ts` — `canAny("export")` gate and `"export"` scope on both reads.
- `app/(workspace)/claims/[id]/page.tsx` — Audit tab/panel hidden without `view_audit`.
- `app/(workspace)/admin/audit/page.tsx` — guard aligned with `can(user,"view_audit")`.
- `lib/workflow.ts` — `verify`/`close` submitter identity guard inside the transaction.

Tests added/changed (6 files): `tests/authz.test.ts`, `tests/create-scope.test.ts` (new),
`tests/matter-form-options.test.ts` (new), `tests/matter-audit.test.ts` (new),
`tests/export.test.ts`, `tests/workflow.test.ts`, `tests/document-availability.test.ts`.
Report added: `docs/phase-0-phase-1-report.md`. No `package.json`, lockfile, Prisma schema,
migration or dependency change was made.

### Acceptance-criterion evidence

- **AC-01 (scoped create):** `canAny(user,"create")` is a coarse gate only; the client
  `projectId` is resolved through `projectScopeWhere(user,"create")` with `isActive`, and
  the DB-derived `entityId`/`projectId` plus submitted `claimTypeId` are re-checked with
  fully scoped `can()` before any write. The picker applies the same project predicate.
  A project-scoped ALLOW creates only in that project; a matching scoped DENY removes it
  from the picker and blocks the Server Action even for a global creator.
- **AC-14 (export):** 403 gate uses `canAny(user,"export")`; both the first page and every
  pagination read call `listRegisterMatters(..., "export")`, so rows use
  `scopeWhere(user,"export")`. Register callers keep the default `"view"` action.
- **AC-13 (`view_audit`):** `listMatterAudit` returns `[]` before touching the database when
  `can(user,"view_audit")` is false; the matter page hides the tab and ignores a forged
  `?tab=audit`; the admin audit guard no longer hard-codes `SUPER_ADMIN`.
- **AC-08 (submitter/verifier):** `performTransition` re-reads the matter under action scope
  inside the transaction, includes the latest `submit` event, and refuses `verify`/`close`
  when the actor is that submitter before any permission check or write. Both Server
  Action entry points go through `executeTransition`. Other actions are unaffected.

### Validation commands and results (final)

| Command                | Result                                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `npm run test`         | PASS - 26 test files, 184 tests passed after the close-out (176 before it)                                       |
| `npm run lint`         | PASS - no findings after removing an unused import (see repairs below)                                           |
| `npm run typecheck`    | PASS — route types generated, no type errors                                                                     |
| `npm run db:validate`  | PASS — `prisma/schema.prisma` valid                                                                              |
| `npm run format:check` | PASS — all matched files use Prettier style                                                                      |
| `npm run build`        | PASS — compiled, TypeScript passed, 22 static pages generated (5 pre-existing `lib/storage.ts` tracing warnings) |
| `npm run test:db`      | PASS in the later live-database verification - 4 files, 22 tests; see “Live database verification” below         |

### Repair cycles and independent review

- **Repair 1 (implementation):** initial typecheck failed with TS2353/TS2339/TS2551 because
  `Matter.createdBy` is a scalar and was placed in Prisma `include`. Removed it; the scalar
  is returned by `findFirst` automatically. Typecheck then passed.
- **Repair 2 (tests):** interim test run failed 4 tests because the export/create mocks did
  not expose new authz exports; the test engineer wired real `canAny`/`projectScopeWhere`
  via `vi.importActual`. Two workflow persona fixtures were corrected (actual `include`
  shape and a genuinely different acting user). Final test run passed.
- **Repair 3 (formatting):** `docs/phase-0-phase-1-report.md` was formatted with the
  installed Prettier binary; `format:check` then passed.
- **Independent security review:** PASS - no High/Medium authorization regression. Three
  Low residuals were identified: claim-type dropdown not filtered by create grants (server
  still enforces); `view_audit` checked with empty scope by pre-existing design (guards are
  aligned, no cross-matter leak); workflow UI still offers a button the server rejects.
  All three were approved and completed in the close-out below.
- **Independent final verifier:** PASS — all four criteria implemented in code, tests are
  genuine (real authz implementations, no over-broad stubs), no dependency/schema change,
  no money/date or audit vocabulary change. Independently reran test and typecheck (PASS).

### Remaining risks / blockers

No blocking defect. The three Low residuals above were approved and completed below;
they are no longer open follow-ups. Out-of-scope PLAN gaps (export row cap, dashboard
drill-downs, audit redaction/append-only, Better Auth, R1-R14 items) remain unchanged by
design. Runtime/UAT evidence (persona E2E, capacity/security acceptance) is still absent
and is not claimed here.

## Approved decisions recorded in this close-out (2026-11-28)

Authority: the decisions below are approved and are also recorded in `PLAN.md` section
6A. They are not UAT results and do not authorize work outside the stated phase.

- **6.10 - submitter/verifier separation:** the original submitter of a completion
  (the latest `submit` workflow event for that matter) cannot verify or close that same
  completion, even if their role or scope changes later. Server Actions remain
  authoritative and the UI hides the controls for that identity.
- **Phase 3 - dynamically defined workflows (Phase 3 only):** approval targets may be
  roles, departments or named people; conditions may use project and document type;
  approval patterns may be parallel, any or one. None of this is implemented in Phase 1.
- **Phase 3 - dynamic roles (Phase 3 only):** Super Admins will define roles in the UI;
  role definitions are persisted in the database, carry permissions and scopes, and
  their database role IDs can be used as workflow node targets. Phase 1 makes no schema
  or migration change for this decision.
- **6.12 - confidentiality:** no confidentiality flag. Access remains entity / project /
  claim-type scope only. Conditional R14 is closed; no access dimension is added.
- **6.11 - acceptance:** formal UAT is required. Acceptance owner: Head Office process
  owner. Required personas: Super Admin, Project Manager, HO User, scoped denied user,
  Auditor. No UAT has been executed in this worktree.
- **Three Phase 1 low residuals:** approved as close-out work and implemented below.

## Phase 1 residual close-out (approved)

Behaviour implemented after the initial Phase 1 review:

1. **Create scope - project and claim type.** `getMatterFormOptions(user)` now filters
   both pickers in the server-only data layer: `projectScopeWhere(user, "create")` for
   projects and the new `claimTypeScopeWhere(user, "create")` for claim types. The
   Server Action still resolves the submitted project through the same predicate and
   re-checks the full entity/project/claim-type triple with `can()`, so a forged
   `claimTypeId` is rejected even if it is shown or hidden by the UI.
2. **`view_audit` scope.** The coarse gates use `canAny(user, "view_audit")` instead of
   an empty-scope `can()` or a hard-coded `SUPER_ADMIN` role check. Matter-level audit
   requires both `scopeWhere(user, "view")` and `scopeWhere(user, "view_audit")`; the
   admin viewer derives visible matter IDs with the same two predicates. Events with
   no matter (auth, user management, system) are visible only when
   `can(user, "view_audit")` holds without a scope - no role key is hard-coded. An
   out-of-scope matter audit returns no records and the Audit tab is hidden when the
   scoped audit check fails. Audit action names and entity vocabulary are unchanged.
3. **Submitter controls.** `getAvailableActions` reads the latest `submit` workflow
   event and omits `verify`/`close` for that identity, mirroring the transaction-level
   guard. Both reads order by `at` then `id`, so same-instant submissions resolve to
   the same identity. The Server Action enforcement remains authoritative for direct
   POSTs.

Changed files in the close-out (on top of the Phase 1 files listed above):

- `lib/authz.ts` - added `claimTypeScopeWhere` (create-scope predicate for claim types).
- `lib/matters.ts` - claim-type picker scoped; `listMatterAudit` requires both scopes.
- `lib/audit.ts` - `canAny` gate, `view_audit` row scoping, permission-based global events.
- `app/(workspace)/admin/audit/page.tsx` - gate uses `canAny`, no role hard-code.
- `app/(workspace)/claims/[id]/page.tsx` - Audit tab uses the matter's audit scope.
- `lib/workflow.ts` - `getAvailableActions` hides verify/close from the submitter.
- Tests: `tests/authz.test.ts`, `tests/matter-form-options.test.ts`,
  `tests/create-scope.test.ts`, `tests/audit.test.ts`, `tests/matter-audit.test.ts`,
  `tests/workflow.test.ts`.

No package, lockfile, schema, migration, seed or deployment change was made in the
close-out. Validation results for both phases are in the table above and the rerun
below.

### Close-out independent reviews and repairs

- **Independent security review (close-out): PASS** for all five checks
  (out-of-scope audit leakage, scoped grant/deny consistency, submitter/verifier
  separation including direct POSTs, claim-type picker plus Server Action authority,
  preserved audit vocabulary and no schema/package changes). No High or Medium
  finding. Two Low observations: (1) submit events ordered only by `at` could be
  ambiguous at identical timestamps; (2) an entity/project + claim-type DENY is
  intentionally not applied to the claim-type picker but is rejected by the Server
  Action (UX-only).
- **Repair 4 (close-out):** added an `id` tie-breaker to both latest-submit reads
  (`lib/workflow.ts` UI query and transaction include) and updated the two affected
  test expectations, removing Low observation 1. Low observation 2 is intentional and
  documented in `claimTypeScopeWhere`; the Server Action remains authoritative.
- **Independent final verifier (close-out): PASS** for all six verification criteria
  (documentation, scoped pickers plus Server Action, `view_audit` scope, submitter
  controls, genuine focused tests, and no forbidden changes). It independently reran
  test, lint, typecheck, `db:validate`, `format:check` and build (all PASS) and confirmed
  `test:db` was initially blocked solely by the missing `letters_test` database; the later
  live-database run passed. It noted stale baseline wording in `PLAN.md`, which is now
  marked as superseded by §6A.

### Final rerun after the tie-breaker repair

All commands were rerun from the absolute project directory with no install,
migration, database creation, reset, push or deployment:

| Command                | Result                                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `npm run test`         | PASS - 26 test files, 184 tests passed (8.41 s)                                                                  |
| `npm run lint`         | PASS - no findings                                                                                               |
| `npm run typecheck`    | PASS - route types generated, no type errors                                                                     |
| `npm run db:validate`  | PASS - `prisma/schema.prisma` valid                                                                              |
| `npm run format:check` | PASS - all matched files use Prettier style                                                                      |
| `npm run build`        | PASS - compiled, TypeScript passed, 22 static pages generated (5 pre-existing `lib/storage.ts` tracing warnings) |
| `npm run test:db`      | PASS in the later live-database verification - 4 files, 22 tests (see below)                                     |

## Live database verification (follow-up, 2026-11-28)

The earlier `letters_test` blocker was removed by supplying a live database through
**process-local environment variables only** (no `.env` edit and no repository file
change). The credential was provided at runtime and is not stored in the repository:

```powershell
$env:DATABASE_URL='postgresql://letters:***@127.0.0.1:5432/letters?schema=public'
$env:TEST_DATABASE_URL=$env:DATABASE_URL
```

| Command             | Exact outcome                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run db:status` | PASS - `Datasource "db": PostgreSQL database "letters", schema "public" at "127.0.0.1:5432"`; `1 migration found in prisma/migrations`; `Database schema is up to date!` |
| `npm run db:deploy` | PASS / no-op - `1 migration found in prisma/migrations`; `No pending migrations to apply.` No DDL or DML executed.                                                       |
| `npm run test:db`   | PASS - `Test Files 4 passed (4)`; `Tests 22 passed (22)`; `Duration 7.96s`                                                                                               |

A read-only post-run query confirmed no fixture residue: zero `auth-test-`, `reset-test-`,
`admin-` and `ERR-`/`ERR-P-` fixture rows; the sole `SUPER_ADMIN` (`admin`) remained
active; and the auth settings were back to `sessionIdleTimeoutSeconds = 1800`,
`loginFailureThreshold = 5`, `loginLockoutSeconds = 900` (the `lib/auth/policy.ts`
defaults).

Mutation and rollback caveats: `db:deploy` applied nothing. `tests/seed.db.test.ts` and
`tests/database.db.test.ts` use transactions that deliberately throw to roll fixtures
back. `tests/auth.db.test.ts` and `tests/masters.db.test.ts` create temporary rows,
temporarily overwrite auth settings and temporarily deactivate other active
`SUPER_ADMIN` users, with cleanup in `finally`/`afterAll`; a process killed mid-test
could leave those temporary values behind. In this run teardown completed and the
read-only check found a clean state. No database was created, dropped or reset, and no
implementation file was changed by this verification.
