# Plan — Letters, Notices & Claims Dashboard: scope-gap assessment and remaining work

**Purpose.** This is a current-state assessment and an actionable remaining-work plan. It is **not** implementation authorization. The draft project scope (`Project_Scope_Letters_Notices_Claims_Dashboard.docx`, v1.0, 25 Nov 2026, "Draft for stakeholder validation") is treated as a **provisional baseline only**; every item marked TBD or "to be validated" in that document stays open, and section 6 lists the business decisions that must be closed before the baseline can be finalized.

**Evidence rule.** The previous `PLAN.md` was replaced; it is **not** used as evidence anywhere below. Findings are based on read-only inspection of the repository source and the scope document. Status words are used strictly:

- **Implemented in code** — a code path exists and is wired into the relevant mutation/query; it has **not** necessarily been executed or accepted.
- **Partial** — some of the requirement exists; the named gap remains.
- **Missing** — no code path found.
- **Unverified** — code may exist, but runtime proof (tests, performance, deployment, UAT) is absent.

Combined labels such as "Implemented in code / Unverified at runtime" mean both words apply.

**Verification notes.** Dependencies are not installed in this worktree (`node_modules/` and `node_modules/.prisma/client` are absent), so no tests, build, typecheck, lint, or `prisma validate` were run for this document. A prior assessment's `db:validate` failure was an environment/dependency issue and is **not** reported here as a current result. Test files are cited only as evidence of *intended* coverage, never as passing results.

---

## 1. Current state at a glance

| Area | Status | Evidence | What remains |
|---|---|---|---|
| Local auth, sessions, lockout, forced password change | Implemented in code / Unverified at runtime | `lib/auth/*`, `app/(auth)/login/*`, `app/(auth)/change-password/*`; `prisma/seed/seed.ts:170-202` | Security acceptance and UAT not run |
| Better Auth adoption (user-directed, planned, not started) | Missing / not started (planning only) | No Better Auth package, route or table: `package.json:26-43`, `app/api/**`, `prisma/schema.prisma:171-197,235-246`; `techstack.md:9` records it only as "planned later". Detailed plan in §9 | Feasibility/spike and approval gates, identity/password/email strategy, parity tests; see §9 |
| Scoped RBAC (`can`, `scopeWhere`, grants, role permissions, access preview) | Partial | `lib/authz.ts:40-133`; `app/(app)/admin/users/actions.ts:267-360`; `tests/authz.test.ts:50-126` | Scoped create check rejects scoped grants; export permission/scope mismatch; matter audit bypasses `view_audit` |
| Masters configurable by Super Admin | Partial | `lib/master-data.ts:3-109` (5 kinds editable); `app/(workspace)/admin/masters/actions.ts` | Statuses, transitions, ageing buckets, settings have no editor |
| Matter, correspondence, multi-reference, register | Partial | `app/(workspace)/claims/actions.ts:164-242,277-483`; `lib/matters.ts:445-616` | Scoped create flow broken for scoped grants; priority/due date/owner/HO handler validated but not persisted; per-matter correspondence table has no filter |
| Workflow engine, remarks, closure document, optimistic lock | Partial | `lib/workflow.ts:64-266`; `prisma/seed/transitions.ts:17-103` | No submitter/verifier identity guard; submission-stage supporting document not implemented; reopen request clears `closedAt` and restarts ageing; matrix not business-approved; no transition editor |
| Amount revisions + audit | Partial | `lib/amount-revisions.ts:13-212` | Initial amount protected only in application code; formula provisional |
| Dashboard, filters, export | Partial | `lib/analytics.ts:552-825`; `app/(workspace)/dashboard/page.tsx`; `app/api/export/route.ts` | Drill-down/filter contract mismatch; export permission scoped wrongly; export row cap; no reconciliation test |
| Documents: allowlist, MIME, hash, ClamAV, quarantine, CLEAN-only download | Partial | `lib/validation/files.ts`; `lib/storage.ts:227-354`; `app/api/documents/[id]/download/route.ts:21-49` | Hardcoded 20 MiB/25 MiB vs configured 50 MiB; EICAR-only fallback; no Graph integration (local/rclone fallback is an unapproved deviation); append-only DBA script not applied by deployment |
| Audit viewer and histories | Partial | `lib/audit.ts:139-228`; `app/(workspace)/admin/audit/page.tsx:51-74` | Matter audit lacks `view_audit`; append-only DBA setup remains pending; retention is approved as indefinite/no purge |
| Capacity, runtime performance, restores, security acceptance, UAT | Unverified | No load/perf/restore/UAT evidence in repo; `docs/operator-runbook.md:§4` documents manual restore only | All acceptance testing remains |

---

## 2. Acceptance criteria status (AC-01 … AC-16)

### AC-01 — PM creates matter in an authorized SPV/project and cannot access an unauthorized project: **Partial**

- **Implemented in code:** `scopeWhere(user, "view")` is applied to the register, dashboards, matter detail and direct URLs (`lib/matters.ts:486,666-686,704-725,730-833`; `lib/analytics.ts:556,171,297,356,430,460`); deny precedence works (`lib/authz.ts:56-65`; `tests/authz.test.ts:93-126`).
- **Left:** `createClaimWithLetters` gates creation with `can(user, "create")` using an **empty scope** (`app/(workspace)/claims/actions.ts:281-284`). In `lib/authz.ts:72-77` an ALLOW grant matches an empty scope only when all three dimensions are null, so a PM whose create right comes from a **project-scoped** grant is rejected. This is the intended semantics of `can()` (`tests/authz.test.ts:88-90` asserts `can(scoped, "edit")` with no scope is `false`), but the create entry point applies it at the wrong level.
- **Left — full call path:** `NewClaimFields` calls `getMatterFormOptions()` with no user (`app/(workspace)/claims/new/page.tsx:22-25`), and that helper takes no user argument and lists all active projects (`lib/matters.ts:622-664`). `createClaimWithLetters` gates creation with the empty-scope `can()` check (`:281-284`), validates the submitted `projectId` only as a UUID, and checks only that the project is active (`:331-360`) before writing `tx.matter.create` (`:409-428`). No `scopeWhere(user, "create")` is applied on this path — the only scoped create checks in the module are at `:507` and `:524-531` for **adding letters** to an existing matter. Because a project-scoped DENY does not match an empty scope (`lib/authz.ts:56-65`), a user with an unscoped create grant (or Super Admin) plus a project-scoped `create` DENY can still create in the denied project; conversely a user whose only create right is a scoped grant is blocked by the gate entirely. Both halves need correction.
- **Acceptance test:** PM with a project-scoped create grant can create in that project, sees only that project in the picker, and is blocked by both UI and server for another project; a scoped `create` DENY blocks creation in the denied project even for an otherwise global creator.

### AC-02 — A matter cannot be linked to more than one project: **Implemented in code (schema + create path)**

- `Matter` has a single `projectId` column (`prisma/migrations/20261125123133_init/migration.sql:187-218`) and a composite FK `Matter(projectId, entityId) → Project(id, entityId)` (`migration.sql:473`); creation writes exactly one project (`app/(workspace)/claims/actions.ts:409-426`).
- **Scope boundary:** AC-02 concerns only the one-project rule. The missing matter fields (priority, due date, owner, HO handler — see §3.3 and AC-12 below) are FR-022/FR-015 gaps and are **not** an AC-02 failure; do not conflate them.

### AC-03 — Incoming/outgoing correspondence and multi-reference within one matter: **Implemented in code**

- Direction and letter fields are persisted on `Correspondence` (`app/(workspace)/claims/actions.ts:178-194`); multiple earlier letters are written via `correspondenceReference.createMany` (`actions.ts:196-204`); adding a letter later rejects references outside the matter (`actions.ts:544-552`). Schema: single matter link plus `CorrespondenceReference` (`prisma/schema.prisma`; `migration.sql:219-260`).

### AC-04 — Timeline and table show the same authorized correspondence records: **Implemented in code (with a separate FR-034 gap)**

- Both views render the same scoped `getMatterDetail(...).correspondence` array (`app/(workspace)/claims/[id]/page.tsx:231-330` timeline, `:371-430` table; scope applied at `lib/matters.ts:730-737`).
- **Left (FR-034, not AC-04):** the correspondence table has no filter, search or sort control; FR-034 requires a "filterable table".

### AC-05 — Select document type and upload an allowed file up to the configured 50 MB: **Partial**

- **Implemented in code:** document type is captured on the letter's documents (`app/(workspace)/claims/actions.ts:206-239`; `lib/master-data.ts:80-85`); extension and magic-byte/MIME checks exist (`lib/validation/files.ts:21-167`); streaming, hash verification, quarantine and CLEAN-only promotion exist (`lib/storage.ts:143-354`).
- **Left:** enforcement is hardcoded at **20 MiB per file and 25 MiB per letter** (`lib/validation/files.ts:4-5,49-56`; `lib/storage.ts:159-168,256-265`), while the seeded `maxFileSizeBytes` setting is **50 MiB** (`prisma/seed/seed.ts:70-80`) and is never read at runtime. A genuine 50 MB upload is therefore rejected. The seeded `allowedFileExtensions` setting is likewise unused by validation (`files.ts:6-17`).
- **Acceptance test:** after the decision in §6.8, an allowed file just under the approved limit (e.g. 49 MiB if the limit becomes 50 MiB) uploads and one just over it (e.g. 51 MiB) is rejected with a clear message; the exact-boundary behaviour is stated explicitly.

### AC-06 — Initial amount historically intact; current-amount edits require reason and audit: **Partial**

- **Implemented in code:** `initialClaimedAmount` is excluded from `AMOUNT_FIELDS` and rejected by validation (`lib/amount-revisions.ts:13-46`); revisions require a non-empty reason, write `AmountRevision`, and audit old/new values in one transaction (`amount-revisions.ts:87-212`).
- **Left:** immutability is **application-only**. The migration defines no `CHECK` constraint or trigger on amount columns (`migration.sql:187-218`), so a direct DB write or a future code path can change the initial amount without detection.
- **Acceptance test:** attempted change of `initialClaimedAmount` through the UI and through a DB role without elevated rights is rejected; revision of a current amount produces an audit row with actor, timestamp, reason, old and new values.

### AC-07 — Dashboard amounts/counts reconcile with filtered register and export: **Partial**

- **Implemented in code:** all dashboard aggregates are scoped (`lib/analytics.ts:552-825`); export returns scoped rows with crore and raw INR columns (`app/api/export/route.ts:35-172,257-293`).
- **Left — drill-down/filter mismatch:** dashboard links emit `openOnly`, `statusCategory`, export-only `columns` keys, party labels and FY ranges (`app/(workspace)/dashboard/page.tsx:86,94,102-104,172-209,216-227`), but `parseRegisterFilters`/`listRegisterMatters` recognize none of `openOnly`, `statusCategory`, `ownerUserId`, `hoHandlerUserId`, or the export column keys (`lib/matters.ts:65-145,445-529`). FY drill-down ranges come from fixed 1 Apr–31 Mar bounds returned by `financialYearDateRange` (`dashboard/page.tsx:207-208`; `lib/analytics.ts:112-127`), while the dashboard's FY distribution buckets by `createdAt` (`analytics.ts:762-763`) — a separate `getFinancialYearBuckets` API uses `ageingStartDate` (`analytics.ts:477`) but is not called by the dashboard. The party panel groups only by `raisedById` (`analytics.ts:594,748-754`; `raisedAgainstId` is grouped only by `getGroupedCounts("party")` at `analytics.ts:359-395`, which the dashboard does not use) but drills down with `from=` (latest letter party). Workload links carry no owner/HO filter.
- **Left:** export requests `pageSize: 10000` (`app/api/export/route.ts:257-261`) but `listRegisterMatters` clamps page size to 1,000 (`lib/matters.ts:479`), so the route exports ~1,000 rows on page 1 and up to 499 further pages of 1,000 (`app/api/export/route.ts:263-277`) — roughly 500,000 rows maximum; large registers can be silently truncated.
- **Acceptance test:** for each dashboard tile, clicking through produces a register whose count/sum equals the tile and whose export matches row-for-row; no truncation without an explicit warning.

### AC-08 — PM can submit completion but cannot self-verify/close: **Partial**

- **Implemented in code:** seeded PM role has `submit` and `reopen_request` but not `verify`/`close` (`prisma/seed/roles.ts:46-58`); the engine re-checks role membership and `can()` (`lib/workflow.ts:122-148`); `tests/seed.db.test.ts:45-49` asserts the role defaults.
- **Left (assessment baseline; superseded by §6A and the Phase 1 close-out):** no identity guard tied the verifier to a different actor than the submitter. The guard now exists in `lib/workflow.ts` and is mirrored in the UI; see `docs/phase-0-phase-1-report.md`.
- **Acceptance test:** for every persona/role configuration, a user who submitted cannot verify or close the same matter, even if their role is later expanded.

### AC-09 — Only an appropriately scoped HO User can verify and close: **Implemented in code / Unverified at runtime**

- Scoped re-read inside the transaction, `can(action, scope)`, active-transition lookup and `allowedRoles` membership are all enforced (`lib/workflow.ts:101-148`); seeded `close` transition allows only `SUPER_ADMIN`/`HO_USER` and requires remarks plus a closure document (`prisma/seed/transitions.ts:56-64`).
- **Left:** requires scoped-role E2E execution; not run.

### AC-10 — Closure requires remarks and a supporting document: **Partial**

- **Implemented in code for "Verify and close":** `requiresRemarks` and `requiresClosureDocument` on the close transition (`prisma/seed/transitions.ts:56-64`) are enforced, including verifying that the document belongs to the matter and is marked `Closure Document` (`lib/workflow.ts:150-176`).
- **Required by the provisional baseline but not implemented:** scope §5.2 step 3 says the PM submits completion "with remarks and supporting document", and FR-027 requires remarks plus a closure/supporting document. The seeded completion-submission transition requires remarks only (`prisma/seed/transitions.ts:25-32`), so no supporting document is captured or enforced at submission. This is a **requirement**, not an optional decision; the only open point is the implementation mechanism — the current `StatusTransition` shape expresses a closure-document requirement but not a separate submission-supporting-document requirement (`docs/workflow-and-audit.md` transition-matrix note; `README.md:91-96`) — to be resolved under §6.2.
- **Acceptance test:** completion submission is rejected without remarks and a supporting document; final closure is rejected without remarks and a designated closure document.

### AC-11 — PM requests reopen with remarks; HO reopens with remarks: **Partial**

- **Implemented in code:** both transitions are seeded with `requiresRemarks: true` (`prisma/seed/transitions.ts:65-95`); remarks are enforced (`lib/workflow.ts:150-153`).
- **Left:** `Reopen Requested` is seeded with category `OPEN` (`prisma/seed/masters.ts:34`), and the engine clears `closedAt` and resets `ageingStartDate` for **any** transition from `CLOSED` to an `OPEN` target (`lib/workflow.ts:178-196`). A PM's reopen request therefore makes a still-closed matter appear open and restart ageing before HO has reopened it. Closed-matter read-only checks key off the status category (`lib/workflow.ts:16-21,113-121`; `app/(workspace)/claims/[id]/page.tsx:71-72`), so editability changes too.
- **Acceptance test:** after a reopen request the matter remains `CLOSED`, retains `closedAt` and ageing, and becomes editable only after an authorized HO reopen.

### AC-12 — Super Admin can alter statuses, transitions, document types, ageing buckets and user access without code changes: **Partial**

- **Implemented in code:** user management, role permissions and allow/deny scope grants (`app/(app)/admin/users/actions.ts:70-360`); entities, projects, parties, claim types and document types (the five `masters` kinds in `lib/master-data.ts:3-109`, persisted by `app/(workspace)/admin/masters/actions.ts`).
- **Missing:** statuses, workflow transitions and ageing buckets have **no editor** — `/admin/workflow` is explicitly read-only (`app/(workspace)/admin/workflow/page.tsx:11-18`) and the master index states they are "not yet available here" (`app/(workspace)/admin/masters/page.tsx:68-71`). Settings have no editor: `/admin/settings` renders a placeholder (`app/(workspace)/[...section]/page.tsx:56-57,90-104`). Configuration validation exists as a pure function and is displayed read-only (`lib/workflow.ts:268-321`).
- **Documentation drift:** `README.md:117` and `docs/user-guides.md:24-26` claim these editors exist.
- **Acceptance test:** Super Admin creates/edits a status, transition, ageing bucket and setting through the UI, sees validation warnings, and the change takes effect without a deploy; all edits are audited.

### AC-13 — Audit shows actor, timestamp, action and old/new values: **Partial**

- **Implemented in code:** `logAudit` is called from auth, user/permission, master, matter, correspondence, amount, workflow, export and download paths; the viewer renders actor, IST time, action, entity and before/after (`lib/audit.ts:18-31,139-228`; `app/(workspace)/admin/audit/page.tsx:191-222`); amount history renders old/new/reason (`app/(workspace)/claims/[id]/page.tsx:514-577`).
- **Implemented:** viewer serialization now redacts sensitive keys and bounds oversized payloads (`lib/audit.ts`); stored AuditEvent JSON remains unchanged.
- **Left (assessment baseline; superseded by §6A and the Phase 1 close-out):** the per-matter Audit tab previously relied on `view` scope only. `listMatterAudit` now requires `canAny("view_audit")` and both `view` and `view_audit` scopes; the tab uses the matter's audit scope.
- **Left:** append-only is not enforced by deployment — `scripts/append-only.sql` is a DBA script outside migrations, and `docker/entrypoint.sh` runs only Prisma migration/optional seed. Retention is approved as indefinite/no purge (scope §14 decision #5).
- **Left (assessment baseline; superseded by the Phase 1 close-out):** the main audit viewer hard-coded `SUPER_ADMIN`; it now uses `canAny(user, "view_audit")` with permission-based scoping, with no hard-coded role key.
- **Acceptance test:** audit rows include old/new values for controlled changes; sensitive keys are masked; a scoped user without `view_audit` cannot see the matter audit tab; the `/admin/audit` role guard matches the approved permission model; under the production DB role `UPDATE`/`DELETE` on history tables fail.

### AC-14 — Unauthorized records excluded from dashboards, search, direct URLs, downloads and exports: **Partial**

- **Implemented in code:** `scopeWhere` is applied in dashboards (`lib/analytics.ts`), register/search (`lib/matters.ts:445-616`), matter detail (`lib/matters.ts:730-833`), download (`app/api/documents/[id]/download/route.ts:24-49`, including `scanStatus: "CLEAN"`) and export rows (`app/api/export/route.ts:257-277` via `lib/matters.ts:486`).
- **Left (assessment baseline; superseded by the Phase 1 close-out):** the export permission check was **unscoped** and rows were read with `view` scope. The route now uses `canAny(user, "export")` and `listRegisterMatters(..., "export")` for every page.
- **Acceptance test:** a user with an export deny for one project gets no rows from that project in either UI or file; every surface returns 404/empty for out-of-scope records.

### AC-15 — Supports ~61 users / 75 named / 25 concurrent and meets performance targets: **Unverified**

- No capacity configuration, load test, timing measurement, E2E run or UAT evidence exists in the repository. Tests and build were not run for this assessment (§"Verification notes"). The production topology is incomplete in `docker-compose.yml` (only `db`, `clamav`, `app`; no proxy/WAF, rclone mount or backup service).
- **Acceptance test:** measured page/register/dashboard response times at target concurrency, 25 concurrent sessions, clean fresh-host deployment, and signed UAT evidence.

### AC-16 — Better Auth adoption preserves authentication, account lifecycle and authorization: **Missing / not started (planning only)**

- **Implemented in code today (to be preserved, not replaced without proof):** username/password sign-in and Argon2id hashes (`lib/auth/index.ts:57-172`; `lib/auth/password.ts:1-24`); DB sessions with a fixed 7-day httpOnly / SameSite=Lax cookie and server-enforced, settings-driven idle timeout (`lib/auth/session.ts:20-28`; `lib/auth/index.ts:174-251`); settings-driven lockout (`lib/auth/index.ts:100-143`; `lib/auth/policy.ts:1-19`); forced password change (`lib/auth/index.ts:253-330`); admin-managed create/reset/deactivate with session revocation (`app/(app)/admin/users/actions.ts:70-231`); and the audit action vocabulary (`lib/audit.ts:18-31`; `lib/auth/index.ts:79-164,320-351`).
- **Future (Better Auth — user-directed adoption, subject to feasibility/approval gates):** configuration, the `/api/auth/[...all]` handler, Prisma adapter, session token/cookie handling and any hooks. **None** of these is installed, configured or wired in this repository; see §9 for the dependency-ordered plan. The go/no-go is not an open business preference: adoption is directed, and only an incompatibility found at the spike is escalated for a decision (6.13).
- **Left:** every gate in §9.5, the compatibility verification in §9.2, the identity/password/email strategy in §9.4, all parity work and all migration/rollback rehearsals. This document does **not** authorize a package install, schema migration or deployment.
- **Acceptance test (all sub-tests in a non-production database, recorded before any production cutover):** the **default strategy** preserves existing usernames, passwords and Argon2id hashes — existing users sign in unchanged and no user is reset merely because of the migration; if and only if a different hash/reset strategy is explicitly approved under 6.15, that approved strategy replaces this sub-test. Seeded/reset temporary passwords still force `/change-password`; the configured lockout threshold/duration, admin reset and deactivation still revoke sessions and write the same audit actions; the idle-timeout and cookie attributes remain as specified; user IDs, grants, audit rows and matter/letter history are preserved byte-for-byte while pre-cutover sessions are deliberately invalidated at cutover only if approved under 6.17, with users re-authenticating once; direct requests to Better Auth endpoints cannot create a user (public signup disabled), cannot set `role`, grants, `isActive`, `mustChangePassword` or any other privilege, and cannot obtain protected data with a cookie alone; server-side verification rejects forged, expired and malformed tokens; out-of-scope 404s on register, direct URLs, downloads and export remain; a rehearsed rollback restores the previous schema and the old sign-in path. Full test detail is in §9.6.

---

## 3. Detailed verified findings

### 3.1 Authorization and scope

1. `can()` requires an ALLOW grant whose dimensions match the supplied scope; with `{}` only an unscoped ALLOW grant matches (`lib/authz.ts:40-49,51-78`). `scopeWhere()` correctly combines global/scoped allows and deny exclusions (`lib/authz.ts:94-133`).
2. Create entry point uses the empty-scope check (`app/(workspace)/claims/actions.ts:281-284`) and never applies `scopeWhere(user, "create")` to the selected project; the full call path and its two failure modes are traced in AC-01. No confidentiality flag exists, and decision §6.12 is now closed as "no flag" (§6A) — entity / project / claim-type scope remains the only access model.
3. Export checks `export` without scope, then reads with `view` scope (`app/api/export/route.ts:203-209,257-277`; `lib/matters.ts:486`) — see AC-14.
4. Matter audit omits `view_audit` (`lib/matters.ts:848-893`) — see AC-13.
5. No submitter/verifier identity guard (`lib/workflow.ts` overall; `app/(workspace)/claims/workflow-actions.ts:16-45`) — see AC-08.
6. Role defaults are seeded but can be changed by Super Admin (`prisma/seed/roles.ts:7-59`; `app/(app)/admin/users/actions.ts:233-265`). Access preview evaluates an action for a selected project/claim type (`app/(app)/admin/users/access-preview.tsx`).

### 3.2 Masters and admin

7. Editable master kinds: entities, projects, parties, claim types, document types (`lib/master-data.ts:3-109`; `app/(workspace)/admin/masters/actions.ts`). Inactive values are hidden from new selections but retained in history (`lib/matters.ts:622-664`; `lib/workflow.ts:70-74`).
8. Status, transition, ageing-bucket and settings editors are absent (`app/(workspace)/admin/workflow/page.tsx:11-18`; `app/(workspace)/admin/masters/page.tsx:68-71`; `app/(workspace)/[...section]/page.tsx:56-57`). Docs overstate coverage (`README.md:117`; `docs/user-guides.md:24-26`; `docs/operator-runbook.md:127-128`).

### 3.3 Matters and correspondence

9. One project per matter is enforced in the schema and create path (`migration.sql:187-218,473`; `app/(workspace)/claims/actions.ts:409-426`) — AC-02 is met.
10. `matterCreateSchema` validates `priority`, `ownerUserId`, `hoHandlerUserId` and `dueDate` (`lib/validation/matter.ts:13-36`), but the create form has no inputs for them (`components/matters/new-matter-form.tsx:38-129`), `MATTER_FIELDS` omits them (`app/(workspace)/claims/actions.ts:37-46`), and the `matter.create` payload omits them (`actions.ts:409-428`). The matter summary renders owner, HO handler and due date as "—" (`claims/[id]/page.tsx:184-186`); priority is not displayed in that summary at all (`:173-189`). These fields are **required** by FR-022 (subject, summary, priority, responsible owner, applicable dates); the HO-handler field follows from the responsibility model (scope §3 and §6.1, with FR-015 charging the Super Admin with maintaining HO handling groups). Implementation is mandatory, not optional — removal from validation or the register is not an acceptable resolution. **Remaining:** add form inputs, persist them, and validate the owner/HO selection against scope.
11. Per-matter correspondence table has no filter/sort (`claims/[id]/page.tsx:371-430`) — FR-034 remains partial.
12. Seed data contains **28 projects and 3 entities** (`prisma/seed/projects.json`; `prisma/seed/seed.ts:139-168`). Validation against the supplied workbook is **not proven**: the seed only checks project/entity consistency and idempotency (`seed.ts:146-167`), the DB test asserts count 28 plus one sample row (`tests/seed.db.test.ts:100-160`), and README explicitly notes staff/HO details have no matching fields and party data still needs a validated list (`README.md:81-100`). Tests were not executed here.

### 3.4 Documents and storage

13. Upload pipeline: streaming size checks → extension/MIME verification → ClamAV scan → quarantine or hash-verified promotion; downloads require `CLEAN` (`lib/storage.ts:143-354`; `app/api/documents/[id]/download/route.ts:21-49`). No silent overwrite (`storage.ts:316-320`).
14. 20 MiB/25 MiB hardcoded vs 50 MiB setting unused — AC-05.
15. ClamAV uses `zINSTREAM` when `CLAMAV_HOST` is set (`lib/clamav.ts:90-96,128-133,219-221`); otherwise a **local fallback detects only the EICAR string and reports all other files CLEAN** (`lib/clamav.ts:254-277`). `docker-compose.yml` sets `CLAMAV_HOST`, but a misconfigured production host would silently downgrade to EICAR-only.
16. No Microsoft Graph / OneDrive / SharePoint integration exists in source; Graph appears only in design notes in the scope and docs. The scope requires organization-controlled OneDrive/SharePoint storage with a service identity and Microsoft Graph integration, subject to technical validation, and prefers a SharePoint document library (scope §2.1, §9.2, §14 decision #2). The implemented local-folder / rclone-mount fallback (`lib/storage.ts:61-70`; `docs/operator-runbook.md:§2`; no rclone service in `docker-compose.yml`) is a **deviation from that baseline**, not automatically in scope, and requires explicit stakeholder approval (§6.3).

### 3.5 Workflow and financials

17. The engine implements scoped re-read, role/permission checks, transition lookup, remarks/closure-document rules, optimistic lock, event + audit writes (`lib/workflow.ts:92-266`). No `SELECT … FOR UPDATE`; concurrency is handled by compare-and-increment version checks (`workflow.ts:186-198`), which is acceptable but must be validated under load.
18. Reopen-request semantics issue — AC-11. Transition matrix is illustrative and unapproved (`prisma/seed/transitions.ts:17-103`; `docs/workflow-and-audit.md`). No configuration draft/publish model or "status in use" protection on deactivation beyond a read-only warning (`lib/workflow.ts:268-321`; `admin/workflow/page.tsx:64-90`).
19. Financials: revisions require reason and are audited; cross-field rules (`approved ≤ current claimed`, `approved + rejected ≤ current claimed`, `settled ≤ approved`) are **enforced at revision time** by `validateAmountRules` (`lib/amount-revisions.ts:49-73,168`). A separate `matterFinancialsSchema` exists (`lib/validation/matter.ts:38-74`) but is referenced only by its own unit test (`lib/validation/matter.test.ts:5,61`), not by the runtime create/revision paths; `validateAmountChange` (`lib/amount-revisions.ts:37-46`) is likewise unused. Those are unused duplicates, **not** a loss of validation. Outstanding is computed as `approved − settled` in dashboard and export (`lib/analytics.ts:214-234`; `app/api/export/route.ts:135-164`). The formulas remain **provisional** pending sign-off (§6.1).

### 3.6 Analytics, export and audit

20. Dashboard renders scoped KPIs, ageing, distributions, workload and trends with SVG/CSS charts and drill-down links (`app/(workspace)/dashboard/page.tsx`; `lib/analytics.ts:552-825`). Drill-down/filter mismatch — AC-07.
21. Export is a dependency-free OOXML/CSV writer (`lib/export/xlsx.ts`, `lib/export/csv.ts`; `docs/dependency-gaps.md:12-25`). It emits 13 headers plus optional columns, crore display and raw INR. No Recharts/ExcelJS installed; adopting them requires a dependency-owner change (§5).
22. Audit viewer: scoped, paginated, IST display (`lib/audit.ts:139-228`; `app/(workspace)/admin/audit/page.tsx`). Redaction gap, `view_audit` gap and append-only deployment gap — AC-13.

### 3.7 Documentation and operations

23. `README.md:96` still says "Workflow enforcement is not implemented yet" although `lib/workflow.ts` implements it; `README.md:98-100` correctly describes unenforced 50 MiB/extension/future-date settings; `docs/workflow-and-audit.md:99` overstates audit redaction; `docs/user-guides.md:15,24-26` overstate drill-downs and master editors. `docs/operator-runbook.md:§4` documents a manual restore but provides no executed restore evidence.
24. Accessibility: labels, focus-visible classes, `aria-*` attributes and an sr-only data table for trends exist (`app/(workspace)/dashboard/page.tsx:531-618`; `components/matters/matter-tabs.tsx:25-64`; `components/form-fields.tsx`). No formal WCAG/keyboard audit or UAT has been run.

---

## 4. Remaining work — mandatory for scope

Priorities: **P0** before any go-live/security acceptance; **P1** required for full scope; **P2** required before handover. Dependencies reference §6 decisions where applicable. Decision §6.12 is closed with **no confidentiality flag** (§6A), so no access-dimension task is added.

| ID | Theme | What is left | Pri | Depends on | Acceptance test |
|---|---|---|---|---|---|
| R1 | Security / production | Decide and provision hosting, TLS/WAF, proxy, restricted admin endpoints, monitored logs; add missing compose services or documented host-level equivalents; OWASP/CSRF/rate-limit/security-header pass | P0 | §6.7, §6.3 | Fresh-host deploy, `/api/health` 200, headers present, DB/AV not public, documented proxy/network configuration and signed security checklist |
| R2 | Scope / RBAC | Fix the full create path to apply `can(user,"create", scope)` and `scopeWhere(user,"create")` to the selected project (picker and server); apply export permission to the export scope (honour scoped `export` DENY); add `view_audit` to per-matter audit; add submitter/verifier identity guard | P0 | §6.10, §6.2 | AC-01, AC-08, AC-09, AC-14 persona tests including scoped grants and denies |
| R3 | Audit / append-only | Apply `scripts/append-only.sql` in each environment with `letters_app`; verify privileges; implement or remove the documented redaction/truncation; define retention | P0 | §6.5 | UPDATE/DELETE on history tables fail under app role; no secrets in viewer; retention policy approved |
| R4 | Masters / admin | Build editors for statuses, transitions, ageing buckets and settings with `validateTransitionConfiguration`, impact warnings, draft/publish and audit; align README/user guides/runbook | P1 | §6.2, §6.9, §6.11 | AC-12 end-to-end by Super Admin without redeploy |
| R5 | Workflow | Settle reopen-request semantics (keep CLOSED until HO reopens); implement the **required** submission-stage supporting document (mechanism per §6.2); protect statuses in use; make history immutable across config changes | P1 | §6.2 | AC-10, AC-11; config-change test preserves historical events |
| R6 | Documents | Align enforced file size/extension policy with the configured settings (or change the setting); make `futureDatePolicy` effective (`prisma/seed/seed.ts:72`; no runtime reader found); implement the scope's organization-controlled OneDrive/SharePoint + Graph integration required by FR-038 / scope §9.2 (or obtain stakeholder approval for the rclone/local alternative, §6.3) and wire the production mount; define missing/moved/quarantined document behaviour | P1 | §6.3, §6.8 | AC-05 at the approved MiB boundary; scan mode verified in production; mount-failure drill |
| R7 | Financials | Approve formulas and cross-field rules; add DB-level immutability for `initialClaimedAmount`; reconcile FinancialYear and outstanding definitions | P1 | §6.1 | AC-06, AC-07; DB-level immutability test |
| R8 | Analytics / reporting | Define one canonical filter contract shared by dashboard, register and export; fix open/status/FY/party/workload drill-downs; remove the export cap or make any truncation explicit and approved (AC-07); add reconciliation test | P1 | §6.1 | AC-07 for every tile and export; no silent truncation |
| R9 | Accessibility | Formal keyboard, focus, contrast and validation-message audit; fix tablist keyboard behaviour and any failures | P2 | — | Documented WCAG checklist results |
| R10 | Testing | Install dependencies in an approved environment; run unit, DB integration, E2E personas for AC-01…AC-16, `db:validate`, typecheck, lint and build; add capacity/performance and security-acceptance runs | P0 | §6.11, R1–R8 | Green CI plus recorded evidence per criterion |
| R11 | Operational recovery | Add/verify backup service, restore drill, RPO/RTO, document-store recovery, health checks and runbook corrections (actual compose services, real editors) | P1 | §6.4, §6.5 | Successful restore into a clean database; results recorded |
| R12 | User guides & training | Rewrite role guides to match implemented screens; run role-based training and administrative handover; nominate acceptance owner and capture sign-off | P2 | §6.11, R1–R8 | Guides accurate; training/handover signed by business and IT approvers |
| R13 | Matter data completeness | Add the **required** priority, due date, owner and HO handler to the create form and persistence (scope-validated); make the per-matter correspondence table filterable | P1 | §6.9 | FR-022 inputs and the responsibility fields round-trip; AC-04 + filterable table demo |
| R14 | Confidentiality (closed — §6A / 6.12) | **No work.** Decision approved as "no confidentiality flag"; entity / project / claim-type scope only | Closed | §6A / 6.12 | Decision recorded in §6A; no flag or access dimension exists or is to be added |
| R15 | Better Auth — feasibility and approval gate | Treat adoption as **user-directed** (6.13); obtain explicit approval for new packages/lockfile changes and for a read-only compatibility spike; verify official docs against Prisma 7.10.1, the `prisma-client` generator, `@prisma/adapter-pg`, Node 24 / Next 16, cookie/proxy behaviour, and whether custom password verification, custom IDs, disabled signup and required hooks are actually supported. Escalate only if the spike finds an incompatibility | P0 | §6.13, §9.2–§9.3 | Signed approval and written compatibility matrix; no code, install or lockfile change made by this planning task |
| R16 | Better Auth — identity, password and email strategy | Document the integration option per §9.4 (canonical `User` + adapter mapping preferred; parallel identity with a stable link; coordinated table replacement only if unavoidable). Preserve UUID user IDs and every grant/audit/history FK; **default: preserve existing passwords/Argon2id hashes**, with rehash or admin-led reset only as an explicitly approved exception (6.15); resolve optional, non-unique `email` and absent `name` against Better Auth's illustrated requirements; no signup, email notifications, SSO or MFA | P0 | §6.14–§6.16, R15 | Approved design note, FK/ID inventory and hash compatibility proof; no user ID or hash changed without an approved, tested migration |
| R17 | Better Auth — gated wiring with parity | Only after R15/R16 approval: add packages through the dependency owner; add the `/api/auth/[...all]` handler, Prisma adapter and `nextCookies()` only where the verified docs require them; adapt `requireUser`/`getCurrentUser` to server-side Better Auth session verification while retaining `CurrentUser`, lockout, idle timeout, forced change, admin reset/deactivation session revocation and audit events | P1 | R15, R16, §9.4–§9.5 | AC-16 auth and lifecycle sub-tests pass in non-prod; forged/expired/malformed tokens rejected server-side |
| R18 | Better Auth — authorization, audit and endpoint hardening | Keep `can`/`scopeWhere` authoritative; map Better Auth events to the existing `AuditEvent` vocabulary; prove client-supplied role/grant/identity fields cannot escalate privileges and public signup/sign-up endpoints are disabled or unauthorized; keep the Proxy as UX redirect only, never as an authorization decision | P0 | R16, R17, §6.16 | AC-16 access/endpoint sub-tests; direct endpoint probes; audit parity evidence |
| R19 | Better Auth — migration, backup and rollback rehearsal | Before any deployment: generate and review an **additive** Prisma migration, verify backups (`docs/operator-runbook.md:§4`), rehearse forward and rollback in a non-prod database, then obtain explicit deployment approval; keep identity/history preservation separate from the deliberate, approved invalidation of pre-cutover sessions and re-authentication; do not bundle with unrelated migrations | P0 | R16–R18, R11, §6.17 | Forward and rollback evidence recorded; signed deployment approval including the session-invalidation decision; production deploy only after the gate |

---

## 5. Recommended improvements (not mandatory for scope)

1. **Charting/Excel libraries:** adopt Recharts and ExcelJS only after a dependency-owner change and reviewed lockfile diff; preserve the current drill-down URLs and export columns (`docs/dependency-gaps.md:27-36`). Current SVG/OOXML fallbacks are functional.
2. **DB-level invariants:** extend beyond the `letters_app` privilege model with triggers/checks for amount rules and closed-matter writes if runtime evidence shows application-only enforcement is insufficient.
3. **Auth hardening:** breached-password screening and an MFA-ready flow before broader internet exposure (scope §12.3 risk mitigation; screening is also part of decision §6.6).
4. **Configuration safety:** draft/publish workflow with diff preview and rollback, beyond the current read-only validation warnings.
5. **Audit usability:** structured filtering by action/entity/time already exists; add saved views and export of audit evidence if UAT requests it (respecting redaction).
6. **Performance tuning:** revisit indexes and aggregation queries only after R10 produces measurements; do not pre-optimize.
7. **Observability:** failed-job alerts and document-store/scan monitoring beyond `/api/health` (`app/api/health/route.ts`, `lib/health.ts`).

**Do not add** items explicitly excluded in §7, even if suggested by users. The user-directed Better Auth adoption is tracked in §9 only; it is not a "recommended improvement" and must not be used to introduce signup, email notifications, SSO, MFA or a relaxation of the controls in AC-16.

---

## 6. Business decisions required before the baseline is final

| # | Decision | Current provisional position (source) | Owner needed |
|---|---|---|---|
| 6.1 | Financial formulas and cross-field validation | Outstanding = `approved − settled`; `approved ≤ claimed`, `approved + rejected ≤ claimed`, `settled ≤ approved` (`lib/amount-revisions.ts:49-73`; `lib/analytics.ts:214-234`) | Business owner + IT |
| 6.2 | Approved workflow/status catalogue and reopen-request semantics; implementation mechanism for the **required** completion-submission supporting document | Illustrative 12-status/16-transition seed; supporting document is required by scope §5.2 step 3 / FR-027 but is not captured at submission; only "Verify and close" has `requiresClosureDocument`; `Reopen Requested` is OPEN (`prisma/seed/masters.ts:27-40`; `transitions.ts:17-103`) | Head Office process owner |
| 6.3 | Document repository and integration | Scope requires org-controlled OneDrive/SharePoint with a service identity and **Microsoft Graph**, subject to validation, and prefers a SharePoint library (scope §2.1, §9.2, §14 decision #2). Source has no Graph integration; the local/rclone fallback (`lib/storage.ts:61-70`) is an unapproved deviation — any alternative needs stakeholder approval | IT + Microsoft 365 admin + stakeholders |
| 6.4 | Recovery targets (availability, RPO/RTO) | Scope recommends 99.5%, RPO 24 h, RTO 8 h; not approved (scope §8, §14 decision #4) | Business + IT |
| 6.5 | Retention (application, documents, audit) | **APPROVED:** indefinite retention; no automatic purge or deletion for application records, documents or audit history. | Legal + IT; approved in this session |
| 6.6 | Accounts/password policy | 12-char minimum (`lib/auth/password.ts:3,8`), 5 failures/15 min, 30-min idle timeout (`lib/auth/policy.ts`; `prisma/seed/seed.ts:63-69`); scope §14 decision #3 also calls for breached-password controls and confirmation of the reset process, neither resolved | IT security |
| 6.7 | Hosting/network pattern | Docker image + Compose; app bound to localhost; proxy/WAF to be supplied at host level (`docker-compose.yml`; `docs/operator-runbook.md:§1`) | IT/infra |
| 6.8 | Allowed file types and size | Enforced 20 MiB/file, 25 MiB/letter, 10 files, incl. `.doc/.xls/.msg/.eml`; 50 MiB setting unused (`lib/validation/files.ts:3-17`; `seed.ts:70-80`) | Business + IT security |
| 6.9 | Validated masters | 28 projects/3 entities seeded; party list and workflow catalogue still need validation; staff/HO details have no schema fields (`README.md:81-100`) | Business data owner |
| 6.10 | Self-verification prevention rule | **APPROVED 2026-11-28 (§6A):** the original submitter of a completion cannot verify or close that same completion, even if their role changes later. Identity comes from the latest `submit` workflow event, not the current role. Enforced in the Server Action and mirrored in the UI. | Head Office process owner |
| 6.11 | Acceptance owner and tester personas | **APPROVED 2026-11-28 (§6A):** formal UAT is required; acceptance owner is the Head Office process owner; required personas: Super Admin, Project Manager, HO User, scoped denied user, Auditor. UAT has not been executed. | Sponsor + IT |
| 6.12 | Confidentiality controls | **APPROVED 2026-11-28 (§6A): no confidentiality flag.** Access remains entity / project / claim-type scope only. Conditional R14 is closed; no new access dimension is to be built. | Business + IT security / Legal |
| 6.13 | User-directed Better Auth adoption, integration model and feasibility escalation (§9.4) | Adoption is **directed by the user**, not an open go/no-go preference; it is not adopted in code yet (no package/route/table; `techstack.md:9` says "planned later"). Open items are feasibility, integration model and approvals; only a verified incompatibility is escalated back for a decision. This plan grants no implementation approval | Sponsor + IT security + dependency owner |
| 6.14 | Identity, user IDs, email and name representation (§9.4 A/C) | Current IDs are UUIDs referenced by 11 `RESTRICT` FKs (`migration.sql:452-557`; `User.roleId` at `:452` references `Role`, not `User`); `email` is optional and non-unique (`schema.prisma:176`), there is no `name` field (only `displayName`), and login is username-only. Synthetic/internal email, data cleanup or verified custom-field configuration are all open | IT + business data owner |
| 6.15 | Password hash strategy (§9.4 B) | **Default: preserve existing Argon2id hashes and unchanged logins** (`lib/auth/password.ts:1-24`); no rehash path exists and Better Auth's custom-verification support is **not verified** here. Rehash-on-login or admin-led reset are explicitly approved **exceptions only**, never an automatic migration step | IT security |
| 6.16 | Session/lockout/forced-change/cookie/proxy parity and audit vocabulary (§9.4 D–F) | Current 7-day httpOnly/SameSite=Lax cookie, UUID session ID, settings-driven idle timeout and 5/15 lockout are implemented (`lib/auth/session.ts:8-28`; `lib/auth/index.ts:100-251`); Proxy is presence-only (`proxy.ts:5-26`). Whether Better Auth supports equivalent controls is unverified; no control may be weakened | IT security + process owner |
| 6.17 | Cutover, session invalidation, backup/rollback and deployment approval (§9.5 gates) | Not approved. Backup procedure exists (`docs/operator-runbook.md:§4`) but no restore evidence. Preserving user identities/history is separate from a deliberate, approved invalidation of pre-cutover sessions and one re-authentication; no migration, package change or deployment is authorized by this document | IT + business sponsor |

---

## 6A. Approved decisions — Phase 1 close-out and Phase 3 direction (2026-11-28)

These decisions are **approved** and supersede the provisional positions in §6 for
the items named below. They are recorded here so subsequent phases do not
reopen them. They grant no implementation authority beyond the stated phase.

1. **6.10 — submitter/verifier separation (approved).** The identity that submitted
   a completion (the latest `submit` workflow event for the matter) can never
   verify or close that same completion, even if their role or scope is later
   expanded or changed. The Server Action remains authoritative; the UI hides
   `verify`/`close` controls for that identity. This is identity-based, not
   label- or role-based.
2. **Phase 3 — dynamically defined workflows (approved, Phase 3 only).** The
   future workflow configuration must support approval targets defined by
   **role, department or named people**; conditions based on **project and
   document type**; and **parallel / any / one** approval patterns. These are
   Phase 3 capabilities: no workflow schema, seed, transition editor or
   approval-pattern engine is added in Phase 1. Phase 3 must preserve the 6.10
   identity guard for any verify/close-equivalent approval action, including
   when approval targets are dynamic.
3. **Phase 3 — dynamic roles (approved, Phase 3 only).** Super Admins will be
   able to define roles through the UI; role definitions are **persisted in the
   database**, carry permissions and scopes, and their **role IDs are usable as
   workflow node targets** (decision 2). Phase 1 keeps the seeded `RoleKey`
   baseline and makes no schema or migration change for this decision.
4. **6.12 — confidentiality (approved).** There is **no confidentiality flag**.
   Authorization uses only the existing **entity / project / claim-type** scope
   dimensions. Conditional R14 is closed and must not be implemented.
5. **6.11 — acceptance and personas (approved).** **Formal UAT is required**;
   the acceptance owner is the **Head Office process owner**. Required tester
   personas: **Super Admin, Project Manager, HO User, scoped denied user,
   Auditor**. UAT evidence is still outstanding; unit/persona tests are not UAT.
6. **Three Phase 1 low residuals (approved and completed).** The independent
   review's three Low findings — unfiltered claim-type picker, `view_audit`
   checked with an empty scope, and verify/close buttons still offered to the
   submitter — were approved as Phase 1 close-out work and are implemented in
   this working tree. Evidence is in `docs/phase-0-phase-1-report.md`.
7. **6.5 — retention (approved).** Application records, uploaded documents and
   audit history are retained indefinitely. No automatic purge or deletion
   behavior is authorized. Backup copy retention and legal hold/restoration
   procedures remain separately governed operational controls.

All other §6 decisions (including 6.1–6.4, 6.6–6.9 and 6.13–6.17) remain open
unless explicitly approved elsewhere.

---

## 6B. Approved Microsoft Entra SSO decisions (2026-12-10)

These decisions are **approved** and supersede any conflicting provisional
wording for authentication. They do not reopen §6A. Implementation is in this
working tree; real-tenant UAT and production rollout remain **NOT VERIFIED**.

1. Use Better Auth 1.7.29's built-in `socialProviders.microsoft` with the
   concrete single-tenant GUID, a certificate/private-key JWT (PS256,
   `x5t#S256`) in production, and no new authentication dependency. Development
   may use a short-lived secret.
2. Allowlist only: an app user must be pre-provisioned and linked by the exact
   Entra `(tenantId, oid)`. No signup, JIT provisioning, email/UPN linking or
   automatic account creation.
3. Entra object ID (`oid`) is identity; `tid`, issuer, audience and the exact
   linked account are validated. The app database remains the sole role and
   permission authority; Entra groups/app roles are ignored.
4. Regular Entra users are SSO-only and have no credential account. Local
   accounts are approved exceptions/break-glass only, covered by an external
   approval register and periodic review (no expiry field in v1).
5. Sessions: Entra has a 48-hour absolute cap from `Session.createdAt` plus the
   existing idle timeout; local sessions keep existing behaviour. Each Entra
   session binds the validated Microsoft Account in `Session.authIdentity`; a
   PostgreSQL `BEFORE INSERT` trigger on `"Session"` enforces the current
   User/Account state atomically, and `getCurrentUser` revalidates it. Relink/
   conversion/deactivation races therefore cannot leave a stale session. Admin
   deactivation immediately revokes sessions. At least one active local Super
   Admin must always remain.
6. Scopes are exactly `openid profile email`; no Graph `User.Read`,
   `offline_access`, refresh tokens or profile photo. `updateAccountOnSignIn`
   is false; implicit linking/signup are disabled.
7. The public Better Auth mutation surface stays disabled (`/sign-in/social`
   is 404). Login starts through an internal server action; only
   `/api/auth/callback/microsoft` is public.
8. SSO success, denial, link, relink, conversion and local-exception decisions
   are audited without tokens, secrets or emails. Best-effort audit never
   changes or blocks the authentication outcome.
9. Production requires separate app registrations per environment, exact
   redirect URIs, canonical `BETTER_AUTH_URL`/`APP_ORIGIN`, Conditional
   Access/MFA and enterprise-app assignment. See `docs/entra-sso.md`.

The additive migrations are `prisma/migrations/20261210120000_entra_sso` and
`20261210130000_entra_session_binding`; the guarded rollback is
`docs/migrations/entra-sso-rollback.sql`. The schema adds
`AuthSource { LOCAL, ENTRA }`, `User.authSource` (default `LOCAL`), nullable
`Account.entraTenantId`, nullable `Session.authIdentity`, and the
`enforce_session_identity_binding` session insert trigger/function.
`User.passwordHash` remains required; Entra users get an undisclosed random
Argon2id hash.

---

## 7. Exclusions (preserved from scope §2.2 — remain out of scope)

- Generation, drafting, dispatch or electronic signing of outgoing letters.
- Direct email ingestion, mailbox integration or email notification workflows.
- Microsoft Teams notifications or **scheduled reports**.
- **Historical migration** from the supplied claims or Change of Scope workbooks.
- Mobile application / mobile-optimized experience as a formal acceptance requirement (responsive browser behaviour is advisable only).
- Document version management; replacement is a new document or controlled correction with audit history (`lib/storage.ts:316-320`).
- Type-specific custom forms or Super Admin-created custom fields.
- **Individual-matter access exceptions** — access applies only through entity, project and claim-type dimensions.
- **Recommended amount** as a financial field.
- **GST computation** or separate GST tracking (GST remains a claim-type label only).
- Power Apps implementation.

---

## 8. Verification performed for this document

- Before replacement, `git status --porcelain` showed no modifications to `PLAN.md`; after all edits it shows only `M PLAN.md`.
- Inspected: `lib/authz.ts`, `lib/audit.ts`, `lib/matters.ts`, `lib/analytics.ts`, `lib/workflow.ts`, `lib/amount-revisions.ts`, `lib/clamav.ts`, `lib/storage.ts`, `lib/validation/{files,matter,shared}.ts`, `lib/master-data.ts`, `app/api/{export,documents/[id]/download,health}` routes, admin users/masters/workflow/audit pages, matter/workspace pages, dashboard, seed files, `prisma/migrations/*/migration.sql`, `scripts/append-only.sql`, `docker/entrypoint.sh`, `docker-compose.yml`, docs and the scope document.
- Counted seed data directly: 28 projects, 3 entities.
- Confirmed no Graph integration in implementation source; Graph is mentioned only in design notes/docs and in the scope.
- Confirmed `node_modules/` and the generated Prisma client are absent; therefore **no tests, build, typecheck or `prisma validate` were run**. Prior `db:validate` failure is not reported as a current result.
- An independent reviewer audited the claims, citations and coverage after drafting. Two rounds of confirmed corrections were applied to this file: decision cross-references renumbered to §6; scope-required fields kept as mandatory implementation; the completion-submission supporting document stated as a baseline requirement with only its mechanism open; repository wording aligned to the scope's OneDrive/SharePoint + Graph requirement (rclone/local is an unapproved deviation); the unused-validator claim corrected; the create call path traced end-to-end with both failure modes qualified; export-cap and FY/party drill-down causes corrected; scope §14 references changed to decision numbers; the catch-all admin placeholder path, password-policy sources, ClamAV `zINSTREAM` lines and `/admin/audit` role guard corrected; and the unresolved confidentiality decision (§6.12 / conditional R14) plus scope §14 decision #3 policy items added.
- A further read-only pass for the Better Auth section (§9) inspected `lib/auth/**` (8 files), `app/(auth)/**`, `proxy.ts`, `app/(app)/admin/users/actions.ts`, `lib/audit.ts`, `lib/authz.ts`, `prisma/schema.prisma`, `prisma/migrations/20261125123133_init/migration.sql`, the seed settings/admin creation, `package.json`, `.env.example`, `techstack.md`, `docs/hardening.md`, `docs/operator-runbook.md` and the auth-related tests. Two independent read-only explorers produced inventories of the auth flow and of the schema/FK surface; both corroborated the first-hand findings. `node_modules/` and the generated Prisma client are confirmed absent, so **no** tests, install, build, typecheck, lint, `prisma validate`, migration or deployment were run for this update.
- External documentation URLs in §9.2 were checked for form and attributed to the coordinator's external verification; they were **not re-fetched** in this worktree (no external access was used). Line citations were re-read against the files named. `git status --porcelain` still reports only ` M PLAN.md`. The intermediate 257-line working-tree version present before this update is uncommitted, so `git diff HEAD` compares against the older committed 370-line plan and shows mixed insertions/deletions; the Better Auth edits were applied as exact-match insertions into that intermediate version and did not revert or delete its text.
- **Correction log for the Better Auth update (independent reviewer):** counted the `User`-referencing `RESTRICT` foreign keys as **11**, not 12 (`User_roleId_fkey` references `Role`); updated the §2 heading and R10 to include AC-16; removed the unsupportable "additive diff" claim above; corrected the `mustChangePassword` citation to `requireUser` (`lib/auth/index.ts:253-262`) rather than the change flow; completed the Proxy citation range to `proxy.ts:28-42`; pointed gate 1 to §9.2 (coordinator-verified summary) plus §10 (URLs) rather than §10 alone; and disambiguated `user.seeded` to `prisma/seed/seed.ts:193-200`. The same review confirmed no installed packages, no overstated Better Auth feature support and all five URLs verbatim.

---

## 9. Better Auth adoption — dependency-ordered migration plan (planning only)

**Authority and status.** This section adds a *plan* only. Better Auth is **not installed or implemented**: no package appears in `package.json:26-43`, no `/api/auth/**` route exists, no Better Auth tables exist in `prisma/schema.prisma`, and `techstack.md:9` records it only as "Better Auth planned later". Nothing below authorizes a package install, lockfile change, migration, credential, external access or deployment. Adoption is **user-directed** (6.13), not an open business preference; feasibility, integration model and the remaining decisions 6.14–6.17 are open, and each gate in §9.5 requires explicit approval before work proceeds.

### 9.1 Scope boundary and non-goals

- **In scope (user-directed, subject to feasibility/approval gates):** change the *authentication provider mechanics* (sign-in endpoint, session token/cookie handling, password verification interface) while keeping local username/password sign-in and administrator-managed accounts.
- **Not in scope — do not enable:** public or self-service signup, email notifications/verification/reset links, SSO/social/OIDC providers, MFA/TOTP/WebAuthn, breached-password screening as an automatic control, user deletion, or any change to the scope exclusions in §7.
- **No weakening:** the current lockout, session/idle-timeout, password reset/change, forced password change, account deactivation, audit trail, role permissions, scoped grants or user-scoped access must be preserved or replaced with proven equivalent behaviour before cutover (AC-16). Better Auth is an identity/session provider here, **not** an authorization source: `can()`, `scopeWhere()` and `requireUser()` remain authoritative (`lib/authz.ts:51-133`; `lib/auth/index.ts:253-262`).
- **No scope creep:** AC-01…AC-15 gaps and decisions 6.1–6.12 remain as recorded; this migration does not close them and must not be used as a reason to defer R1–R14.

### 9.2 External references: what was checked and what was not

The coordinator verified the following public pages externally. This document uses them as **references, not instructions**, and checked only that the URLs are consistent and correctly attributed; the pages were not re-fetched here.

| Source (URL) | Coordinator-verified point | Local relevance | Verification status here |
|---|---|---|---|
| [Better Auth introduction](https://better-auth.com/docs/introduction) | Product/overview documentation | Starting point for the gate-1 API review | URL checked; content not re-fetched |
| [Next.js integration](https://better-auth.com/docs/integrations/next) | `toNextJsHandler` is used for `/api/auth/[...all]`; `nextCookies()` plugin supports Server Actions; verify sessions server-side; a cookie-existence check is **not** sufficient authorization | Confirms the planned route-handler shape, the need for `nextCookies()` where Server Actions set cookies, and that `proxy.ts:5-26` must stay a UX redirect only | URL checked; exact API names/options to re-verify at gate 1 |
| [Prisma adapter](https://better-auth.com/docs/adapters/prisma) | Adapter and Prisma migration workflow; **Prisma 8 is not currently supported** | Repo pins `@prisma/client`/`prisma`/`@prisma/adapter-pg` 7.10.1 (`package.json:28-36`) with the Prisma 7 `prisma-client` generator (`prisma/schema.prisma:1-4`); compatibility with 7.10.1 is **not established** by this note | URL checked; version compatibility **open** |
| [Username plugin](https://better-auth.com/docs/plugins/username) | Extends email/password; the illustrated signup requires email and name | Current `email` is optional/non-unique, there is no `name` (only `displayName`), and no signup screen exists (`schema.prisma:171-197`; `app/(auth)/login/login-form.tsx:14-36`) | URL checked; illustrated requirement is a risk, not proof that it is mandatory in every configuration — open with 6.14 |
| [Email/password authentication](https://better-auth.com/docs/authentication/email-password) | Email/password sign-in/up and defaults | Current sign-in is username-only and admin-managed; there is no email-based flow to preserve | URL checked; defaults and configuration options to re-verify at gate 1 |

**Explicitly unverified:** package names/versions, config keys, hook names, password-hash algorithm and override support, ID generation, session-token format, session expiry semantics, signup-disable mechanism, adapter model-field mapping and Prisma 7 adapter compatibility. No claim that any of these is supported is made in this plan.

### 9.3 Implemented now versus future Better Auth

| Concern | Implemented in code now (evidence) | Future Better Auth responsibility, if adopted | What must not regress |
|---|---|---|---|
| Sign-in identity | Username + password Server Action (`lib/auth/actions.ts:14-33`; `login-form.tsx:14-36`); unknown/inactive users return `invalid_credentials` (`lib/auth/index.ts:78-98`) | Provider sign-in endpoint and credential verification | Username-only login; no email field required of users; no signup |
| Password hashes | Argon2id via `@node-rs/argon2`, m=19456/t=2/p=1, 12-char minimum (`lib/auth/password.ts:1-24`); no rehash path | **Default: verify existing hashes unchanged**; rehash/reset only as an explicitly approved exception (§9.4 B, 6.15) | No bulk plaintext rehash (impossible), no forced mass reset without approval |
| Session store/token | `Session` UUID PK = cookie value; `expiresAt`, `lastSeenAt`, `ip`, `userAgent` (`schema.prisma:235-246`; `lib/auth/session.ts:8-18`) | Session creation/lookup/rotation under Better Auth | Provider session rows replace the old ones only through a **deliberate approved cutover invalidation** (6.17); user IDs/history are unaffected; token format assumption must be revisited |
| Cookie | `letters_session`, httpOnly, SameSite=Lax, `secure` in production, fixed 7-day `maxAge` (`lib/auth/session.ts:20-28`) | Cookie issuance/attributes, `nextCookies()` for Server Actions | Secure flag behind a TLS-terminating proxy; no relaxation of attributes |
| Idle timeout | Settings-driven, read per request; sliding `updateMany` with guarded refresh and stale-row deletion (`lib/auth/index.ts:174-251`; `lib/auth/policy.ts:1-19`) | Equivalent server-side idle enforcement, not just an absolute expiry | 60–604800 s bounds; changed settings affect live sessions; expired sessions cannot be revived |
| Lockout | `failedLoginCount`/`lockedUntil` on `User`, row-locked in the login transaction, 5 failures/15 min defaults, admin reset clears state (`lib/auth/index.ts:62-143`; `admin/users/actions.ts:211-220`) | Custom/rate-limit layer until equivalent behaviour is proven | Threshold/duration from `Setting`, audit names, no silent reset of counts, no per-IP-only substitute |
| Forced password change | `mustChangePassword` gate in `requireUser` (`lib/auth/index.ts:253-262`); change flow re-verifies current password and revokes other sessions (`:264-330`) | Preserved flag/gate after provider sign-in | No workspace access until changed; other sessions revoked on change |
| Admin reset / deactivation | Temp password + all-session revocation (`admin/users/actions.ts:195-231`); `isActive` + all-session revocation and last-admin guard (`:123-193`) | Operations remain local and admin-only | No email link, no self-service reset, no delete, at least one active Super Admin |
| Audit | `logAudit(tx, …)` → `AuditEvent` with `auth.login.failed|locked|succeeded`, `auth.logout`, `auth.password.changed`, `user.*` (`lib/audit.ts:18-31`; `lib/auth/index.ts:79-164,320-351`) | Hooks/custom code that write the **same** action names and actor IDs | Same vocabulary, actor UUIDs, transaction coupling and viewer filtering (`lib/audit.ts:139-228`) |
| Authorization | `AuthorizationUser` = `{ role: { key, permissions }, scopeGrants }`; deny-wins `can`/`scopeWhere` (`lib/authz.ts:26-133`) | Nothing: identity is mapped into the existing shape per request | No role/grant/permission derived from provider user metadata or client input |
| Email/name | `email String?`, non-unique; `displayName`; no `name`, no `emailVerified` (`schema.prisma:171-197`) | Satisfy provider requirements without turning email into a login identifier or notification channel | No automatic emails; username stays authoritative |
| Signup | Absent (admin create only, `admin/users/actions.ts:70-121`) | Must be explicitly disabled/unauthorized | No unauthenticated user creation or role assignment via provider endpoints |

### 9.4 Compatibility and design alternatives (open until decided under 6.13–6.16)

**A. Identity and stable user IDs.** Eleven `UUID → User(id)` foreign keys use `ON DELETE/UPDATE RESTRICT` (`migration.sql:452-557`): grants, sessions, matter owner/handler/creator/updater, correspondence creator, document uploader, amount revisions, workflow events and audit events. (`User.roleId` at `migration.sql:452` references `Role`, not `User`.) Any ID-format change is therefore a coordinated data migration, not a row update.
- *A1 (preferred pending spike):* keep existing `User` as the canonical account with its UUID `id`; add/mapping the provider's required tables and columns with a verified Prisma adapter configuration. Must confirm the adapter can map provider fields onto existing columns and tolerate extra required fields.
- *A2:* parallel Better Auth identity table(s) linked one-to-one to existing `User.id`, with all grants/history still referencing the existing UUID; sync admin creates/resets/deactivations in the same transaction. Higher dual-write complexity, lower FK risk.
- *A3:* replace the user table with provider-shaped tables and rewrite all FKs/history. Highest risk; **not recommended** without a separately approved, tested migration and backup/restore evidence.
- No integration option is selected yet; feasibility is being directed through the gates. Preserve `audit.userId`, `UserScopeGrant.userId` and all history actor IDs byte-for-byte across cutover. This identity/history requirement is **separate** from sessions: invalidating pre-cutover sessions at cutover is a deliberate, approvable operational step (6.17), not a failure to preserve identity.

**B. Existing password hashes.** Current hashes are Argon2id strings (`tests/seed.db.test.ts:57` asserts the `$argon2id$` prefix); no plaintext is available. **Default strategy: preserve every existing hash and login unchanged.**
- *B1 (default):* configure the provider to verify existing Argon2id hashes via a custom hash/verify interface — **only if** the gate-1 docs review confirms such an interface; new hashes can then be written in the provider format only on an actual password change/reset.
- *B2 (approved exception only):* retain `verifyPassword()` as the authoritative verifier in a wrapper during a phased cutover, rehashing only after a successful verified login — requires a verified interception point and explicit approval under 6.15.
- *B3 (approved exception only, not recommended):* admin-led mass reset. Operationally disruptive and weakens account continuity; requires explicit approval under 6.15.
- Bulk conversion without plaintext is impossible. If gate 1 proves B1 infeasible, escalate for an explicit decision between B2/B3 rather than silently changing credentials (6.15).

**C. Optional email versus provider requirements.** The [username plugin](https://better-auth.com/docs/plugins/username) extends email/password and its illustrated signup requires email and name; the repo has only optional `email` and `displayName`.
- *C1:* synthesize a deterministic, non-deliverable internal email (e.g. a reserved `.invalid` domain) for accounts lacking one, documented as provider plumbing only — never used for login or notifications.
- *C2:* require a unique real email for every account via data cleanup, if the business can supply one; absent emails make this impossible today.
- *C3:* configure email as optional/custom-mapped, **only if** the docs review confirms support.
- Whatever is chosen, signup and email notifications remain off, and `name`/`displayName` mapping must be explicit. Open under 6.14.

**D. Sessions, cookies, proxy and server-side checks.** The current `isSessionId()` accepts only UUIDs (`lib/auth/session.ts:8-13`), so an opaque provider token would be rejected until this is replaced with provider session verification. `proxy.ts:5-26,28-42` checks only cookie presence and refreshes the cookie on protected GETs; the [Next.js integration](https://better-auth.com/docs/integrations/next) states cookie existence is not authorization. Preserve httpOnly/SameSite=Lax/production Secure behaviour behind the TLS proxy, the 7-day browser cookie, and the settings-driven idle timeout (including live-setting changes). Add `nextCookies()` only where Server Actions set provider cookies. Every guarded page, Server Action and API route must call a server-side session verification (mapped into `requireUser`/`getCurrentUser`) before `can`/`scopeWhere`; a cookie alone must never authorize data. Do not confuse identity preservation with session continuity: user IDs, grants and history must be unchanged, while all pre-cutover sessions may be deliberately invalidated at cutover **only if approved under 6.17**, forcing one re-authentication. Open under 6.16.

**E. Lockout, disabled accounts, forced change and reset.** Preserve settings-driven failure counting and lock duration, the admin-unlock-by-reset behaviour actually implemented in code, immediate revocation of all sessions on deactivation/reset/password change (and rejection of inactive users on every request), and the `mustChangePassword` redirect. Provider-native rate limiting, if any, is **not** assumed equivalent; custom hooks/middleware must be verified before replacing the current code. Note the existing documentation drift: `docs/operator-runbook.md:108-114` describes an unlock control that is not present in `app/(app)/admin/users/actions.ts`, and `README.md:117` claims an auth settings editor not found in source — these are pre-existing gaps, not new features to add silently during migration.

**F. Audit parity.** Provider events must be translated into the same `AuditEvent` rows (actor UUID, action string, `entityType`, `entityId`, `meta`, `ip`) via verified hooks or explicit calls, with login success/failure/lock, logout, password change/reset and user changes all retained. Do not change the append-only/redaction gaps recorded in AC-13; do not emit emails or new external telemetry. Where possible write audit rows in the same transaction as the business change, matching `logAudit(tx, …)`.

**G. Authorization and privilege escalation.** Continue loading role and grants from the existing `Role`/`RolePermission`/`UserScopeGrant` tables into `AuthorizationUser` (`lib/authz.ts:26-38`). Provider configuration must not accept client-supplied role, grants, `isActive`, `emailVerified` or `mustChangePassword`; public signup and any provider endpoint that can create or elevate accounts must be disabled or return unauthorized. The `/admin/users` actions keep `canManageUsers()` (`app/(app)/admin/users/actions.ts:44-50`).

**H. Schema migration, backups and rollback.** Use an additive-first Prisma migration (new provider tables plus nullable/backfilled columns), generated and reviewed with `prisma migrate dev` in a non-production database only after approval. Avoid destructive changes, ID rewrites or FK drops in the same release. Take and verify a database dump before cutover (`docs/operator-runbook.md:§4`). Rollback = revert application code and package change, redeploy the previous image, and restore the pre-migration dump if the schema changed; provider-created session rows must be treated as invalid after rollback (all users re-authenticate). Forward cutover follows the same explicit rule: identity/history is preserved, but invalidation of old sessions requires the 6.17 approval. Rehearse both directions in non-prod; record results. Do not use `prisma db push` on shared databases (`README.md:174-176`).

**I. Dependency/version compatibility.** Current versions: Next 16.4.6, React 19.3.0, Prisma/@prisma/client/@prisma/adapter-pg 7.10.1, `@node-rs/argon2` ^2.2.2, Node 24 (`package.json:27-57`; `README.md:10-12`). The [Prisma adapter docs](https://better-auth.com/docs/adapters/prisma) note Prisma 8 is not currently supported, but that does **not** verify 7.x compatibility. Add packages only through the dependency owner with a reviewed lockfile diff and `npm audit --omit=dev` review (`docs/hardening.md:121-136`); no install may be performed in this planning worktree.

### 9.5 Dependency order and approval gates

1. **Gate 0 — confirm user-directed adoption and approvals (R15).** Sponsor, IT security and the dependency owner acknowledge 6.13 (adoption is directed) and open approvals for 6.14–6.17. If the spike later proves the adoption infeasible, escalate with options; do not silently convert it into a "no". No packages, migrations or deployments at this gate.
2. **Gate 1 — read-only compatibility spike (R15).** Re-read the source summary in §9.2 and the URLs in §10, check exact API names/options against the pinned versions, and write a compatibility matrix covering identity mapping, password verification (can existing Argon2id hashes be preserved?), session/cookie semantics, signup disablement, hook availability and Prisma 7 adapter support. No code merge, install or lockfile change.
3. **Gate 2 — design sign-off (R16).** Record the chosen integration/email option, the 11-FK identity inventory, and non-regression mapping for every AC-16 control. Default: preserve hashes and logins unchanged; any rehash or admin-led reset is a separate explicit approval under 6.15. Approve the migration shape and any deliberate session invalidation at cutover (6.17) before generating the migration.
4. **Gate 3 — non-production implementation and tests (R17, R18).** Only now may packages be added by the dependency owner, the schema/migration generated, and code wired. Run every AC-16 sub-test in §9.6 plus the existing unit/DB suites and `prisma migrate diff` drift check (`.github/workflows/ci.yml:48-61`).
5. **Gate 4 — cutover approval (R19).** Verified backup, rehearsed forward migration and rollback, signed deployment approval, and a chosen low-traffic window. Production deploy is a separate action; this document does not authorize it.

### 9.6 Acceptance tests (non-production evidence required before gate 4)

**9.6.1 Authentication and lifecycle.**
- **Default strategy:** existing seeded/admin and ordinary users sign in with unchanged username/password and unchanged Argon2id hashes; no user is reset purely because of the migration. If a hash-reset/rehash exception is explicitly approved under 6.15, **that approved strategy replaces this sub-test** and must verify every affected account can sign in with the new credential; the two strategies are never tested as simultaneous requirements.
- `mustChangePassword` accounts (seed, admin create, admin reset) are redirected to `/change-password` and cannot reach `/dashboard`, `/admin`, exports or downloads until changed (`lib/auth/index.ts:253-262`; `app/api/documents/[id]/download/route.ts:12-16`).
- Lockout after the configured threshold, lock duration from `Setting`, admin reset clearing failure state, and behaviour after lockout expiry remain as in `tests/auth.db.test.ts:106-132`.
- Idle timeout: shortening expires a live session, lengthening extends an unexpired one, expired sessions cannot be revived (`tests/auth.db.test.ts:134-177`); cookie flags remain httpOnly, SameSite=Lax, Secure in production, 7-day `maxAge`.
- Deactivation and reset revoke all sessions; a deactivated user is rejected even with an old cookie; last active Super Admin cannot be deactivated/demoted (`app/(app)/admin/users/actions.ts:135-175`; `tests/auth.db.test.ts:385-419`).
- Audit rows retain the action names `auth.login.failed|locked|succeeded`, `auth.logout`, `auth.password.changed`, `user.password_reset`, `user.created`, `user.updated`, `user.seeded` (`prisma/seed/seed.ts:193-200`), with the original actor UUIDs.

**9.6.2 Direct Better Auth endpoints, public signup and privilege escalation.**
- Probe the provider endpoints directly (not just through UI), including the sign-in/sign-up routes and any session/token endpoints documented at gate 1: unauthenticated signup/account creation is rejected/disabled and produces **no** `User`, `Session` or provider account row.
- A direct request cannot set or change `roleId`, `scopeGrants`, `isActive`, `mustChangePassword`, `emailVerified` or audit fields; a newly created provider identity (if any endpoint permits one) has no application role and therefore no access.
- Forged, expired, malformed and UUID-shaped-but-unknown session tokens are rejected by server-side verification; possession of a cookie alone does not return protected data. Confirm the Proxy still only redirects and never authorizes (`proxy.ts:5-26,28-42`; [Next.js integration](https://better-auth.com/docs/integrations/next)).
- Re-run the AC-01/AC-08/AC-09/AC-13/AC-14 persona checks after cutover: scoped grants/denies, submitter/verifier separation, `view_audit`, downloads and export behave as before.

**9.6.3 Access and data integrity.**
- `User.id` values are byte-for-byte unchanged; counts and joins for `UserScopeGrant`, `AuditEvent`, `AmountRevision`, `WorkflowEvent`, `Matter` owner/handler/creator and `Document.uploadedBy` are unchanged before/after. Identity/history preservation is **not** a claim that old sessions survive: if approved under 6.17, all pre-cutover sessions are deliberately deleted/invalidated once and users re-authenticate; verify the two separately.
- Every surface still applies `scopeWhere`/`can`: register, dashboard, matter detail, direct URLs, download and export; out-of-scope IDs return empty or 404.

**9.6.4 Migration and rollback.**
- Forward migration applies cleanly to a restored copy of the production-shaped database; `prisma migrate diff --exit-code` reports no drift (`.github/workflows/ci.yml:55-58`).
- Rollback reverts code/packages, restores the pre-migration dump, and the original username/password sign-in works again; provider-only sessions are invalid and users re-authenticate; grants/audit/history still join correctly. Record whether the forward cutover intentionally invalidated old sessions (6.17 approval) and confirm this did not alter any user ID, grant or history row.
- Backup file is created and its integrity verified before the rehearsal; results, timings and any manual steps are recorded for the gate-4 approver.

**9.6.5 Evidence rule.** These are required tests, **not** results: none has been run for this plan. Test files cited elsewhere remain evidence of intended coverage only.

### 9.7 Explicit implementation uncertainty and unresolved limitations

- Better Auth is not installed; no endpoint, hook, adapter or configuration was inspected in a local dependency. Everything in §9 about future behaviour is conditional on gate-1 verification.
- External pages were verified by the coordinator, not re-fetched here; exact API names, option keys, signup-disable behavior, custom hash/ID support, session semantics and Prisma 7 compatibility remain unverified.
- Adoption is user-directed (6.13); the integration/email option, session/lockout parity and cutover approvals (6.14–6.17) remain open. The **default** is to preserve existing hashes and logins; rehash or reset is an explicit 6.15 exception, and old-session invalidation at cutover is a separate explicit 6.17 decision.
- Pre-existing gaps that this plan exposes but does **not** silently fix: no auth-setting editor (`README.md:117` overstates it), no manual unlock UI (`docs/operator-runbook.md:108-114` overstates it), no audit redaction/truncation (AC-13), no auth audit for failed password changes or session refresh, and UUID-only cookie validation (`lib/auth/session.ts:8-13`).
- No tests, build, typecheck, lint, `prisma validate`, migration, install, credential, external access or deployment was performed for this update; `node_modules/` and the generated Prisma client are absent.
- This section was independently reviewed for consistency with §1–§8, the local citations, the coordinator's URL list and the working-tree diff; the discrete correction list is the "Correction log" bullet in §8.

### 9.8 Local source references

`package.json:26-43`; `techstack.md:9`; `lib/auth/{constants,session,policy,settings,lockout,password,actions,index}.ts`; `app/(auth)/login/login-form.tsx:14-36`; `app/(app)/admin/users/actions.ts:70-231`; `proxy.ts:5-26,28-42`; `lib/audit.ts:7-31,139-228`; `lib/authz.ts:26-133`; `prisma/schema.prisma:22-48,166-246,402-417`; `prisma/migrations/20261125123133_init/migration.sql:127-184,452-557`; `prisma/seed/seed.ts:63-69,170-202`; `tests/auth.db.test.ts`, `tests/lockout.test.ts`, `tests/password.test.ts`, `tests/proxy.test.ts`, `tests/seed.db.test.ts:51-64`; `docs/hardening.md:7-22,100-136`; `docs/operator-runbook.md:§4,108-114`; `.github/workflows/ci.yml:48-61`.

---

## 10. External sources

- https://better-auth.com/docs/introduction
- https://better-auth.com/docs/integrations/next
- https://better-auth.com/docs/adapters/prisma
- https://better-auth.com/docs/plugins/username
- https://better-auth.com/docs/authentication/email-password
