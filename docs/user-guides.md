# User guides (by role)

Sign in at `/login`. A seeded or reset account must set a new password at
`/change-password` before the workspace opens. Sessions end after 30 minutes of
inactivity (configurable) and lock after 5 failed logins for 15 minutes.

The sidebar has **Overview** (`/dashboard`), **Claims** (`/claims`),
**Correspondence** (`/correspondence`) and **Claims register** (`/register`).
Administration screens appear only for Super Admins. What you can see in each
list is limited to your assigned entity / project / claim-type scope.

## SUPER_ADMIN

- **Overview / register:** portfolio-wide KPIs and the full claims register; any
  tile drills down to a filtered register. Export the current filtered view as
  an `.xlsx`/CSV file; every export is audited.
- **Claims:** open any matter in scope, including matters owned by others, and
  use "Preview access as user" in Users & access to check what another role can
  see/do before granting it.
- **Users & access** (`/admin/users`): create/deactivate users, reset passwords
  (the user must change it at next login), edit role permissions and
  allow/deny scope grants. Deny grants win. Use an allow grant covering all
  scopes for global access. All changes are audited.
- **Master data** (`/admin/masters`): maintain entities, projects, parties,
  claim types, document types, statuses, transitions, ageing buckets and
  settings. Deactivate values rather than deleting them so history still reads.
  After changing transitions, confirm each open status has an outgoing action.
- **Audit log** (`/admin/audit`): review logins, permission/master changes,
  amount revisions, exports and downloads.
- You can perform any action, including verify/close/reopen, but you are still
  subject to the workflow rules and audit trail.

## HO_USER (head office)

- **Overview / register:** monitor open claims, ageing buckets, financial
  exposure and workload; drill from a tile into the filtered register and open a
  matter from there.
- **Claims workspace** (`/claims/[id]`): review the header, timeline, letter
  chain, documents, amount history and workflow history. Add correspondence and
  attachments while the matter is open.
- **Workflow:** submit/return for corrections, **verify and close** matters
  according to the allowed transitions shown on the matter. Only actions
  permitted for your role and the current status are offered; remarks are
  required where the transition demands it, and a closure document may be
  required to close. You may also reopen matters where the transition matrix
  allows it.
- **Amounts:** edit claimed/approved amounts only with a **mandatory reason**;
  the old value, new value, reason, your identity and time are saved in the
  amount history. Never change an amount without explaining the source.
- **Documents:** open the Documents tab and download only files that completed
  scanning; infected or pending files are never offered.

## PROJECT_MANAGER

- **Claims:** create a claim from **New claim** (`/claims/new`) with its first
  letter and scanned attachment, then track it in the Claims workspace. Add
  follow-up letters from the matter via **Add letter**
  (`/claims/[id]/letters/new`), choosing incoming/outgoing direction, reference,
  dates, from/to parties, subject, stated amount and any earlier letters in the
  same matter that it refers to.
- **Claims register / Correspondence:** filter and sort your own matters, save
  filters in the URL, and check the latest letter/reference and document count.
- **Amounts and status:** update claimed amounts with a **mandatory reason**
  (recorded in amount history), and use the transitions offered to you — e.g.
  activate, continue or submit for review. **Project Managers cannot verify or
  close a matter**; that is an HO action.
- **Closed matters are read-only:** once a matter's status is in the `CLOSED`
  category, editing details, uploading letters and changing amounts are
  rejected. Only defined reopen / request-reopen actions remain available. Use
  "Request reopen" with remarks if you need to add information, then wait for HO
  to reopen it.
