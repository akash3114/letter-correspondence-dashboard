# User guides (by role)

Sign in at `/login`. A seeded or reset account must set a new password at
`/change-password` before the workspace opens. Sessions end after 30 minutes of
inactivity (configurable) and lock after 5 failed logins for 15 minutes.

The sidebar has a single **Claims** destination (`/dashboard`) with the KPIs and
four charts, plus the **Register** destination (`/register`).
Actions on the dashboard open the canonical claims register at `/register` or a
claim workspace at `/claims/[id]`; the old `/claims` and `/correspondence` URLs
redirect to `/register`. Dashboard filters affect the dashboard only and are
never carried to the register. Administration screens appear only for Super
Admins (the audit log also appears for anyone holding `view_audit`). The sidebar
remembers whether it is expanded or collapsed in a cookie, so navigation names
stay visible without a click. Only **Super Admin** and **HO User** (head office)
open the dashboard; **Project Managers** land on `/register` and are redirected
there from `/dashboard`. What you can see in each list is limited to your
assigned entity / project / claim-type scope.

### Dashboard controls

- **Primary board:** exactly four financial KPI cards across the full content
  width: **Total claimed** (the claimed amount), **Approved claim** (the
  approved amount), **Received amount** (the settled amount), and **Balance
  claim** (approved minus received, never shown below zero). Below them, one
  combined panel ranks entities (SPV) beside a claim-type donut and compact
  legend, and a project panel ranks projects with approved and closed counts.
  The ageing comparison sits last as a full-width compact row list. Each view
  keeps a screen-reader-only data table and native titles; there are no visible
  detail tables beneath the charts.
- **Project-wise claims:** projects are ranked by combined approved and closed
  activity in a compact list. Teal marks claims with a recorded approved
  amount and amber marks claims in a closed-status category (a closed claim may
  also be approved). The first six projects are shown; **Show all** reveals the
  rest. Every project row links to the register filtered to that project, and
  the full list remains in the screen-reader table.
- **Filters:** use the **Filters** button beside the dashboard title to open a
  compact drawer. It shows an active-filter count and a clear action, and holds
  the same URL-backed multi-selects — entity, project, claim type, status and
  party — plus free-text search and created-from/created-to dates. Closing the
  drawer reserves no page column; the charts keep the full width.
- **Ageing:** the compact bucket rows use the fixed 30-day default to mark a
  bucket as aged. A claim counts as aged when its whole ageing bucket is at
  least that old, so `31-60`, `61-90` and `over 90` count at 30 days while
  `16-30` does not. Each row shows the bucket, claim count and claimed amount.
  The dashboard no longer exposes a threshold control.

## SUPER_ADMIN

- **Claims dashboard / register:** portfolio-wide KPIs and the full claims
  register. Dashboard filters change the charts on that page only; register
  tiles and links always open an unfiltered register. Export the register view
  as an `.xlsx`/CSV file; every export is audited.
- **Claims:** open any matter in scope, including matters owned by others, and
  use "Preview effective access" in Users & access to check what another role
  can see/do before granting it.
- **Users & access** (`/admin/users`): the single admin page for people and role
  configuration. The People view (default) creates/deactivates users, resets
  passwords (the user must change it at next login), edits personal allow/deny
  scope grants, and opens **Manage access** to set a user's system role, optional
  custom role, optional department, and active state. The Roles & departments
  view (`/admin/users?tab=roles`) edits system-role permissions, custom roles,
  and departments. Deny grants win. Use an allow grant covering all scopes for
  global access. All changes are audited.
- **Master data** (`/admin/masters`): maintain entities, projects, parties,
  claim types and document types. Deactivate values rather than deleting them so
  history still reads.
- **Visual workflow builder** (`/admin/workflow`): arrange status, transition,
  approver and ONE/ALL/ANY gate tiles on the workflow map. Dragging changes only
  presentation; the directed status/action connections define execution order.
  Review the impact summary, save the draft layout, resolve validation messages,
  and publish an immutable version. A status used by history cannot be renamed or
  change category.
- **Approval sequence:** create separate connected transition stages for “A
  verifies, then B approves.” Use an ALL / AND gate when every eligible target must
  approve and ANY / OR when any one eligible target is sufficient. The advanced
  editors still expose ageing buckets, project/document conditions, and rare
  fields that are not part of the visual map.
- **Roles & departments** (`/admin/users?tab=roles`): define custom roles and
  departments for dynamic approval targets, and attach them to users through
  **Manage access** on the People view without changing their system role
  identity. The old `/admin/roles` URL permanently redirects here.
- **Settings** (`/admin/settings`): edit validated operational settings.
- **Audit log** (`/admin/audit`): review logins, permission/configuration/master
  changes, amount revisions, approvals, exports and downloads.
- You can perform many actions, but you remain subject to workflow rules, the
  submitter/verifier separation (decision 6.10) and the audit trail. The identity
  that submitted a completion cannot verify or close it, even if roles change.

## HO_USER (head office)

- **Claims dashboard / register:** monitor open claims, ageing buckets, entity
  and claim-type amounts and project-wise claims; filter the dashboard for your
  own analysis, then open the unfiltered register to reach a matter.
- **Claims workspace** (`/claims/[id]`): review the header, timeline, document
  chain, amount history and workflow history. Add documents and attachments
  while the matter is open.
- **Workflow:** submit/return for corrections, **verify and close** matters
  according to the allowed transitions shown on the matter. Only actions
  permitted for your role and the current status are offered; remarks are
  required where the transition demands it, a clean supporting document is
  needed to submit completion, and a closure document may be required to close.
  You may also reopen matters where the transition matrix allows it.
- **Amounts:** edit claimed/approved amounts only with a **mandatory reason**;
  the old value, new value, reason, your identity and time are saved in the
  amount history. Never change an amount without explaining the source.
- **Documents / Attachments:** open the Documents tab for the letter chain and
  the Attachments tab for uploaded files; download only files that completed
  scanning. Infected or pending files are never offered.

## PROJECT_MANAGER

- **Register first:** you sign in straight into the claims register at
  `/register`; the analytics dashboard is not available to your role, and
  `/dashboard` redirects to the register.
- **Claims:** create a claim from **New claim** (`/claims/new`) with its first
  document and scanned attachment, then track it in the Claims workspace. Add
  follow-up documents from the matter via **Add document**
  (`/claims/[id]/letters/new`), choosing incoming/outgoing direction, reference,
  dates, from/to parties, subject, stated amount and any earlier documents in the
  same matter that it refers to.
- **Claims register:** filter and sort your own matters, save filters in the URL,
  and check the latest document reference and attachment count.
- **Amounts and status:** update claimed amounts with a **mandatory reason**
  (recorded in amount history), and use the transitions offered to you — e.g.
  activate, continue or submit for review. **Project Managers cannot verify or
  close a matter**; that is an HO action.
- **Closed matters are read-only:** once a matter's status is in the `CLOSED`
  category, editing details, uploading documents and changing amounts are
  rejected. Only defined reopen / request-reopen actions remain available. Use
  "Request reopen" with remarks if you need to add information; the matter
  stays CLOSED with its original closure time and ageing until an authorized HO
  user reopens it.
