# Project Plan — Letters, Notices & Claims Dashboard

Source of truth: `Project_Scope_Letters_Notices_Claims_Dashboard.docx` (v1.0). Stack: see `techstack.md`.

Decisions applied on top of the scope:

- Document storage: SharePoint/OneDrive mounted into the app via **rclone** (no Microsoft Graph integration for now).
- Hosting: deliver a **Docker image** + `docker-compose.yml`; target is any Linux VM or cloud container host.
- Business sign-off steps are excluded from this plan.

---

## 1. Register Columns (working headers)

The main matter register, the Excel export and the create/edit forms are built around these headers.

| # | Header | Level | Field / source | Notes |
|---|---|---|---|---|
| 1 | Number | Matter | `matter.number` | System-generated, unique, read-only. Format `<PROJECTCODE>-<YYYY>-<seq>` (e.g. `NH48-2026-0007`). |
| 2 | Project | Matter | `matter.projectId` → Project | SPV is derived from the project. Exactly one project per matter. |
| 3 | Type | Matter | `matter.claimTypeId` → ClaimType | From Claim Type master. |
| 4 | Amount from description | Correspondence | `correspondence.statedAmount` | Amount stated in the letter body. Register shows the value from the latest letter. Optional. |
| 5 | Remarks | Matter | `matter.remarks` | Free text. Workflow remarks are stored separately in workflow history. |
| 6 | Subject | Matter | `matter.subject` | Each letter also has its own subject. |
| 7 | Upload | Correspondence | `document[]` | Files attached to correspondence entries. Register shows the document count/link to the latest letter. |
| 8 | From | Correspondence | `correspondence.fromPartyId` | Party master. Register shows latest letter. |
| 9 | To | Correspondence | `correspondence.toPartyId` | Party master. Register shows latest letter. |
| 10 | Letter reference | Correspondence | `correspondence.referenceNo` | Register shows latest letter reference + date (FR-026). |
| 11 | Claimed Amount | Matter | `matter.currentClaimedAmount` | Revisions require a reason and are audited (FR-044). `initialClaimedAmount` is set once at creation. |
| 12 | Approved Amount | Matter | `matter.approvedAmount` | Audited on change. |
| 13 | Status | Matter | `matter.statusId` → Status | Detailed status. High-level Open/Closed is derived. |

Other scope fields (Raised By/Against, rejected/settled/outstanding amounts, owner, HO handler, due date, priority) stay in the data model. They are available as optional register columns, filters and export columns, but are not shown by default.

**Assumption to confirm:** "Amount from description" is the amount stated in a letter (correspondence-level). If it means a single matter-level value, move it to `matter` — this is a one-field change.

---

## 2. Architecture

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| RP[Reverse proxy - Caddy/Nginx]
  RP --> APP[Next.js app container]
  APP --> DB[(PostgreSQL)]
  APP -->|INSTREAM| AV[ClamAV clamd]
  APP -->|write/read files| STG[/staging volume/]
  APP -->|write/read files| MNT[/mnt/documents - rclone mount/]
  RC[rclone mount] --- MNT
  RC -->|Microsoft 365| SP[(SharePoint / OneDrive)]
```

- Single Next.js app (UI + server actions + route handlers). No separate backend service.
- All authorization, validation and workflow checks run on the server.
- Files are never served directly from SharePoint/OneDrive; downloads stream through an authorized app route.

### 2.1 Document storage with rclone

- rclone runs as a sidecar container (or on the host) with `rclone mount remote:LettersDashboard /mnt/documents --vfs-cache-mode writes --dir-cache-time 30s`, using FUSE (`/dev/fuse`, `SYS_ADMIN` cap) and a shared bind propagation mount (`rshared`) into the app container.
- rclone config (`rclone.conf`) is mounted as a secret; it uses an org-controlled account/app registration, not a personal user password.
- Folder layout: `/<SPV>/<ProjectCode>/<MatterNumber>/<CorrespondenceId>/<documentId>_<sanitizedFilename>`.
- DB stores: relative path, original filename, size, MIME type, SHA-256, scan status, uploaded by/at. The DB `documentId` is the stable identifier, not the path.
- Upload flow:
  1. Stream upload to the local **staging volume** (size limit enforced while streaming).
  2. Validate extension allowlist + magic-byte MIME check.
  3. Scan with ClamAV (`clamd` over TCP). Status: `PENDING` → `CLEAN` / `INFECTED` / `FAILED`.
  4. If clean: copy to the mount under a temp name, verify size/hash, rename to final name, delete staging copy.
  5. If infected: keep in a quarantine folder on local disk, mark the record, never expose it.
- Download flow: permission check → check `CLEAN` → stream from mount with `Content-Disposition: attachment` → audit event.
- Mount health: the app checks a sentinel file (`/mnt/documents/.healthcheck`) on `/api/health`; if it is unavailable, uploads are blocked with a clear error and downloads return "temporarily unavailable" (records are not marked deleted).
- No overwrite: re-uploads always create a new document record (FR-037).

---

## 3. Data Model (Prisma)

Money is `BigInt` rupees. Timestamps are UTC (`timestamptz`), displayed in IST.

### Masters

- `Entity` (SPV): id, code, name, isActive
- `Project`: id, entityId, code, name, section, state, chainage, lengthKm, nhNumber, tollPlaza, isActive
- `Party`: id, name, kind (SPV/NHAI/Contractor/Other), isActive
- `ClaimType`: id, code, name, isActive
- `DocumentType`: id, name, isClosureDocument, isActive
- `Status`: id, name, category (`OPEN`/`CLOSED`), isInitial, sortOrder, isActive
- `StatusTransition`: id, fromStatusId, toStatusId, actionKey, label, requiresRemarks, requiresClosureDocument, allowedRoleIds[], isActive
- `AgeingBucket`: id, label, minDays, maxDays (nullable), sortOrder
- `Setting`: key, value (max file size, allowed extensions, session timeout, lockout threshold, future-date policy)

### Identity & access

- `User`: id, username, passwordHash, displayName, email, roleId, isActive, failedLoginCount, lockedUntil, passwordChangedAt, mustChangePassword
- `Role`: id, key (`SUPER_ADMIN`/`HO_USER`/`PROJECT_MANAGER`), name
- `RolePermission`: roleId, action (allow defaults)
- `UserScopeGrant`: userId, effect (`ALLOW`/`DENY`), entityId?, projectId?, claimTypeId?, actions[] (null dimension = all)
- `Session`: id, userId, expiresAt, lastSeenAt, ip, userAgent

### Core

- `Matter`: id, number, projectId, entityId (denormalized for filtering), claimTypeId, subject, description, remarks, priority, raisedById, raisedAgainstId, ownerUserId, hoHandlerUserId, dueDate, statusId, ageingStartDate, closedAt, initialClaimedAmount, currentClaimedAmount, approvedAmount, rejectedAmount, settledAmount, latestCorrespondenceId, createdBy/At, updatedBy/At, version (optimistic lock)
- `Correspondence`: id, matterId, direction (`INCOMING`/`OUTGOING`), referenceNo, letterDate, receivedSentDate, fromPartyId, toPartyId, subject, summary, remarks, statedAmount, createdBy/At
- `CorrespondenceReference`: correspondenceId, referencedCorrespondenceId (same matter only)
- `Document`: id, correspondenceId, documentTypeId, storagePath, originalName, sizeBytes, mimeType, sha256, scanStatus, uploadedBy/At, supersedesDocumentId? (correction link)

Outstanding Amount is computed (`approved - settled`) in queries and views, not stored.

### History & audit (append-only)

- `AmountRevision`: matterId, field, oldValue, newValue, reason, userId, at
- `WorkflowEvent`: matterId, fromStatusId, toStatusId, actionKey, remarks, documentId?, userId, at, plus a snapshot of status names
- `AuditEvent`: id, at, userId, action, entityType, entityId, before (jsonb), after (jsonb), ip, meta (jsonb) — covers logins, failed logins, user/permission changes, master changes, exports and downloads
- The app DB role has `INSERT`/`SELECT` only on these tables (`REVOKE UPDATE, DELETE`), applied via migration.

### Key indexes

`matter(projectId, claimTypeId, statusId)`, `matter(entityId)`, `matter(number) unique`, `correspondence(matterId, letterDate)`, `correspondence(referenceNo)`, `auditEvent(entityType, entityId, at)`.

---

## 4. Authorization Design

One server module `lib/authz.ts`:

- `can(user, action, scope?)` → boolean, where `scope = { entityId, projectId, claimTypeId }`.
  1. Role must allow the action (or a user grant adds it).
  2. Matching `DENY` grant → false (deny wins).
  3. Matching `ALLOW` grant covering entity/project/claimType → true.
  4. Super Admin → true.
- `scopeWhere(user, action)` → Prisma `where` clause, used by **every** list, search, dashboard aggregate and export query, so unauthorized rows never leave the DB.
- Actions: `view, create, edit, upload, download, submit, verify, approve, close, reopen, reopen_request, export, view_audit, configure`.
- Direct URLs (`/matters/[id]`, document downloads) re-check `can()` and return 404 for out-of-scope records.
- Super Admin gets a "Preview access as user" screen showing the effective scope (risk mitigation from the scope).

---

## 5. Workflow Engine

- `lib/workflow.ts` → `getAvailableActions(user, matter)` and `executeTransition(user, matterId, actionKey, { remarks, documentId })`.
- `executeTransition` in one DB transaction:
  1. Lock the matter row (`SELECT ... FOR UPDATE` / version check).
  2. Find an active `StatusTransition` from the current status with that `actionKey`.
  3. Check the role and `can(user, action, matterScope)`.
  4. Enforce `requiresRemarks` / `requiresClosureDocument`.
  5. Update status (+ `closedAt` / clear it on reopen; reset `ageingStartDate` on reopen).
  6. Insert `WorkflowEvent` + `AuditEvent`.
- Closed matters are read-only: all edit/upload actions are rejected when status category = `CLOSED`, except transitions defined from that status (reopen / request reopen).
- PM cannot verify/close (no permission on those actions; enforced in both seed and engine).
- Seed the baseline transition matrix from the scope (section 5.4).
- Configuration validation when saving transitions: every non-closed status has at least one outgoing transition; at least one initial status; warn if a status in use is deactivated.

---

## 6. Screens

| Area | Screens |
|---|---|
| Auth | Login, forced password change, account locked message |
| Dashboard | KPI tiles (total/open/closed/by key status), financial exposure (claimed/approved/rejected/settled/outstanding in ₹ crore), ageing buckets, distribution by SPV/project/type/status/party/FY, workload by PM/HO handler, trends (new/closed per month). Every tile drills down to the filtered register. |
| Matter register | Table with the 13 headers, column chooser, filters (section 7.2 of the scope), saved URL filters, pagination, sorting, Excel export |
| New matter | Form: project, type, subject, description, raised by/against, claimed amount, owner, due date, priority, remarks + first correspondence with upload |
| Matter workspace | Header (number, project, type, status, amounts), action buttons (only allowed transitions), tabs: Timeline · Correspondence table · Documents · Amount history · Workflow history · Audit |
| Add correspondence | Direction, reference, dates, from/to, subject, summary, stated amount, referenced earlier letters (multi-select), files + document type |
| Amount edit | Dialog with mandatory reason |
| Transition dialog | Remarks + closure-document picker when required |
| Admin | Users (create, activate/deactivate, reset password), role permissions, user scope grants + effective-access preview, masters (entities, projects, parties, claim types, document types, statuses, transitions, ageing buckets), settings, audit log viewer |

Desktop-first (Chrome/Edge), basic responsive layout, accessible shadcn components.

---

## 7. Folder Structure

```
/
├─ app/
│  ├─ (auth)/login/
│  ├─ (app)/dashboard/
│  ├─ (app)/matters/            # register, new, [id] workspace
│  ├─ (app)/admin/              # users, access, masters, workflow, settings, audit
│  └─ api/                      # health, documents/[id]/download, export
├─ components/                  # ui (shadcn), tables, charts, forms
├─ lib/
│  ├─ auth/                     # session, password, lockout
│  ├─ authz.ts
│  ├─ workflow.ts
│  ├─ audit.ts
│  ├─ money.ts                  # rupees <-> crore formatting
│  ├─ storage/                  # staging, clamav, mount writer/reader
│  ├─ export/                   # exceljs builders
│  └─ validation/               # zod schemas
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/
│  └─ seed/                     # masters, statuses, transitions, projects.csv
├─ tests/                       # vitest unit + integration
├─ e2e/                         # playwright
├─ docker/                      # rclone, caddy configs
├─ Dockerfile
├─ docker-compose.yml
└─ .env.example
```

---

## 8. Delivery Phases

Each phase ends with working, tested, deployable software.

### Phase 0 — Foundation (week 1)

- Scaffold Next.js + TypeScript (strict), Tailwind, shadcn/ui, ESLint, Prettier.
- Prisma + Postgres, docker-compose for local dev (postgres, clamav, rclone optional — local folder fallback via `DOCUMENTS_ROOT`).
- Vitest + Playwright set up; GitHub Actions CI: lint, typecheck, test, build image.
- `Dockerfile` (multi-stage, `output: "standalone"`, non-root user), `/api/health`.
- **Done when:** `docker compose up` serves a health page and CI is green.

### Phase 1 — Auth, users & masters (weeks 2–3)

- Local login/logout with Argon2id, DB sessions (httpOnly cookie), idle timeout, lockout after N failures, forced password change on first login/reset. Keep all auth code behind `lib/auth/` (`getCurrentUser`, `login`, `logout`) so Better Auth can replace it later without touching feature code.
- Super Admin user management + role defaults + scope grants.
- `authz.ts` with unit tests for allow/deny/precedence matrices.
- Master CRUD screens; inactive values hidden for new selection but shown on history (FR-017).
- Seed: roles, claim types, document types, statuses, transitions, ageing buckets, settings, Super Admin, 28 projects (from `prisma/seed/projects.csv`, prepared from the workbook).
- Audit events for logins, user/permission changes and master changes.
- **Done when:** AC-01 (access part), AC-12 (masters/access) pass.

### Phase 2 — Matters, correspondence & documents (weeks 4–6)

- Matter create/edit with server-side Zod validation (section 6.4 of the scope: project ↔ SPV, raised by ≠ against, non-negative amounts, cross-field amount rules, date rules, duplicate warnings).
- Matter number generator (transaction-safe per-project/year sequence).
- Correspondence add (incoming/outgoing), multi-reference to earlier letters in the same matter, `latestCorrespondenceId` maintenance.
- Storage pipeline: staging → ClamAV → rclone mount; authorized download route; mount health check.
- Matter workspace: timeline + correspondence table + documents.
- Amount revisions with reason + `AmountRevision` history.
- Matter register with the 13 headers, filters, sorting, pagination, scoped queries.
- **Done when:** AC-02, AC-03, AC-04, AC-05, AC-06, AC-13 pass.

### Phase 3 — Workflow (weeks 7–8)

- Workflow engine + transition dialogs; only allowed actions shown.
- Completion submission, HO review/return/verify-close, reopen request, HO reopen.
- Closed matters read-only.
- Admin transition editor with configuration validation.
- **Done when:** AC-08, AC-09, AC-10, AC-11, AC-12 (workflow) pass.

### Phase 4 — Dashboards & export (weeks 9–10)

- Aggregation queries (all via `scopeWhere`), ageing bucket calculation (from `ageingStartDate` for open matters), FY bucketing (Apr–Mar).
- Dashboard tiles and Recharts charts with drill-down to register URL filters.
- Excel export of the current filtered register (13 headers + optional columns, crore display + raw INR columns), export audit with filter context and row count.
- **Done when:** AC-07, AC-14 pass; dashboard totals reconcile with register and export in tests.

### Phase 5 — Hardening & release (weeks 11–12)

- Security: CSRF (server actions + origin check), security headers/CSP, rate limiting on login, upload limits, dependency audit, OWASP checklist pass.
- Performance: seed ~10k matters / 50k letters, verify register/dashboard < 3 s; add indexes as needed.
- Backups: nightly `pg_dump` container with 30-day retention + restore script; document-store backup is handled by SharePoint/OneDrive retention.
- Logging: structured JSON logs (pino) to stdout; health check covers DB, ClamAV and mount.
- Docs: `README` (run/deploy), runbook (rclone setup, backup/restore, user unlock), short user guides per role.
- **Done when:** AC-15 passes and a clean deploy from the image on a fresh Linux VM works end-to-end.

---

## 9. Testing Strategy

| Layer | Tool | Focus |
|---|---|---|
| Unit | Vitest | `authz` matrices, workflow transitions, money formatting, validation schemas, ageing/FY calculation |
| Integration | Vitest + test Postgres (Testcontainers or compose service) | Scoped queries never return out-of-scope rows; transition transactions; audit rows written; append-only enforcement |
| E2E | Playwright | One persona per role (Super Admin, HO approver, HO view-only, PM); maps each scenario to AC-01…AC-15 |
| Storage | Integration with local folder + EICAR test file | Clean/infected paths, mount-unavailable behavior |

CI runs unit + integration on every push, E2E on PRs to `main`.

---

## 10. Deployment

`docker-compose.yml` services:

| Service | Image | Notes |
|---|---|---|
| `app` | built from `Dockerfile` | Env from `.env`; volumes: `staging`, `documents` (rclone mount, `rshared`) |
| `db` | `postgres:16` | Named volume; not exposed publicly |
| `clamav` | `clamav/clamav` | Signature auto-update; internal network only |
| `rclone` | `rclone/rclone` | `mount` command, `/dev/fuse`, `SYS_ADMIN`, `rclone.conf` as secret |
| `proxy` | `caddy` | TLS (auto or provided certs), security headers; only public-facing service |
| `backup` | `postgres:16` + cron script | Nightly `pg_dump` |

Key env vars: `DATABASE_URL`, `SESSION_SECRET`, `DOCUMENTS_ROOT=/mnt/documents`, `STAGING_ROOT`, `CLAMAV_HOST`, `CLAMAV_PORT`, `MAX_UPLOAD_MB`, `APP_TIMEZONE=Asia/Kolkata`.

Migrations run on container start (`prisma migrate deploy`) before the server boots.

---

## 11. Open Technical Items

| Item | Default used until decided |
|---|---|
| Meaning of "Amount from description" | Correspondence-level stated amount (see section 1) |
| Outstanding formula | `approved - settled` |
| Cross-field amount rules | approved ≤ current claimed; rejected + approved ≤ current claimed; settled ≤ approved |
| Allowed file types | PDF, DOCX, XLSX, JPG/JPEG, PNG |
| Password policy | Min 12 chars, lockout after 5 failures for 15 min, 30-min idle timeout |
| Future dates on letters | Warn, not block |
| SharePoint library vs OneDrive for rclone remote | SharePoint document library recommended; rclone config supports either |
| Confidential flag | Not implemented; can be added as an extra access dimension later |

---

## 12. Work Split (2 Developers)

Split by ownership area so both can work in parallel with minimal merge conflicts.

- **Dev A — Platform & Controls:** infrastructure, database, auth, permissions, workflow engine, audit, document storage, admin security screens.
- **Dev B — Business Features & UI:** app shell, masters UI, matters, correspondence, register, dashboards, export.

### 12.1 Day 1–2: Shared contracts (both, together)

Agree on these before splitting; Dev B builds against stubs until Dev A delivers the real versions.

| Contract | Owner | Stub available to Dev B |
|---|---|---|
| `prisma/schema.prisma` (section 3) | Dev A | Full schema committed on day 2; later changes via PR reviewed by Dev B |
| `lib/auth`: `getCurrentUser()`, `requireUser()`, `login()`, `logout()` | Dev A | Returns a seeded Super Admin |
| `lib/authz`: `can(user, action, scope)`, `scopeWhere(user, action)` | Dev A | `can` → `true`, `scopeWhere` → `{}` |
| `lib/audit`: `logAudit(tx, event)` | Dev A | No-op |
| `lib/workflow`: `getAvailableActions()`, `executeTransition()` | Dev A | Returns static actions / updates status directly |
| `lib/storage`: `saveUpload(file, meta)`, `streamDocument(id)` | Dev A | Writes to local `DOCUMENTS_ROOT` folder, no scan |
| `lib/money`: rupees ↔ crore formatting | Dev B | — |
| `lib/validation`: Zod schemas for matter/correspondence | Dev B | — |
| UI kit: layout, data-table, form components | Dev B | — |

### 12.2 Week-by-week

| Week | Dev A — Platform & Controls | Dev B — Business Features & UI |
|---|---|---|
| 1 | Day 1: repo scaffold only — Next.js + TS (strict), Tailwind, `shadcn init` (config + `components/ui` folder, no components), ESLint/Prettier; push to `main`. Days 2–5: Prisma + Postgres, docker-compose (db, clamav), Dockerfile, CI, `/api/health`, full schema + first migration | Days 1–2: draft `lib/money` + Zod schemas and wireframe the shell while scaffold lands. Days 2–5 (on top of A's scaffold): add the shadcn components needed, app shell (sidebar, header, routing groups), reusable data-table (TanStack) and form components |
| 2 | Login/logout, sessions, Argon2id, lockout, idle timeout, forced password change, route protection middleware | Master CRUD screens: entities, projects, parties, claim types, document types, ageing buckets, settings |
| 3 | `authz` (roles, grants, deny precedence) + unit tests; Super Admin user management, role permissions, scope grants, effective-access preview; seed (roles, statuses, transitions, masters, 28 projects CSV, Super Admin) | New matter form (with first correspondence), matter number generator, matter edit, server-side validation + duplicate warnings |
| 4 | `audit` module + append-only DB grants; audit events for auth, users, masters; audit log viewer | Matter workspace: header, correspondence table, timeline, add correspondence (incoming/outgoing, multi-reference), `latestCorrespondenceId` |
| 5 | Storage pipeline: staging, size/extension/MIME checks, ClamAV scan, rclone mount writer, quarantine, authorized download route, mount health check; rclone service in compose | Upload UI (multi-file, document type), documents tab, amount edit dialog with reason + amount history tab |
| 6 | Workflow engine (`executeTransition` with locking, rules, history), closed-matter read-only enforcement | Matter register with 13 headers, column chooser, filters, sorting, pagination, URL-based filter state |
| 7 | Workflow admin: statuses + transition editor with configuration validation | Transition dialogs (remarks, closure document picker), workflow history tab, available-action buttons |
| 8 | Replace all stubs in feature code paths; integration tests: scoped queries, transitions, audit rows, storage (EICAR) | Dashboard aggregation queries (via `scopeWhere`), ageing + FY calculation, KPI tiles |
| 9 | Security hardening: CSP/headers, origin checks, login rate limit, dependency audit, OWASP checklist | Dashboard charts (distribution, workload, trends) + drill-down to register |
| 10 | Performance seed (~10k matters / 50k letters), indexes, query tuning | Excel export (ExcelJS, crore + raw INR, export audit) |
| 11 | Backups (`pg_dump` service + restore script), structured logging, caddy proxy, production compose | Playwright E2E per persona mapped to AC-01…AC-15 |
| 12 | Fresh-VM deployment test, runbook (rclone, backup/restore, unlock user) | Bug fixing from E2E, user guides per role |

### 12.3 Hand-off points

| When | From → To | What |
|---|---|---|
| Day 1 of week 1 | A → B | Repo scaffold with Tailwind + `shadcn init`; from here B owns all shadcn component additions |
| End of week 1 | A → B | Schema, migrations, seed basics, docker-compose dev env |
| End of week 2 | A → B | Real `getCurrentUser` / login; B removes auth stub |
| End of week 3 | A → B | Real `can` / `scopeWhere`; B wires them into master, matter and register queries |
| End of week 4 | A → B | Real `logAudit`; B calls it from matter/correspondence/amount actions |
| End of week 5 | A → B | Real `saveUpload` / `streamDocument`; B's upload UI switches over |
| End of week 6 | A → B | Real `executeTransition`; B's transition dialogs switch over |

### 12.4 Working rules

- Branch per task (`a/<task>`, `b/<task>`), small PRs into `main`, every PR reviewed by the other developer.
- Dev A owns the initial scaffold and root config (`package.json` scripts, `tsconfig`, Tailwind/shadcn config), `prisma/`, `lib/auth`, `lib/authz`, `lib/audit`, `lib/workflow`, `lib/storage`, `docker/`, CI. Dev B owns `app/(app)/matters`, `app/(app)/dashboard`, master screens, `components/` (including adding shadcn components to `components/ui`), `lib/money`, `lib/validation`, `lib/export`.
- Schema changes: Dev B requests via PR comment/issue; Dev A writes the migration (single migration history).
- Every feature query must go through `scopeWhere`; every mutation must call `logAudit` in the same transaction — checked in PR review.
- Short daily sync (15 min) on contracts and blockers; contract changes are announced before merging.
