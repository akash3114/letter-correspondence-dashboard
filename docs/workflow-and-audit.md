# Workflow and audit

This document describes the workflow engine (`lib/workflow.ts`), the audit
viewer (`/admin/audit`), and the boundary between rules enforced in application
code and rules that require database privileges.

## Engine rules

`getAvailableActions(user, matter)` queries active `StatusTransition` rows from
the matter's current `statusId`, includes each transition's `allowedRoles`, and
returns only transitions where:

- the user's role key is in `allowedRoles`;
- `can(user, actionKey, { entityId, projectId, claimTypeId })` is true (role
  permission or scope grant, with deny winning); and
- the transition is active.

The returned `WorkflowAction` carries the action key, label, and rule flags
(`requiresRemarks`, `requiresClosureDocument`, optional
`requiresSupportingDocument` and `approvalMode`) so the UI can build the right
dialog. Dynamic targets and project/document-type conditions are also evaluated
for the current user before an action is offered.

`executeTransition(user, matterId, actionKey, { remarks, documentId,
supportDocumentId })` runs one
`db.$transaction` and, in order:

1. Re-reads the matter with `scopeWhere(user, actionKey)` so out-of-scope rows
   are invisible (not just rejected after the fact).
2. Refuses `verify`/`close` by the identity that last submitted a completion
   (decision 6.10), even if that user's role or custom role later changes.
3. Blocks `create`, `edit` and `upload`-style actions when the current status
   category is `CLOSED`.
4. Re-checks `can()` on the matter scope and role membership in `allowedRoles`,
   finds the active transition, and applies project/document-type conditions.
5. Enforces non-empty (trimmed) remarks. A closure document must exist, belong
   to this matter and be marked `isClosureDocument`. Completion submission
   additionally requires `supportDocumentId` (or `documentId`) to be a `CLEAN`
   document on the same matter. Dynamic approval nodes record one approval per
   distinct identity against the latest published config version; ALL needs
   every eligible approver, ANY/ONE need one. Until satisfied, no status change
   is written and a `workflow.approval` audit row is appended.
6. Claims the row with a compare-and-increment optimistic lock:
   `updateMany({ where: { id, version }, data: { version: { increment: 1 }, ... } })`
   must affect exactly one row. A zero count is retried up to three times with a
   full re-read; a persistent conflict returns a clear "reload and try again"
   message.
7. Sets `closedAt = now` only when a matter first enters a CLOSED status. A
   `reopen_request` that stays CLOSED retains the original closure time and
   ageing; only the authorized `reopen` action from CLOSED to OPEN clears
   `closedAt` and resets `ageingStartDate` to today's UTC-midnight date.
   `updatedBy` is set to the acting user.
8. Writes a `WorkflowEvent` with `fromStatusName`/`toStatusName` snapshots,
   remarks and document ID, plus an `AuditEvent` via `logAudit(tx, ...)` with
   action `workflow.transition`, `before: { statusId }`,
   `after: { statusId, statusName }`, and `meta: { actionKey, remarks }`.

Database errors are converted to `{ ok: false, message }`; the function never
throws. Success returns `{ ok: true, toStatusId, toStatusName }`.

### Closed matters

Closed statuses are read-only for content edits. The only actions offered or
performed from a closed status are the transitions explicitly defined there:
`reopen` and `reopen_request` (both require remarks). `Reopen Requested` is
seeded as CLOSED so a PM request keeps `closedAt` and ageing intact; only an
authorized HO `reopen` transition clears them and restarts ageing from the
current UTC date. A direct POST that tries an `edit`/`upload`/`create` on a
closed matter is rejected in the transaction, even if a misconfigured
transition exists.

### Transition matrix (from `prisma/seed/transitions.ts`)

| From                                                                      | To                     | Action key       | Label                    | Roles     | Remarks | Closure doc | Support doc |
| ------------------------------------------------------------------------- | ---------------------- | ---------------- | ------------------------ | --------- | ------- | ----------- | ----------- |
| Draft                                                                     | Active/Open            | `edit`           | Activate                 | all       | no      | no          | no          |
| Awaiting Response                                                         | Active/Open            | `edit`           | Continue action          | all       | no      | no          | no          |
| Active/Open                                                               | Completion Submitted   | `submit`         | Submit completion        | managers  | yes     | no          | yes         |
| Completion Submitted                                                      | Under Review           | `verify`         | Start review             | reviewers | no      | no          | no          |
| Under Review                                                              | Clarification Required | `verify`         | Return for clarification | reviewers | yes     | no          | no          |
| Clarification Required                                                    | Completion Submitted   | `submit`         | Resubmit                 | managers  | yes     | no          | yes         |
| Under Review                                                              | Verified and Closed    | `close`          | Verify and close         | reviewers | yes     | yes         | no          |
| Verified and Closed / Settled/Closed / Rejected/Closed / Withdrawn/Closed | Reopen Requested       | `reopen_request` | Request reopen           | managers  | yes     | no          | no          |
| Verified and Closed / Settled/Closed / Rejected/Closed / Withdrawn/Closed | Reopened               | `reopen`         | Reopen                   | reviewers | yes     | no          | no          |
| Reopen Requested                                                          | Reopened               | `reopen`         | Reopen                   | reviewers | yes     | no          | no          |
| Reopened                                                                  | Active/Open            | `edit`           | Continue action          | all       | no      | no          | no          |

`managers` = `SUPER_ADMIN`, `PROJECT_MANAGER`; `reviewers` = `SUPER_ADMIN`,
`HO_USER`; `all` = all three roles. The matrix is illustrative and still needs
business sign-off. `requiresSupportingDocument` is a separate flag on the
transition and is enforced against a clean same-matter document. The seed is
idempotent and never overwrites existing rows, so an existing database must be
reviewed and published through `/admin/workflow` to pick up these defaults.
A Project Manager has no `verify`/`close` permission in the seeded role
defaults, so the permission check blocks those actions independently of the
transition roles.

### Configuration validation

`validateTransitionConfiguration(transitions, statuses)` is pure. It is shown
on `/admin/workflow`, is re-run on every transition save, and blocks publishing
when it reports an error:

- error: an active, non-closed status has no active outgoing transition;
- error: no active status is marked initial;
- warning: a status used by a transition is inactive, or a closed status in use
  has no active outgoing transition.

The Super Admin editors at `/admin/workflow` maintain statuses, transitions,
ageing buckets, approval targets (system role, custom role, department or named
user) and project/document-type conditions. Publishing creates a new immutable
`WorkflowConfigVersion` snapshot; published rows cannot be changed or deleted
(the migration adds a trigger), and `WorkflowEvent` status-name snapshots are
never rewritten by later edits. Statuses already used by matters or workflow
events cannot be renamed or change category. Custom roles and departments are
maintained in the Roles & departments view at `/admin/users?tab=roles` (the old
`/admin/roles` URL redirects there); custom roles keep the user's stable
`Role.key` and add persisted permissions/scopes, never `configure`.

## Audit viewer

`/admin/audit` is a Server Component. `requireUser()` enforces sign-in, and
users without `canAny(user, "view_audit")` get a 404. Filters (action, entity
type, entity ID, user ID, from/to dates, page) are read from the async
`searchParams` Promise inside a `<Suspense>` boundary and preserved in
pagination links. Timestamps display in IST; date filters are interpreted as
UTC calendar days. `before`/`after` JSON is pretty-printed by
`auditJsonToText`; the sanitization happens earlier, at the single viewer
serialization boundary described below.

`listAuditEvents(user, query)` in `lib/audit.ts`:

- refuses when `canAny(user, "view_audit")` is false;
- scopes `entityType = "Matter"` rows to matter IDs returned by both
  `scopeWhere(user, "view")` and `scopeWhere(user, "view_audit")`;
- shows non-matter/global events only to users holding an **unscoped**
  `view_audit` grant (`can(user, "view_audit")`), never by a hard-coded role key;
- paginates (`page >= 1`, `1 <= pageSize <= 100`, default 25) and returns
  `{ rows, total, page, pageSize }`;
- serializes JSON payloads recursively, converting `bigint` (money) to decimal
  strings and dates to ISO strings, with a circular-reference guard.

### Viewer-only redaction and bounds

`serializeAuditPayload` is the one boundary used for the `before`, `after` and
`meta` fields of `AuditEventView`. It masks values whose keys match,
case-insensitively, `password`, `secret`, `token`, `hash`, `authorization`,
`cookie` or API-key variants (`apiKey`, `api_key`, `x-api-key`), replacing them
with `[REDACTED]` without recursing into the value. Output is bounded: strings
longer than 2,000 characters, arrays/objects with more than 100 entries and
nesting deeper than 12 levels are cut short with a `[Truncated]` marker (objects
use an `__truncated__` marker key). Bigint-to-decimal, Date-to-ISO and
`[Circular]` handling are preserved.

This is a viewer safety net only. `logAudit(tx, event)` is unchanged: callers
pass an existing transaction client so the business change and its audit row
commit or roll back together, and the stored JSONB keeps its original values.
Callers must still avoid writing secrets into audit events. Retention decision
6.5 is approved as indefinite/no purge for application records, documents and
audit history. No purge/deletion behavior is implemented.

## Enforced in code vs. by the DBA

| Control                                                                | Where                                                            | Status                                                                  |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Transition roles, `can()` scope checks, remarks/closure-document rules | `lib/workflow.ts`                                                | Enforced in the application                                             |
| Scope filtering and audit visibility                                   | `lib/audit.ts`                                                   | Enforced in the application                                             |
| Optimistic lock and status/closedAt/ageing updates                     | `lib/workflow.ts` transaction                                    | Enforced in the application                                             |
| Append-only `AmountRevision`, `WorkflowEvent`, `AuditEvent`            | `scripts/append-only.sql`                                        | **Requires DBA action** — not a migration                               |
| Immutable published config versions                                    | Phase 3 additive migration trigger                               | Enforced in the database once the additive migration is applied         |
| Production DB identity                                                 | `letters_app` role with `SELECT`/`INSERT` only on history tables | Connect with this role in production; provision credentials out of band |

`scripts/append-only.sql` is idempotent, is not run by `prisma migrate deploy`
or the app entrypoint, and never touches migration history. It creates
`letters_app` if missing, clears stale direct grants, revokes
`UPDATE`/`DELETE`/`TRUNCATE` from `PUBLIC` as well as the role, and grants
`USAGE`/`SELECT`/`INSERT` on the three history tables. The tables must remain
owned by the migration/DBA role and `letters_app` must not inherit a broader
role, otherwise ownership or membership can bypass these grants. The local
Docker/owner user remains intentionally unrestricted so migrations, seeds and
fixtures keep working.

`npm run verify:append-only` repeats the check against a disposable isolated
database (`APPEND_ONLY_VERIFY_DATABASE_URL`) that already has migrations
applied: it re-applies the DBA script, asserts SELECT/INSERT and denied
UPDATE/DELETE/TRUNCATE, and exercises each operation under `letters_app` in
rolled-back transactions. It refuses to run without an explicit URL or if that
URL matches `DATABASE_URL`/`TEST_DATABASE_URL`.
