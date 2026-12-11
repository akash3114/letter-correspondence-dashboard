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
  claim** (current claimed minus received, shown exactly even if negative). Below them, one
  combined panel ranks entities (SPV) beside a claim-type donut and compact
  legend, and a project panel ranks projects with approved and closed counts.
  The ageing comparison sits last as a full-width compact row list. Each view
  keeps a screen-reader-only data table and native titles; there are no visible
  detail tables beneath the charts.
- **Project-wise claims:** projects are ranked by combined approved and closed
  activity in a compact list. Teal marks claims with a recorded approved
  amount and amber marks claims in a closed-status category (a closed claim may
  also be approved). The first seven projects are shown; **Show all** reveals the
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
  register. Dashboard filters change the charts on that page; a tile or chart
  link translates the active dashboard filters into the canonical register
  contract. KPI links expose claimed, approved, received and balance columns so
  the clicked-through rows reconcile with the tile; export carries the same
  rows and measures. Export the register view
  as an `.xlsx`/CSV file; every export is audited. A single export contains at
  most 500,000 rows; when more claims match, the register shows an explicit
  warning and the file and response are marked truncated. Never treat a marked
  export as complete. Financial year means 1 April to 31 March of the latest
  document date, falling back to the claim's created date when it has no
  document.
- **Claims:** open any matter in scope, including matters owned by others, and
  use "Preview effective access" in Users & access to check what another role
  can see/do before granting it.
- **Users & access** (`/admin/users`): the single admin page for people and role
  configuration. The People view (default) creates/deactivates users, resets
  passwords (the user must change it at next login), edits personal allow/deny
  scope grants, and opens **Manage access** to set a user's system role, optional
  custom role, optional department, and active state. The create forms also
  assign the starting system role, an optional active custom role, an optional
  active department, and one or more active project assignments in the same
  submission; role responsibilities come from the selected roles and project
  assignments scope those permissions without adding new ones. The Roles &
  departments view (`/admin/users?tab=roles`) edits system-role permissions,
  custom roles, and departments. Deny grants win. Use an allow grant covering all
  scopes for global access. All changes are audited.
- **Master data** (`/admin/masters`): maintain entities, projects, parties,
  claim types and document types. Deactivate values rather than deleting them so
  history still reads.
- **Approval workflow** (`/admin/workflow`): the guided editor. Choose a
  template or build a path of steps and decisions, assign roles, teams or named
  people, and use **Test** with a real claim before publishing. **Save** keeps a
  draft that is not live; **Check** validates the path on screen; **Review &
  publish** shows which active claims continue or restart and requires explicit
  restart confirmation. A status used by history cannot be renamed or change
  category.
- **Advanced workflow settings** (`/admin/workflow/advanced`): the raw
  RoutingDesigner, WorkflowBuilder, transition matrix, ageing buckets and
  project/document conditions. Use these only when trained; the guided editor is
  the normal path.
- **Approval sequence:** in the guided editor, edit a step and choose “one after
  another” when A must act before B, or “at the same time” when several groups
  review together. Use “a specific number must approve” for a quorum. The
  advanced screen still exposes the remaining raw rule fields.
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
- **Upload limits:** each document allows at most 10 files. The per-file ceiling
  is set by the administrator (50 MiB by default, exactly 50 MiB accepted) and
  the files for one document may total 10x that ceiling (500 MiB by default,
  exactly 500 MiB accepted). Allowed types are PDF, DOC/DOCX, XLS/XLSX,
  JPG/JPEG, PNG, MSG and EML. Files are scanned before they are accepted and
  only clean files can be downloaded.
- **Future dates:** the document date and received/sent date follow the future
  date policy. Under **warn**, a future value is saved and recorded in the
  audit metadata; under **block**, it is rejected with a field error. The claim
  due date is a scheduling field and is not subject to this policy.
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
