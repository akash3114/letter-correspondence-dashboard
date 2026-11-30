## Implementation plan

### Prisma 7 to 8 migration status

The incremental PostgreSQL migration is **partially complete**, not fully complete.

**Completed setup**

- Prisma 7 is preserved as `@prisma/prisma7@7.10.1` with `prisma7.config.ts` and the `prisma7` binaries.
- Database scripts, Docker migration/seed commands, and CI migration checks continue to use Prisma 7.
- Prisma 8 CLI `prisma@8.0.0-rc.36` and runtime `@prisma/orm-postgres@8.0.0-rc.25` are installed side by side.
- `prisma.config.ts` uses `definePrismaConfig`, `definePostgresConfig`, and `prisma7Schema("prisma/schema.prisma")`.
- `npx prisma contract emit` generated `generated/prisma8/contract.json` and `generated/prisma8/contract.d.ts`.
- Prisma 7 generation/validation, Prisma 8 contract emission, lint, formatting, typecheck, unit tests, build, and independent verification pass.
- The authenticated browser UI was checked on dashboard, claims, correspondence, master data, users, audit, settings, and new-claim routes; no Next.js error dialog appeared.

**Still incomplete**

- No route has been rewritten to `@prisma/orm-postgres`.
- The application still imports `generated/prisma/client` through the Prisma 7 setup.
- Prisma 7 still owns migrations and schema change tooling.
- Prisma 8 migration ownership has not been transferred with `db sign`, refs, `migration plan`, or `db migrate`.
- Prisma 7 has not been removed.

This repository is therefore in guide phases 1-2.5. It is not a finished Prisma 8 migration. No live database migration, destructive operation, seed, commit, push, or deployment was performed.

### Problem and proposed approach

Implement the remaining scope in `PLAN.md` in independently verifiable phases. Keep authentication and authorization behavior stable, close the P0 scope/RBAC, audit, workflow, document and reporting gaps, and run only explicitly approved compatibility, package, migration and deployment work for Better Auth.

### Safety and scope boundaries

- No package install or lockfile change until the R15/R16 dependency and compatibility approvals are recorded.
- No Better Auth implementation, Prisma migration, database cutover or deployment in the planning pass.
- No database schema changes outside reviewed migrations.
- No commits, pushes, PR creation or destructive operations.
- Preserve existing username/password, lockout, idle timeout, forced password change, account lifecycle, audit vocabulary and deny-wins authorization unless a gate proves and approves an equivalent replacement.
- Business decisions in `PLAN.md` §6 remain blockers where the plan names them. Required decisions are not silently inferred.

### Phase 0 - Baseline and decision inventory

1. Confirm the worktree baseline and existing uncommitted state.
2. Map `PLAN.md` R1-R19 to implementation work, tests and approval gates.
3. Record unresolved decisions 6.1-6.17 and split mandatory baseline work from conditional items such as confidentiality.
4. Establish the smallest test commands and acceptance evidence required for each phase:
   - `npm run lint`
   - `npm run test`
   - `npm run typecheck`
   - `npm run format:check`
   - `npm run db:validate`
   - `npm run test:db`
   - `npm run build`

**Exit criterion:** scope decisions and blockers are known; no implementation starts where the plan requires an owner decision.

### Phase 1 - P0 authorization and audit corrections

1. Fix matter creation end-to-end:
   - pass the current user into matter form options;
   - show only projects for which the user has scoped create access;
   - reject server-side create attempts outside a matching create scope or under a matching deny.
2. Apply the permission and scope consistently to export:
   - selected export scope must use `can(..., "export", scope)` and the matching scoped row filter;
   - preserve deny precedence.
3. Add `can(..., "view_audit")` to the per-matter audit path and align the `/admin/audit` guard with configurable permissions.
4. Add the submitter/verifier identity guard to workflow verification and closure.
5. Add persona and direct-entry tests for unauthorized projects, create grants/denies, export grants/denies, audit access and self-verification.

**Exit criterion:** AC-01, AC-08 and AC-13/AC-14 security-sensitive paths have passing persona tests and direct-URL/Server Action evidence.

### Phase 2 - Append-only audit and production security

1. Apply `scripts/append-only.sql` only through an approved environment setup and verify restricted `letters_app` privileges.
2. Implement or remove documented audit redaction/truncation and document the approved indefinite/no-purge retention policy.
3. Correct audit permission and actor-value behavior.
4. Prepare production topology and hardening: host/TLS/WAF/proxy, restricted admin endpoints, security headers, CSRF/rate-limit checks, logging and health verification.

**Exit criterion:** history writes fail under the app role, sensitive audit values are handled as approved, and a fresh-host security checklist passes.

### Phase 3 - Masters and workflow

1. Implement status, transition and ageing-bucket editing behind Super Admin access.
2. Add settings editing and runtime-setting reads through the existing validated master/setting model.
3. Add configuration impact validation, draft/publish behavior and complete audit coverage.
4. Correct reopen semantics so PM requests remain CLOSED until authorized HO reopen.
5. Implement the required completion-submission supporting document mechanism after decision 6.2.
6. Protect statuses/transitions used in history and verify historical configuration cannot change past events.
7. Add workflow persona tests for separation of duties, closure documents, reopen behavior and configuration changes.

**Exit criterion:** AC-10, AC-11 and AC-12 pass with end-to-end Super Admin and workflow personas.

### Phase 4 - Matter data, documents and financial reporting

1. Add priority, due date, owner and HO handler create/persistence fields after the data validation decision.
2. Make the per-matter correspondence table filterable.
3. Align file-size and extension policy with an approved runtime setting and exact boundary behavior.
4. Make the future-date policy effective.
5. Implement or obtain approval for the organization-controlled OneDrive/SharePoint/Graph document integration; document mount-failure and quarantine behavior.
6. Approve financial formulas and cross-field rules, add database-level initial-amount immutability, and reconcile financial-year/outstanding definitions.
7. Establish one dashboard/register/export filter contract, fix drill-downs and remove or explicitly warn for export truncation.
8. Add reconciliation tests that prove dashboard tile counts, register rows and exports agree.

**Exit criterion:** AC-04 through AC-07 and AC-05 document paths pass the agreed boundary and reconciliation tests.

### Phase 5 - Better Auth feasibility and design gates

1. Gate 0: record user-directed adoption and approvals for decisions 6.13-6.17.
2. Gate 1: perform a read-only compatibility spike against the pinned Next 16, React 19, Prisma 7.10.1 and Node 24 versions.
3. Produce a compatibility matrix covering:
   - existing UUID/foreign-key identity;
   - existing Argon2id password verification;
   - provider session, cookie and proxy behavior;
   - signup disablement;
   - hooks and audit mapping;
   - Prisma 7 adapter support.
4. Gate 2: get written sign-off for identity, email/name, password and session migration design.
5. Stop and escalate if official docs or the pinned dependency compatibility does not support an approved requirement; do not weaken current controls.

**Exit criterion:** a compatibility matrix and signed design decisions exist; no package, lockfile, schema or code change occurred before this gate.

### Phase 6 - Better Auth non-production implementation

1. Add dependencies only through the dependency owner and review the lockfile and npm audit.
2. Add the verified route, Prisma adapter mapping, provider tables/columns and `nextCookies()` usage only where required.
3. Map provider sessions into existing server-side `requireUser`/`getCurrentUser` verification.
4. Preserve lockout, idle timeout, forced change, reset/deactivation, audit actions and deny-wins authorization.
5. Prove direct provider endpoints cannot create or elevate users.
6. Run all AC-16 auth/lifecycle, authorization, audit and endpoint tests in a non-production database.
7. Independently verify the implementation and reconcile findings before repair cycles.

**Exit criterion:** AC-16 parity passes with recorded evidence and no privilege-escalation or authorization regression.

### Phase 7 - Migration, recovery and acceptance

1. Create and review an additive-only Prisma migration and verify migration drift.
2. Back up and rehearse forward migration and rollback in a clean non-production database.
3. Rehearse restore/RPO/RTO/document recovery and run the target-capacity/performance tests.
4. Run accessibility, security, unit, DB, build and persona acceptance suites.
5. Rewrite role guides/runbook and run role-based training/handover.
6. Gate 4: collect deployment, cutover and session-invalidation approvals before any production action.

**Exit criterion:** signed UAT/security evidence, successful backup/restore, passing CI-equivalent checks and explicit production cutover approval.

### Verification sequence

- Run focused tests after each implementation phase.
- Run independent implementation, testing and verification perspectives.
- Repair only from concrete failing evidence.
- A phase is complete only when its exit criteria and required acceptance tests pass.
- Use `npm run format` if formatting checks fail and apply unrelated formatting changes only when necessary.

### Phase deliverables

- Implemented code and focused tests by acceptance criterion.
- Exact changed-file evidence.
- Exact validation commands and pass/fail results.
- Independent verification findings and resolution.
- Migration and rollback evidence where applicable.
- Unresolved risks and follow-up decisions.
