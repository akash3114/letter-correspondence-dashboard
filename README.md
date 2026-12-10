# Claims Dashboard

The app includes the shared Super Admin workspace shell, a portfolio dashboard,
and a working claims register at `/register` with document chains. `/dashboard`
is the sidebar Claims destination and `/register` the Register destination;
`/claims` and `/correspondence` are legacy URLs that redirect to the register.
Dashboard filters change the dashboard only, and the workspace adapts to each
user's assigned access. `SUPER_ADMIN` and `HO_USER` open the dashboard;
`PROJECT_MANAGER` lands on `/register` and is redirected there from
`/dashboard`. The sidebar's expanded/collapsed state is persisted in a cookie so
the first render matches the saved choice.

## Getting started

Use Node.js 24 LTS (24.11 or newer), npm, and a running Docker-compatible
Linux container engine. The application uses Prisma 7 with the PostgreSQL driver
adapter.

Copy `.env.example` to `.env`. The default LOCAL bootstrap requires
`SEED_ADMIN_PASSWORD` (at least 12 characters); an Entra-only bootstrap is
described in [Seed data](#seed-data). Then install dependencies, start
PostgreSQL, migrate, seed, and run the dev server:

```powershell
Copy-Item .env.example .env
npm install
docker compose up -d --wait db
npm run db:deploy
npm run db:seed
npm run dev:fixtures
npm run dev
```

`dev:fixtures` loads local reference data and a test project; it is safe to re-run.
Sign in with the seeded administrator account. Claim and letter creation stream through
`/api/uploads/claims` and `/api/uploads/claims/[id]/letters`; they require a reachable
document store and, outside development/test, a configured clamd (`CLAMAV_HOST`). Only
documents marked clean can be downloaded. If port 5432 is already in use, set
`POSTGRES_PORT` and the port in `DATABASE_URL` in `.env`.

In PowerShell environments that block `npm.ps1`, use `npm.cmd` instead of `npm`.
On other shells, use `cp .env.example .env` for the copy step.

Open [http://localhost:3000](http://localhost:3000) to view the app.

### Full stack in containers

`docker compose up -d --build --wait` builds the production image and starts
three services: `db` (PostgreSQL 16), `clamav` (clamd, internal network only),
and `app` (Next.js standalone server on `127.0.0.1:${APP_PORT:-3000}`). Stop any
host `npm run dev` first or change `APP_PORT`. On start, the app container runs
`prisma7 migrate deploy`, then `prisma7 db seed` when `RUN_SEED=true`, then the
server. ClamAV downloads signatures on first start, which can take several
minutes; its data is cached in the `clamav_data` volume. Uploaded documents and
staging files live in the durable `documents_data`/`staging_data` volumes by
default; set `DOCUMENTS_HOST_PATH`/`STAGING_HOST_PATH` to use host bind mounts
such as the rclone document mount.

For public ACME or custom-PEM TLS, enable the optional Caddy profile:

```bash
docker compose --profile tls up -d --build --wait
```

Caddy reaches the app over the dedicated `edge` Compose network at `app:3000`
and publishes only 80/443; the app remains loopback-only and Caddy cannot reach
PostgreSQL or ClamAV directly. Set `APP_DOMAIN` first (required for the `tls`
profile; use `localhost` only for a smoke test) and, for the custom certificate
variant, `CADDYFILE`/`CADDY_CERT_DIR`. See
[caddy-deployment.md](docs/caddy-deployment.md) for DNS, ports, certificate
permissions, Server Actions key, persistent volumes, migrations, and
verification commands.

The app container builds its own `DATABASE_URL` from the `POSTGRES_*` values
(host `db`), so URL-encode-sensitive characters should be avoided in those
values or the compose override adjusted.

```bash
docker compose ps
docker compose logs -f app
```

### Health endpoint

`GET /api/health` is uncached and returns JSON with per-check status and
latency, plus `APP_VERSION`. It never includes error details.

| Result                          | HTTP | `status`                         |
| ------------------------------- | ---- | -------------------------------- |
| Database and ClamAV reachable   | 200  | `ok`                             |
| ClamAV unreachable / slow       | 200  | `degraded`                       |
| `CLAMAV_HOST` unset             | 200  | `ok` (ClamAV check is `skipped`) |
| Database unreachable or over 3s | 503  | `error`                          |

The container `HEALTHCHECK` uses this endpoint. `checks.clamav` is `skipped` when
`CLAMAV_HOST` is unset, but this does not make uploads available outside
development/test: scanning then fails closed.

The Proxy matcher excludes `api/uploads` so `/api/uploads/claims` and
`/api/uploads/claims/[id]/letters` read the original streaming body without the
Proxy body copy. Every other path keeps session refresh and hardening behavior.

### Seed data

`npm run db:seed` (also `prisma7 db seed`) is idempotent and transactional. It
creates the `SUPER_ADMIN`, `HO_USER`, and `PROJECT_MANAGER` roles with default
permissions only when missing, and creates the `SEED_ADMIN_USERNAME` user
(default `admin`) as an active Super Admin with a `user.seeded` audit event.
Existing roles and users are never modified, so later permission edits are
preserved. The bootstrap supports two explicit modes.

**LOCAL (default).** `SEED_ADMIN_AUTH_SOURCE` is unset or `LOCAL`. The admin is
created with an Argon2id password hash, `mustChangePassword = true`, and one
credential account. `SEED_ADMIN_PASSWORD` is required only when the admin user
does not yet exist.

**ENTRA.** Set `SEED_ADMIN_AUTH_SOURCE=ENTRA`, `ENTRA_TENANT_ID`, and
`SEED_ADMIN_OID`. `SEED_ADMIN_OID` is the person's Microsoft Entra object ID
(`oid`), never an email or UPN. Both values must be concrete GUIDs; they are
normalized to lowercase. `SEED_ADMIN_PASSWORD` is not used. For example:

```bash
SEED_ADMIN_AUTH_SOURCE=ENTRA \
ENTRA_TENANT_ID="<tenant-guid>" \
SEED_ADMIN_OID="<entra-object-id>" \
SEED_ADMIN_USERNAME="entra-admin" \
npm run db:seed
```

Replace `<entra-object-id>` with the exact object ID copied from Entra. The
result is one active `SUPER_ADMIN` with `authSource = ENTRA`,
`mustChangePassword = false`, an undisclosed random Argon2id password hash,
`authEmail = null`, no credential account, and exactly one Microsoft account
bound to that oid and tenant. The environment must also have working Entra SSO
configuration (`ENTRA_CLIENT_ID` plus the certificate/private-key pair, or the
development secret); seeding the user does not configure sign-in itself. An
existing username is left unchanged rather than converted: use `/admin/users`
for an explicit conversion. If the oid is already linked to another user, the
seed fails and writes nothing.

With `RUN_SEED=true` in the container, set the same variables in `.env` or the
deployment environment; they are passed to the app container at runtime.

> **Recovery risk:** an Entra-only environment has no local Super Admin and no
> local break-glass login. If Entra sign-in is unavailable, recovery depends on
> the tenant identity path and an approved out-of-band database procedure.
> Operators choosing Entra bootstrap intentionally accept that risk; record it
> in the environment's access/recovery record. The admin UI still prevents a
> later conversion or deactivation from removing the last local Super Admin.

The seed creates the 28 projects and their three entities from
`prisma/seed/master-data.md`, plus authentication settings. Entity codes
`NHIT-EASTERN`, `NHIT-SOUTHERN`, and `NHIT-WESTERN` are internal seed
identifiers. Project names, codes, states, and plaza names are imported;
staff and head-office details have no matching fields in the current schema.
The scope document's initial claim types, document types, statuses, ageing
buckets, and illustrative transitions are also seeded. Claim codes other than
`COS` are internal identifiers. Existing master and setting values are not
overwritten.

Phase 3 adds an **additive, unapplied** Prisma 7 migration at
`prisma/migrations/20261130090000_phase3_workflow_configuration`. It must be
reviewed and applied by the migration owner before the new editors or dynamic
approval engine are used against a database. It never rewrites existing rows;
existing configurations must be reviewed and published through the UI.

A second additive migration,
`prisma/migrations/20261203090000_dynamic_workflow_routing`, adds the optional
stage-graph runtime tables and a nullable matter version pin. Existing
transition-only snapshots keep running through the legacy engine; a published
`routing` snapshot takes precedence and is edited through the guided editor at
`/admin/workflow`. The raw RoutingDesigner, WorkflowBuilder and rule editors are
preserved under `/admin/workflow/advanced`.

Phase 4 adds the additive Prisma 7 migration
`prisma/migrations/20261206090000_phase4_documents_financials`. It adds
`Document.storageProvider` (default `LOCAL`) and `Document.storageKey`, a
trigger that makes `Matter.initialClaimedAmount` immutable after creation, a
`NOT VALID` priority check for `Low`/`Medium`/`High`/`Critical`, and a one-time
allowlist backfill only when the stored value is still the exact pre-Phase-4
default. It must be applied by the migration owner after a verified backup and
after the priority preflight in `docs/operator-runbook.md`; existing free-text
priority rows make updated rows fail the new check. It adds no amount
cross-field constraint. The reviewed rollback is
`docs/migrations/phase4-rollback.sql`; see `docs/phase-4-report.md` for evidence.

The transition matrix is illustrative and requires business validation before
workflow use. Its activate/continue actions use the `edit` permission, and
start-review/return use `verify`; closure uses `close`. Completion submission
requires remarks plus a clean supporting document on the same matter; final
closure requires remarks plus a designated closure document. A PM's
"reopen request" leaves the matter CLOSED (with `closedAt` and ageing retained)
until an authorized HO `reopen` transition clears them. Workflow enforcement is
implemented in `lib/workflow.ts` and wired through the matter workflow panel.

The seed also records the runtime upload policy: a 50 MiB per-file ceiling
(52,428,800 bytes), the broad allowlist (`pdf`, `doc`, `docx`, `xls`, `xlsx`,
`jpg`, `jpeg`, `png`, `msg`, `eml`) and the future-date policy (`warn` by
default). `/admin/settings` is the runtime source of truth, so a change applies
on the next upload. Exactly 50 MiB per file is accepted and more is rejected.
Each letter allows at most 10 files and 500 MiB (524,288,000 bytes) in total by
default: exactly 500 MiB is accepted and an 11th file fails. A future
`letterDate` or `receivedSentDate` is warned (saved, with `futureDateWarnings`
in the `correspondence.create` audit metadata) or blocked according to that
setting; `dueDate` is excluded from this policy. Outside development/test a
missing `CLAMAV_HOST` fails closed rather than using the local EICAR fallback.
The standard party list is seeded and remains editable in the masters UI.
`npm run seed:access` additionally seeds the explicit 18-account
Project Manager mapping and the HO account; it reads the temporary password
from `SEED_TEMP_PASSWORD` or hidden stdin and never logs it. The guarded reset
commands are documented in `docs/operator-runbook.md` section 8.

The sign-in flow is available at `/login`. Microsoft Entra SSO is the primary
path: a person must be pre-provisioned in this app and linked by the exact Entra
`(tenantId, oid)`; there is no signup, JIT provisioning or email linking. Entra
sessions have a 48-hour absolute cap on top of the 30-minute idle timeout.
Local username/password accounts are approved break-glass exceptions only and
keep Argon2id passwords, database-backed sessions and the existing 5-attempt /
15-minute lockout. Local and Entra accounts are managed from `/admin/users`;
all access changes are audited. See `docs/entra-sso.md` for the Entra setup,
certificate rotation, guest onboarding and local-exception register.
The People view is the default and holds account creation, **Manage access**
(system role, optional custom role, optional department, and active state),
password reset, personal scope grants, and the access preview. The Roles &
departments view at `/admin/users?tab=roles` holds system-role permissions,
custom roles, and departments, and the legacy `/admin/roles` URL permanently
redirects there. The access preview evaluates an action for a selected project
and claim type using the same rules as authorization.

Authentication reads the following numeric `Setting` values on each request:
`sessionIdleTimeoutSeconds` (default 1800, range 60–604800),
`loginFailureThreshold` (default 5, range 1–100), and
`loginLockoutSeconds` (default 900, range 60–604800). Invalid values fail
explicitly. A timeout change applies to existing, unexpired sessions on their
next authenticated request; already expired sessions cannot be revived.
The browser cookie can persist for up to seven days, but the server enforces
the configured idle timeout. System settings are edited at `/admin/settings`;
the guided approval workflow is at `/admin/workflow`, with raw statuses,
transitions, ageing buckets and dynamic approval rules under
`/admin/workflow/advanced`; custom roles and departments are in the Roles &
departments view at `/admin/users?tab=roles`, where the old `/admin/roles` URL
redirects.
See `docs/phase-3-report.md` for what was verified and what remains gated.

Allow grants establish a user's entity/project/claim-type scope. Role
permissions apply within any assigned scope; the grant's listed actions can
also add permissions. To grant global access, explicitly create an allow grant
covering all scopes. Matching deny grants override both sources. Super Admin
access is global unless explicitly denied.

## Local database

Compose binds PostgreSQL 16 to `127.0.0.1:5432`, with a health check and a
project-scoped named volume. Credentials in `.env.example` are for local
development only. Real `.env` files are ignored.

If port 5432 is occupied, change `POSTGRES_PORT` **and** the port in
`DATABASE_URL` in `.env`. Keep its username, password, and database synchronized
with the `POSTGRES_*` values; URL-encode special characters in credentials.
Prisma and Next.js run on the host and connect to this published port.
PostgreSQL initialization settings apply only when the volume is first created;
changing `.env` does not change credentials in an existing database.

```bash
docker compose ps
docker compose logs db
docker compose stop db
docker compose start db
```

`docker compose down` removes the service but retains its data volume. Do not
add `--volumes` unless you intend to permanently delete the local database.

### Prisma commands

Node.js 24 (`>=24.11 <25`) is the only supported toolchain; `.nvmrc` pins the
LTS major. `npm install` / `npm ci` generates the ignored client in
`generated/prisma`. Generation and schema validation do not require a live
database or `DATABASE_URL`; migration commands and application database access
require it. Prisma CLI reads `.env` via `prisma7.config.ts`. Use `.env` rather
than Next.js-only `.env.local` for shared CLI/runtime configuration.

The default Prisma tooling is Prisma 7.10.1 (`prisma`, `@prisma/prisma7`,
`@prisma/client`, `@prisma/adapter-pg`). The Prisma 8 RC contract tooling is
parked: `prisma.config.ts`, `@prisma/orm-postgres`, `temporal-polyfill`, the
`db:contract` script and `generated/prisma8` are not part of the default path.

```bash
npm run db:validate
npm run db:generate
npm run db:deploy
npm run db:status
```

`db:deploy` applies committed migrations to an existing or fresh database;
`db:seed` then adds baseline roles and the admin user (see above). Prisma
generation alone does not create tables.

After an agreed schema change, Developer A creates and reviews the migration:

```bash
npm run db:migrate -- --name describe_change
npm run db:generate
```

Commit `prisma/schema.prisma`, the generated migration SQL, and
`prisma/migrations/migration_lock.toml` together. Do not use `prisma db push`
instead of migrations on shared databases.

### Shared data contract for Developer B

`prisma/schema.prisma` implements every model in `PLAN.md` section 3. Import
the shared client only from server-side code running on Node.js:

```ts
import { db } from "@/lib/db";
import type { Matter, Prisma } from "@/generated/prisma/client";
```

The client is reused across development hot reloads and fails explicitly if
`DATABASE_URL` is missing. Never import `lib/db` into Client Components or use it
in the Edge runtime. Browser-safe generated enums and types are available from
`@/generated/prisma/browser`; database queries remain on the server.

- IDs are UUID strings. `Setting.value` and audit payloads use JSONB.
- Amounts are integer rupees (`bigint` in TypeScript / `BIGINT` in PostgreSQL).
  Preserve them as `bigint` during arithmetic; serialize to decimal strings for
  JSON, including amounts inside audit JSON. Do not coerce money to `number`.
  Initial/current claimed amounts must be supplied; approved/rejected/settled
  amounts default to zero. `statedAmount` is nullable.
- Instants use `timestamptz(3)` and JavaScript `Date`; display them in IST.
  `dueDate`, `ageingStartDate`, `letterDate`, and `receivedSentDate` are date-only:
  pass UTC-midnight dates and format as calendar dates without shifting zones.
  Project `lengthKm` is `Decimal(12,3)`, not a floating-point number.
- `priority` is nullable, but a supplied value must be `Low`, `Medium`, `High` or
  `Critical`. The Phase 4 check is `NOT VALID` so pre-existing rows stay
  readable, while new inserts and updated rows are enforced.
  Owner, HO handler, due date, closure timestamp, and the latest-correspondence
  pointer may be null. `createdBy` / `updatedBy` / `uploadedBy` are user UUID
  scalar fields; their relations are `creator` / `updater` / `uploader`.
- `StatusTransition.allowedRoles` is a many-to-many relation, not an array of
  unchecked IDs. Read it with `include: { allowedRoles: true }`; write using
  `allowedRoles: { connect: [{ id: roleId }] }` (or `set` when replacing).
  A status has at most one transition per `actionKey`.
- `UserScopeGrant` has an ID, typed `actions`, and nullable entity/project/type
  dimensions (null means all). `AuditEvent.userId` can be null for anonymous
  failures; audit `action` is free text to cover more than permission actions.
- Matter/project entity consistency, same-matter correspondence references,
  and ownership of `latestCorrespondenceId` are database-enforced. A
  `CorrespondenceReference` additionally requires `matterId` so its two
  composite foreign keys can enforce ownership. Create a matter first, add its
  correspondence, then set its latest pointer, in one transaction.
- Document correction links use `supersedesDocumentId`; each upload has a
  unique storage path. Business/history foreign keys restrict deletion rather
  than cascading away records. Deactivate referenced masters instead.
- Outstanding amount is `approvedAmount - settledAmount`; the dashboard
  **Balance claim** is `currentClaimedAmount - settledAmount`. Neither formula
  clamps, so a negative difference remains visible.
  Workflow events store `fromStatusName` and `toStatusName` snapshots.

Database sessions, login/logout, password lockout and change, role permissions,
scope grants, the authorization helper, scope-filtered matter queries, matter
numbering, optimistic-lock workflow execution, amount revisions and
storage/scan services are implemented in code. Authorization is applied in the
matter, export, download and audit paths. Workflow events store status-name
snapshots; later configuration edits do not rewrite historical events.
History tables are defined; `scripts/append-only.sql` grants `SELECT`/`INSERT`
and denies `UPDATE`/`DELETE`/`TRUNCATE` to the `letters_app` role, but it is a
DBA-only step that is not applied by migrations or the container entrypoint.
Append-only enforcement therefore still requires a DBA to apply it in each
environment; check it with `npm run verify:append-only` against a disposable
database. PostgreSQL's local development user is an owner, not a production
application role. Audit viewer payloads are redacted/truncated at the viewer
boundary while stored values are unchanged; retention is approved as indefinite
with no purge/deletion behavior implemented. The initial workflow and party data still require
business validation. The storage mount or Graph store health check is part of
`/api/health`; LOCAL uses the `.healthcheck` sentinel in `DOCUMENTS_ROOT`, and
SHAREPOINT uses the Graph store health probe. Uploads are blocked while the
document store is unavailable.

### Document storage

LOCAL mode writes under `DOCUMENTS_ROOT` using
`<entityCode>/<projectCode>/<matterNumber>/<correspondenceId>/<documentId>_<fileName>`.
When any of the five documented `GRAPH_*` variables is set, SHAREPOINT mode is
selected instead: a
partially configured Graph environment fails closed rather than silently using
LOCAL. The Graph hierarchy is
`<Entity.code>/<Project.code>/Claims/<Matter.id>/documents/<file>`, where `<file>` is
`<documentId>_<sanitized original name>`.

Use an app-only Microsoft Graph identity with `Sites.Selected` (or an equivalent
least-privilege grant) and read/write access to the target site/drive only. The
five `GRAPH_*` values come from the deployment secret manager and are never
committed. Application code reads only the environment, never
`sharepoint_creds.md`; that file is read only by the local development smoke
script and the isolated live test. Infected files go to local `QUARANTINE_ROOT` (outside `DOCUMENTS_ROOT`
and the Graph library) and are never downloadable. `npm run graph:spike` is a
read-only connectivity check, `npm run graph:smoke` is the required development
write check, and `documents:migrate`/`documents:revert` are dry-run by default.
The full procedure, including secrets, migration, rollback and standalone
artifact cleanup, is in `docs/operator-runbook.md` and `docs/phase-4-report.md`.

## Checks

```bash
npm run lint
npm run test
npm run typecheck
npm run format:check
npm run db:validate
npm run build
```

Run `npm run format` to format the project. `npm test` runs Vitest unit tests
(no database needed); `npm run test:watch` runs them in watch mode.

Database tests (`tests/**/*.db.test.ts`) use Vitest's `db` project against a
disposable PostgreSQL 16 container defined by the Compose `test` profile. The
container stores data only in `tmpfs`, exposes port `55432` on `127.0.0.1`, and
is removed by `npm run test:db:down`, so its data is discarded. Never load a
production dump or point `TEST_DATABASE_URL` at a shared database.

```powershell
$env:TEST_DATABASE_URL = "postgresql://letters_test:letters_test_local@127.0.0.1:55432/letters_test?schema=public"
npm run test:db:up
npm run db:test:deploy
npm run test:db
npm run test:db:down
Remove-Item Env:TEST_DATABASE_URL
```

`npm run db:test:deploy` applies the existing migrations through
`prisma7 migrate deploy` after refusing any URL that is not loopback, does not
name a test database, or uses the restricted `letters_app` role. Override the
host port with `TEST_POSTGRES_PORT` if `55432` is unavailable. Tests reject a
missing or unsafe `TEST_DATABASE_URL`, roll back their fixtures, and cover exact
money/date round trips, relational metadata, history links, uniqueness,
restrictive deletion, cross-matter/project integrity, and seed idempotency.

## Continuous integration

`.github/workflows/ci.yml` runs on pushes to `main`/`dev`/`integration` and on pull requests,
using Node 24. The
`checks` job validates the schema, lints, typechecks, checks formatting, runs
unit tests, migrates a PostgreSQL 16 service, fails on migration drift, runs
database tests, and builds. The `docker` job builds the production image.
