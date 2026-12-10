# Operator runbook

Target: a Linux VM running the production image with Docker Compose. VM commands
below use a shell on that VM; repository commands are marked in the next note.
Local Windows development steps are in `README.md`.

**Where to run commands.** The `npm run ...`, `npx prisma7 ...` and script
commands in this runbook need a repository checkout with Node and
`node_modules`; they are not present in the runtime image. Run them from an
operator workstation or CI runner with network access to the database/Graph, or
from a dedicated operator container that includes the repository. The runtime
image only starts the application.

## 1. Deploy on a Linux VM

1. Install Docker Engine and the Compose plugin; create a dedicated service user
   and a directory for the deployment that holds `.env` (mode `600`).
2. Copy `.env.example` to `.env` and set real values for `POSTGRES_USER`,
   `POSTGRES_PASSWORD`, `POSTGRES_DB`, `SEED_ADMIN_*` (including
   `SEED_ADMIN_AUTH_SOURCE`), `APP_TIMEZONE`, and the document storage
   configuration (LOCAL paths or the five `GRAPH_*` values).
   Never commit `.env`; the example contains no real secrets.
3. Set `APP_VERSION` to the deployed commit/tag so `/api/health` reports it.
4. Put a TLS-terminating reverse proxy (Caddy or Nginx) in front of the app. The
   app container publishes only to `127.0.0.1:${APP_PORT:-3000}` by default.
   Keep `db`, `clamav` and any host-level rclone mount/sidecar off the public
   network. This repository
   includes an opt-in Caddy profile for public ACME TLS or explicit PEM
   certificates: see [caddy-deployment.md](caddy-deployment.md). The app port
   stays loopback-only because Caddy reaches the app as `app:3000` over the
   Compose network.
5. Build and start:

   ```bash
   # Add --profile tls when using the bundled Caddy proxy.
   docker compose up -d --build --wait
   docker compose ps
   docker compose logs -f app
   ```

   On start the app runs `prisma7 migrate deploy` (Prisma migrations are owned
   by the migration role), then seeds only when `RUN_SEED=true`, then starts
   the server. Leave `RUN_SEED=false` for upgrades. Set
   `MIGRATION_DATABASE_URL` to the migration-owner connection when the runtime
   `DATABASE_URL` is the restricted `letters_app` role. After an out-of-band
   owner migration, start with `SKIP_DB_MIGRATIONS=true`; both settings are
   explicit, and the default remains "migrate before start". The entrypoint
   does **not** apply the DBA-only append-only script described below.

6. Verify `curl -fsS "https://<host>/api/health"` returns HTTP 200 and that
   security headers are present (`curl -I "https://<host>/login"`).

Check the services present in your build with `docker compose config --services`.
The committed compose file defines `db`, `clamav`, `app`, and an opt-in `caddy`
service under the `tls` profile. `db` is loopback-only for local development,
`clamav` publishes no ports, and `app` is published only on
`127.0.0.1:${APP_PORT:-3000}`. Caddy reaches `app:3000` over the internal `edge`
network and publishes 80/443; see `caddy-deployment.md`. The rclone mount is
bind-mounted via `DOCUMENTS_HOST_PATH`, and staging uses `STAGING_HOST_PATH`.
The compose file forwards Graph variables, document/quarantine paths,
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, `APP_ORIGIN`, database, ClamAV, seed and
timezone settings. It mounts named volumes at `/app/storage/documents`,
`/app/storage/staging` and `/app/storage/quarantine` by default. ClamAV downloads signatures
on first start and can take several minutes. For a production override, use a
reviewed host or remote mount and set `DOCUMENTS_HOST_PATH`/`STAGING_HOST_PATH`
as needed. Do not put secret values in the committed compose file; inject them
from the deployment secret manager.

### DBA-only append-only setup (staging/production)

This is a separate manual step, **not** part of migrations, seeding, or the
container entrypoint. Perform it in each environment after migrations have
created `AmountRevision`, `WorkflowEvent`, `WorkflowStageDecision`,
`WorkflowRoutingEvent` and `AuditEvent`:

1. As a superuser/table owner, apply `scripts/append-only.sql`. It creates the
   `letters_app` role if missing, clears stale direct grants, revokes
   `UPDATE`/`DELETE`/`TRUNCATE` from `PUBLIC` and the role, and grants
   `SELECT`/`INSERT` on the five history tables. Keep those tables owned by
   the migration/DBA role and do not make `letters_app` a member of a broader
   role; ownership or inherited privileges would bypass the grants.
2. Supply the `letters_app` password through the deployment secret manager and
   inject `DATABASE_URL` at runtime. Never commit it to `.env` or compose.
3. Verify on a disposable, already-migrated copy with
   `APPEND_ONLY_VERIFY_DATABASE_URL='<isolated-database-url>' npm run verify:append-only`.
   The script refuses to run if the URL is unset or matches `DATABASE_URL` or
   `TEST_DATABASE_URL`, and rolls back every write it attempts.
4. In the audit viewer, values under password/secret/token/hash/authorization/
   cookie/API-key-like keys are masked and oversized payloads are truncated;
   the stored rows are unchanged. Do not treat this as permission to log
   secrets. Retention is approved as indefinite/no purge (decision 6.5); do not
   add deletion jobs or manual purge procedures unless this policy is changed.

## 2. Document storage: SharePoint/Graph or local mount

The application supports two providers. Choose one per environment; do not mix
them for the same deployment.

### SharePoint document library through Microsoft Graph (recommended)

Use an organisation-controlled app registration and a SharePoint document
library, not a personal account or password. The app uses client-credentials
(app-only) authentication and needs read/write access to the target site/drive.
Grant that access with `Sites.Selected` (or an equivalent least-privilege
site-scoped grant) and select only the target site. Do not use a tenant-wide
secret or broad tenant permission.

Set these five variables through the deployment secret manager and inject them
at runtime:

```bash
export GRAPH_TENANT_ID='<tenant-id>'
export GRAPH_CLIENT_ID='<client-id>'
export GRAPH_CLIENT_SECRET='<client-secret>'
export GRAPH_SITE_ID='<site-id>'
export GRAPH_DRIVE_ID='<drive-id>'
```

When any of the five documented `GRAPH_*` variables is set, the application selects the SHAREPOINT
store. A partially configured Graph environment fails closed; it never falls
back silently to LOCAL. Never commit these values to `.env`, `.env.example`,
compose, tickets, logs or this document. Application code reads the values only
from the environment. Only the local development smoke script and the isolated
live test read the ignored `sharepoint_creds.md` file; they map the development
keys `MICROSOFT_TENANT_ID`, `GRAPH_APPLICATION_CLIENT_ID`,
`GRAPH_CLIENT_SECRET_VALUE`, `SHAREPOINT_SITE_ID` and
`DEV_SHAREPOINT_DRIVE_ID` to the five `GRAPH_*` variables and never print the
values, IDs, URLs or tokens. The application never reads that file.

The exact Graph hierarchy is
`<Entity.code>/<Project.code>/Claims/<Matter.id>/documents/<file>`, where `<file>` is
`<documentId>_<sanitized original name>`. Folder names and the drive are
resolved from server-owned values; no client-supplied path or Graph URL is
accepted or exposed. Graph uploads use a simple request at or below 4 MiB and a
10 MiB chunked upload session above it.

Before any migration or production enablement, run the read-only spike and then
the required development write smoke:

```bash
npm run graph:spike
npm run graph:smoke
```

`graph:spike` reads the environment and checks token, site, drive and one root
child without writing. `graph:smoke` performs the real write check: it uploads
one generated PDF under a disposable synthetic `GRAPH-SMOKE-*` entity and
project, verifies the local/read-back/download SHA-256 values, deletes only the
generated item and those synthetic entity/project folders, and prints sanitized
statuses and hashes. Run the smoke only against the
approved development document library, never production. A failed spike, smoke,
site permission or drive check blocks the rollout; do not broaden permissions to
work around a 401/403.

### Migrating LOCAL documents to Graph

Run these steps only after the database migration and a verified backup, and
against the exact document root used by the app (`DOCUMENTS_ROOT`). The migration selects only
`CLEAN` LOCAL documents, skips already-migrated or quarantined paths, verifies
the local SHA-256, uploads to the exact hierarchy above, verifies the remote
SHA-256, then updates `Document.storageProvider` and `Document.storageKey`. It
never deletes local originals. The manifest contains internal IDs and storage
paths but no Graph URLs, credentials, tokens or local filesystem paths; protect
it like an operational record.

```bash
npm run documents:migrate -- --dry-run --manifest ./backups/documents.json
npm run documents:migrate -- --execute --manifest ./backups/documents.json
npm run documents:revert -- --dry-run --manifest ./backups/documents.json
npm run documents:revert -- --execute --manifest ./backups/documents.json
```

`documents:migrate` is a dry run unless `--execute` is present; add `--limit N`
to bound a run. Review every dry-run count and failure before executing. The
manifest is resumable after an interrupted run and is required for rollback.
`documents:revert` is also a dry run unless `--execute` is present; it switches a
document back to LOCAL only when its current provider key, document hash and the
local original's SHA-256 all match the manifest. It never deletes the Graph
item, and local originals remain authoritative. Do not run either command against
production until the dry run, Graph spike, development smoke, backup and
rollback checks below all pass.

### Local or rclone-mounted document store (fallback)

Use this only when the organisation has approved the LOCAL provider. Store an
rclone configuration as a secret (mode `600`), never in the repo.

1. On the host (or in a host-level `rclone` sidecar), configure the remote:
   `rclone config` → new remote `remote` (Microsoft OneDrive / SharePoint doc
   library), then verify with `rclone lsd remote:`.
2. Mount with FUSE:

   ```bash
   rclone mount remote:LettersDashboard /mnt/documents \
     --vfs-cache-mode writes --dir-cache-time 30s --allow-other
   ```

   The sidecar needs `/dev/fuse`, `SYS_ADMIN`, and a shared (`rshared`) bind
   propagation mount into the app container. Keep staging (`STAGING_HOST_PATH`
   for Compose, or `STAGING_ROOT` for host-side dev) on local disk, not on this
   mount.

3. Create a sentinel file for health checks: `touch /mnt/documents/.healthcheck`.
   Set `DOCUMENTS_ROOT=/mnt/documents` in `.env`. LOCAL mode checks
   `.healthcheck` inside `DOCUMENTS_ROOT`; `DOCUMENTS_HEALTHCHECK_FILE` is an
   optional override reserved for future use.
   For the Compose app, set `DOCUMENTS_HOST_PATH=/mnt/documents` and
   `STAGING_HOST_PATH=/var/lib/letters/staging` in `.env`; the container
   receives `DOCUMENTS_ROOT=/app/storage/documents` and mounts the host path there.
   Host-side `npm run dev` can set `DOCUMENTS_ROOT`/`STAGING_ROOT` directly. The
   current implementation checks `.healthcheck` inside `DOCUMENTS_ROOT`;
   `DOCUMENTS_HEALTHCHECK_FILE` is an optional override reserved for future use.
4. Validate: `ls -l /mnt/documents/.healthcheck`, then check the `documents`
   entry in `/api/health`. If the mount drops, remount rather than deleting
   records (see §8).

LOCAL folder layout:
`<entityCode>/<projectCode>/<matterNumber>/<correspondenceId>/<documentId>_<fileName>`.
This is distinct from the Graph hierarchy above.

Infected files are always local: they move to `QUARANTINE_ROOT` (default
`./storage/quarantine`), which must be outside `DOCUMENTS_ROOT` and outside any
SharePoint/Graph library. Quarantine files are never downloadable and are not
migrated to Graph. The pre-Phase-4 `<DOCUMENTS_ROOT>/.quarantine` location is not
moved automatically.

## 3. Health endpoints

`GET /api/health` is uncached (`Cache-Control: no-store`) and returns JSON with
per-check status/latency and the `APP_VERSION`. Error details are never exposed.

| Check          | Key in report                                                   | Meaning / failure effect                                                                                                                                                                                                                                                                                                                                                                         |
| -------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PostgreSQL     | `checks.database`                                               | Required. Failure → HTTP 503, `status: "error"`.                                                                                                                                                                                                                                                                                                                                                 |
| ClamAV         | `checks.clamav`                                                 | Unreachable → HTTP 200 `status: "degraded"`; unset `CLAMAV_HOST` → `skipped`. A skipped check still means uploads fail closed outside development/test.                                                                                                                                                                                                                                          |
| Document store | `checks.documents` (`provider` reports `LOCAL` or `SHAREPOINT`) | LOCAL checks the `.healthcheck` sentinel in `DOCUMENTS_ROOT`; SHAREPOINT calls the Graph store's `healthy()`. A LOCAL failure blocks uploads and makes downloads return 503 "temporarily unavailable"; a SHAREPOINT failure degrades health, blocks uploads on the next write, and a download lookup that cannot reach Graph returns not found without provider details. Records left untouched. |

A container `HEALTHCHECK` and compose `depends_on` use this endpoint. Error
details are logged server-side, never returned in the JSON body.

## 4. Backup and restore

Document files are backed up by SharePoint/OneDrive retention in SHAREPOINT
mode, or by the LOCAL document-root backup in LOCAL mode. Back up the database
nightly with 30-day retention.

The 30-day backup-copy retention is an operational recovery control, not a
data-record retention period. Under decision 6.5, application records,
uploaded documents, and audit history are retained indefinitely and are never
purged automatically. The explicitly destructive local/staging reset in §8 is a
separate maintenance operation, not a production retention/purge procedure.

Backup (custom-format dump). Load the compose `.env` into the shell first and
create the local backup directory:

```bash
set -a; . ./.env; set +a
mkdir -p ./backups
docker compose exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --format=custom --file=/tmp/letters.dump
docker compose cp db:/tmp/letters.dump ./backups/letters-$(date +%F).dump
```

Restore — **stop the app first**, keep the pre-restore dump, and confirm the
target database matches the migration version. Replace
`./backups/letters-YYYY-MM-DD.dump` with the chosen file:

```bash
set -a; . ./.env; set +a
docker compose stop app
docker compose cp ./backups/letters-YYYY-MM-DD.dump db:/tmp/letters.dump
docker compose exec -T db pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --clean --if-exists /tmp/letters.dump
docker compose start app
curl -fsS http://127.0.0.1:${APP_PORT:-3000}/api/health
```

`--clean` drops existing objects; never run it against a live, in-use database.
Do not use `docker compose down --volumes` on a database you want to keep.

## 5. User unlock and password reset

Super Admin UI: `/admin/users`.

1. **Unlock:** open the user, clear the locked state (and failed-login count),
   save. The unlock and the actor are written to the audit log. Policy defaults
   are 5 failures / 15 minutes, adjustable in master settings.
2. **Reset password (local exceptions only):** Microsoft Entra users have no
   local password; their reset form is hidden and the server rejects a reset.
   For an approved local exception, use "Reset password" and hand the temporary
   password to the user through an approved channel. The account gets
   `mustChangePassword = true`; the user must set a new password at
   `/change-password` before accessing the workspace.
3. Deactivate rather than delete users; deactivation preserves history and
   audit attribution. Deactivation also revokes every session immediately,
   including Entra sessions. At least one active local Super Admin must remain.
4. If the existing admin is locked, unlock it through a working admin/DBA path.
   If no admin account exists, set a new `SEED_ADMIN_USERNAME` and run
   `npm run db:seed` on a database where that username does not exist. With the
   default LOCAL mode, change the temporary password immediately. With ENTRA
   mode, the bootstrap creates an Entra-only Super Admin and no local password;
   see the bootstrap procedure in section 5A. The seed never overwrites existing
   users or converts an existing username between LOCAL and ENTRA.

## 5A. Microsoft Entra SSO

The full security and setup guide is `docs/entra-sso.md`. Operational summary:

- **Primary sign-in:** `/login` offers Microsoft. A person must already exist in
  `/admin/users` and be linked by the exact Entra object ID (`oid`) from the
  configured tenant. There is no signup, JIT provisioning or email/UPN lookup.
- **Required configuration:** `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`,
  `BETTER_AUTH_URL`, production `APP_ORIGIN`, and a certificate/private-key pair
  (`ENTRA_CLIENT_CERTIFICATE_FILE` / `ENTRA_PRIVATE_KEY_FILE`). The callback URI
  is exactly `<APP_ORIGIN>/api/auth/callback/microsoft`. Production rejects a
  client secret. See `.env.example`.
- **Entra app registration:** separate dev/staging/prod registrations, single
  tenant, Web redirect URI, certificate credential, no Graph permissions, no
  implicit/public-client flows, enterprise assignment, and Conditional
  Access/MFA in production.
- **Provision/relink/convert:** in `/admin/users`, use "Add a Microsoft Entra
  user", "Update Entra oid", or the conversion forms. The local-exception and
  Entra create forms assign the starting system role, an optional active custom
  role, an optional active department, and one or more active project
  assignments in the same transaction. Relink and conversion revoke sessions and
  write `auth.sso.*` audit events.
- **Sessions:** Entra sessions have a 48-hour absolute cap from session creation
  plus the settings-driven idle timeout. They bind the validated Microsoft
  Account (`Session.authIdentity`); relink/conversion invalidates stale bindings
  on read. Local sessions keep the existing behaviour. Deactivation revokes
  sessions immediately.
- **Bootstrap modes (fresh environment only):** the default
  `SEED_ADMIN_AUTH_SOURCE=LOCAL` creates an active local Super Admin with a
  temporary password (`SEED_ADMIN_PASSWORD`). Set `SEED_ADMIN_AUTH_SOURCE=ENTRA`
  with `ENTRA_TENANT_ID` and `SEED_ADMIN_OID` to create an Entra-only Super
  Admin instead. `SEED_ADMIN_OID` is the exact object ID (`oid`), not an email
  or UPN; both GUIDs are validated and lowercased. ENTRA mode does not use
  `SEED_ADMIN_PASSWORD` and creates no credential account. For example:

  ```bash
  SEED_ADMIN_AUTH_SOURCE=ENTRA \
  ENTRA_TENANT_ID="<tenant-guid>" \
  SEED_ADMIN_OID="<entra-object-id>" \
  SEED_ADMIN_USERNAME="entra-admin" \
  npm run db:seed
  ```

  Replace `<entra-object-id>` with the exact ID from Entra. Seeding the identity
  does not configure SSO; `ENTRA_CLIENT_ID`, the redirect URI, and the
  certificate/private-key credential must already be valid. An existing
  username is left unchanged rather than converted, and an oid already linked
  to another user fails the seed with no writes. Use `/admin/users` for an
  explicit conversion.

- **ENTRA-only recovery risk:** there is no local Super Admin and no local
  break-glass login. If Entra is unavailable, recovery depends on the tenant
  identity path plus an approved out-of-band database procedure. Operators
  choosing this mode intentionally accept that risk; record it in the
  environment's access/recovery record. The admin UI's last-local-admin guard
  remains in place for later local-to-Entra conversions and deactivations.
- **Local exceptions:** local accounts are break-glass only. Record the approval
  justification in the external exception register (person, role, approver,
  reason, review date); there is no expiry field in v1. Review quarterly.
  Justification text must not contain email addresses, tokens, secrets or
  credentials; use an approval reference. Do not run `seed:access` or
  `seed:demo-claims` in production; they create demonstration local accounts
  for development fixtures. A one-time `db:seed` bootstrap is allowed on a fresh
  environment only; keep `RUN_SEED=false` afterwards.
- **Certificate rotation:** upload the new public certificate to the app
  registration first, deploy the new private key/certificate files, verify a
  sign-in, then remove the old certificate after the rollback window. Never log
  assertions, tokens or profile emails.
- **Rollback:** apply `docs/migrations/entra-sso-rollback.sql` only after
  deactivating/converting Entra users, taking a backup and obtaining deployment
  approval. It refuses while any Entra user or Microsoft account exists.
- **Not verified in the repository:** real-tenant certificate acceptance, dev/
  staging/prod app registrations, Conditional Access, enterprise assignment and
  UAT. Record those as NOT VERIFIED until environment owners provide evidence.

## 6. Master-data maintenance

Super Admin UI: `/admin/masters` (entities, projects, parties, claim types and
document types), `/admin/workflow` (guided approval workflow, draft/test/check
and publish review), `/admin/workflow/advanced` (raw status/transition map,
canvas layout, approval rules and conditions), `/admin/users?tab=roles` (custom
roles and departments; the old `/admin/roles` URL redirects there) and
`/admin/settings`.

- Use the canvas palette to add or select status, action, approver and logic
  tiles. Node coordinates are presentation-only and are saved in a DRAFT
  `WorkflowConfigVersion`; they do not define transition order. The directed
  status/action connections and saved records define execution.
- Use separate connected transitions for sequential approvals. Use an ALL / AND
  gate for unanimous eligible approval, ANY / OR for one-of-many approval, and
  ONE for a single explicit target. Keep legacy ONE transitions without dynamic
  targets when their allowed system roles already define the approver.
- Save the draft layout before publishing. Publishing validates the complete
  graph and converts the DRAFT version into an immutable PUBLISHED snapshot.
  Advanced editors remain available for ageing buckets, conditions, and fields
  intentionally omitted from the compact inspector.
- Deactivate obsolete values instead of deleting them: historical matters and
  letters must continue to render their original names. Inactive values are
  hidden from new selections but shown on history.
- After changing statuses or transitions, verify every non-closed status still
  has an outgoing transition and at least one initial status exists. The editor
  re-runs these checks and publication is blocked while an error remains.
  Deactivating a status still in use generates a warning; renaming one or
  changing its category is rejected while matters/events refer to it.
- Apply the additive Phase 3 Prisma 7 migration before using the workflow
  editors or dynamic approvals. Published config versions are immutable (a
  database trigger rejects UPDATE/DELETE); create a new version instead.
  WorkflowEvent status-name snapshots are never rewritten.
- Auth settings (`sessionIdleTimeoutSeconds`, `loginFailureThreshold`,
  `loginLockoutSeconds`) are read on each request; out-of-range values fail
  explicitly. A timeout change applies to existing sessions on their next
  request; expired sessions cannot be revived.
- The per-file upload ceiling (seeded 50 MiB (52,428,800 bytes)), the broad
  extension allowlist (`pdf`, `doc`, `docx`, `xls`, `xlsx`, `jpg`, `jpeg`,
  `png`, `msg`, `eml`) and the future-date policy are editable in
  `/admin/settings` and enforced by the streaming `/api/uploads/claims` and
  `/api/uploads/claims/[id]/letters` routes on the next upload. The Proxy
  `matcher` excludes `api/uploads`, so these routes read the original streaming
  body. The current create/add-letter UI uses those routes. Legacy compatibility
  Server Actions still exist, but the framework caps their body at 1 MB and they
  apply the same runtime policy; do not use them for large uploads. Exactly
  50 MiB per file is accepted; more than
  50 MiB is rejected. Each letter allows at most 10 files and 500 MiB
  (524,288,000 bytes) in total by default: exactly 500 MiB is accepted, an 11th
  file is rejected, and a create request may contain at most 10 letters.
  Multipart fields (64 KiB each, 1 MiB total), part headers (16 KiB) and parts
  (512) are separately bounded. The future-date policy applies only to
  `letterDate` and `receivedSentDate`; `dueDate` is excluded.
- A future `letterDate` or `receivedSentDate` under `warn` is saved and recorded
  as `futureDateWarnings` in the `correspondence.create` audit metadata. Under
  `block` the same value is rejected with a field error. Outside development
  and test, a missing `CLAMAV_HOST` fails closed; the local EICAR-only signature
  fallback is development and test only. The business date is computed in
  `APP_TIMEZONE` (default `Asia/Kolkata`).
- Graph document storage is selected when any of the five documented `GRAPH_*`
  variables is present; partial Graph configuration fails closed. Use a
  site-scoped `Sites.Selected` identity with read/write access to the target
  site/drive and supply all five secrets from the deployment secret manager.
  Application code never reads `sharepoint_creds.md`; only the local development
  smoke script and the isolated live test do. `npm run build` runs the
  `postbuild` step `scripts/clean-standalone-secrets.mjs`, which removes
  `.env`, `.env.local`, `.env.production`, `.env.development`, `.env.test`,
  `.env.staging`, multi-suffix names such as `.env.production.local` and
  `.env.test.local`, `sharepoint_creds.md`, `*_creds.md`, `*_credentials.md`,
  `*.secret` and `*.secrets` from `.next/standalone` only. The narrow matcher
  keeps `.env.example` and other non-secret templates. `.gitignore` and
  `.dockerignore` apply the same generic credential patterns with template
  exceptions. Verify the artifact before deployment.
- Seed reference data is a baseline; the seed never overwrites existing rows.
  Party data and the transition matrix require business validation before
  go-live, followed by an explicit publish.

## 7. Incident notes

**Infected file (`INFECTED` scan result)**

- The file is moved to `QUARANTINE_ROOT` and is never eligible for download;
  downloads require `scanStatus = CLEAN`. Do not copy it back to the document
  root or the mount.
- Identify the matter/document from the audit log, notify the uploader, and keep
  the file for forensics or delete it per policy. An EICAR test file is the safe
  way to exercise this path.
- If clamd is unreachable, uploads fail closed. Development and test may use
  the local EICAR-only signature fallback; staging and production must not rely
  on it. Restore scanning rather than bypassing it.

**Unavailable document store**

- `/api/health` shows the document check as failed or degraded. LOCAL uploads are
  refused and downloads return "temporarily unavailable". SHAREPOINT uploads
  fail closed and a download lookup that cannot reach Graph returns not found
  without provider details. Records are **not** marked deleted, so no data
  repair is needed after the store returns.
- For LOCAL, check the host-level `rclone mount` process/logs/health, and the
  sentinel file. For SHAREPOINT, check `graph:spike` and the Graph store health
  without broadening permissions. Remount or restore the store, then re-check
  `/api/health`; restart only the `app` container if needed.
- If files are missing after a LOCAL recovery, compare DB `storagePath` values
  with the mount tree; restore from SharePoint/OneDrive retention if needed.
  For SHAREPOINT, investigate the drive/site with `graph:spike` before changing
  any `storageKey`.

**Database unhealthy (HTTP 503)**

- Check `docker compose logs db` and disk space. Restore from the latest dump
  only after confirming the failure is data loss rather than connectivity.

## 8. Fresh application-data reset (local/staging)

This is a destructive maintenance operation, separate from normal deployment.
It preserves the Super Admin username `admin` and its existing password hash,
keeps the 28 standard projects and three entities, removes demo-only projects
and non-standard masters, and deletes all matters, letters, documents, workflow
runtime/configuration, approval/audit history, sessions, grants, custom access,
and every non-admin user. It then reseeds the standard masters and access model:
18 explicit Project Managers with exact project grants and one HO user with a
global grant. Every new user starts with `mustChangePassword = true`.

**Prerequisites**

1. Stop the application so it cannot write during the reset:
   `docker compose stop app`.
2. Take and verify a database backup. The reset refuses a missing, empty, or
   unreadable file, and refuses a backup stored inside the document or staging
   root.
3. Set `SEED_TEMP_PASSWORD` from the protected secret store for the execute
   step. Never pass it as a command-line argument, commit it, or paste it into
   logs or tickets. Do not use the literal value in documentation.
4. Use the table-owner/migration `DATABASE_URL`, never the append-only
   `letters_app` role.
5. A local, non-production target is the default. A remote target needs
   `--allow-remote`; a production-named target needs `--allow-production`;
   either also requires `--change-ticket '<ticket>'`. Running with other active
   database connections requires `--allow-active-connections`.

**Dry-run (default; writes nothing and deletes no files)**

```bash
npm run reset:data -- \
  --backup ./backups/letters-YYYY-MM-DD.dump \
  --manifest ./backups/reset-manifest.json
```

Review the printed target, backup SHA-256, confirmation token, current counts,
projects and entities to remove, the exact 18-account/29-grant access preview
(28 project grants plus 1 HO global grant), and the storage manifest. The dry-run exits without opening a write
transaction. The known demo artifacts `DEVP1`/`DEVSPV` are removed
automatically; if the dry-run lists any other unexpected project or entity,
review it and add `--allow-extra-projects` to the execute command. Without that
explicit flag the reset refuses the unexpected coverage.

**Execute (only after reviewing the dry-run)**

```bash
npm run reset:data -- \
  --backup ./backups/letters-YYYY-MM-DD.dump \
  --execute \
  --confirmation-token '<token-from-dry-run>' \
  --manifest ./backups/reset-manifest.json
```

The reset runs under an advisory lock in one transaction, disables the
published-workflow immutability trigger only for that transaction, performs the
ordered deletes and baseline reseed, re-enables the trigger, and asserts the
result before commit. Any failed assertion rolls the whole transaction back.
Files are never deleted before commit.

After the database commits, the command writes the manifest and deletes only
the listed document/staging files. Quarantine paths resolve against
`QUARANTINE_ROOT` (default `./storage/quarantine`), separate from
`DOCUMENTS_ROOT`. The command preserves `.healthcheck`, rejects absolute and
traversal paths, and reports unknown quarantine files without deleting them.
Pass `--quarantine-root` if the configured location differs. If cleanup reports
failures, keep the manifest and retry:

```bash
npm run reset:storage -- --manifest ./backups/reset-manifest.json --execute
```

The standalone storage command is also dry-run by default; add `--execute` to
delete.

**Verify**

- Users: 1 Super Admin (`admin`), 18 Project Managers, 1 HO user; 29 grants.
- Masters: 28 projects, 3 entities, the standard parties/claim types/document
  types/statuses/ageing buckets, and the standard transition matrix.
- The `admin` password hash and lockout state are unchanged; all 19 new users
  must change password. If `admin` is locked, unlock it separately through the
  UI or a DBA before relying on the post-reset sign-in check.
- Business, workflow runtime/config, sessions, custom access, and prior audit
  rows are empty. Exactly one `system.data_reset` audit row records the counts.
- Sign in as `admin`, then test one PM and the HO user through first-login
  password change and project-scope denial.

**Rollback**

If verification fails after commit, stop the app, restore the database backup
with `pg_restore --clean --if-exists` (section 4), restore the document/staging
tree from the matching storage backup, start the app, and re-check
`/api/health`. File cleanup is not transactionally reversible from the database;
the same backup must cover both database and storage.

## 9. Reporting, filters and explicit export truncation

The dashboard, register and export share one canonical filter contract. Dashboard
URL state uses the `df_` prefix and remains dashboard-only. A dashboard
drill-down translates that state to canonical register/export keys; it never
forwards `df_*` keys to the register.

Canonical keys include `q`, `number`, `entityIds`, `projectIds`,
`claimTypeIds`, `statusIds`, `raisedBy`, `raisedAgainst`, `letterFrom`,
`letterTo`, `financialYear`, `statusCategory`, `openOnly`, `approvedOnly`,
`settledOnly`, `owner`, `hoHandler`, `dateFrom`, `dateTo`, `dateField`, `sort`,
`dir`, `page`, `pageSize` and `columns`. The register also accepts legacy
singular `project`, `type`, `status`, `from`, `to` and `cols`; on the register,
legacy `from`/`to` are party filters. The export route accepts legacy `entityId`,
`projectId`, `claimTypeId`, `statusId`, and treats legacy `from`/`to` as
document-letter dates.

`statusCategory=OPEN|CLOSED` takes precedence over `openOnly`. `approvedOnly`
means a recorded approved amount greater than zero; `settledOnly` means a
recorded settled amount greater than zero. Dashboard KPI links request the
canonical `claimed`, `approved`, `settled` and `balance` register columns so the
clicked-through register rows show the tile measure. Export uses the same
canonical filters and rows but its own export column keys; dashboard export does
not forward register column selections. `dateField` is `createdAt` (default)
or `letterDate`; a `letterDate` range falls back to `createdAt` only when the
matter has no latest correspondence. Financial year is the Indian April-March
year (1 April to 31 March, UTC) of the latest correspondence letter date,
falling back to the matter's `createdAt` when no letter exists.

Financial formulas are canonical and never clamped:
`outstanding = approvedAmount - settledAmount` and
dashboard `Balance claim = currentClaimedAmount - settledAmount`.

A single export is capped at 500,000 rows: 1,000 rows per page times 500 pages.
The route marks the result truncated when the plan exceeds that cap or when the
database returns fewer rows than it matched. The response exposes
`X-Export-Truncated`, `X-Export-Row-Count`, `X-Export-Total-Rows` and
`X-Export-Row-Cap`; the XLSX/CSV file contains the same explicit notice and
filter summary; the register shows an explicit warning when the matched set is
larger than the cap; and `register.export` audit metadata records the counts.
Never present a capped export as complete.

## 10. Phase 4 database migration and rollback

These are production-change procedures, not evidence that they were executed.
Run them only under the approved change/cutover gate with a verified backup.
Phase 4 is the additive migration
`prisma/migrations/20261206090000_phase4_documents_financials`. Apply it only
after Phase 3 migrations and a verified backup. Use the migration-owner
`DATABASE_URL`, never the restricted `letters_app` role. The committed
container entrypoint runs `prisma7 migrate deploy` before start by default. For
a production start as `letters_app`, either supply `MIGRATION_DATABASE_URL` with
the migration-owner connection (the runtime `DATABASE_URL` stays restricted), or
run `db:deploy` out of band and start with `SKIP_DB_MIGRATIONS=true`. Do not
start the app as `letters_app` with an owner URL exposed as its runtime
`DATABASE_URL`.

Before applying, run these read-only preflights with the migration-owner
connection (for example `psql "<migration-owner-url>"` and paste each query).
Priority rows must be remediated before deploy; amount rows must be reviewed and
recorded but do not block this migration because it adds no amount cross-field
constraint:

```sql
SELECT "id", "number", "priority"
FROM "Matter"
WHERE "priority" IS NOT NULL
  AND "priority" NOT IN ('Low', 'Medium', 'High', 'Critical');

SELECT "id", "number"
FROM "Matter"
WHERE "approvedAmount" > "currentClaimedAmount"
   OR "approvedAmount" + "rejectedAmount" > "currentClaimedAmount"
   OR "settledAmount" > "currentClaimedAmount"
   OR ("approvedAmount" > 0 AND "settledAmount" > "approvedAmount")
   OR "currentClaimedAmount" < 0 OR "approvedAmount" < 0
   OR "rejectedAmount" < 0 OR "settledAmount" < 0;
```

The priority check is `NOT VALID`: historical rows remain readable, but every
updated row is validated, so legacy free-text priorities must be remediated
first. The amount query is diagnostic only; this migration adds no amount
cross-field constraint. The migration is additive: it adds
`Document.storageProvider` (default `LOCAL`) and `Document.storageKey`, makes
`Matter.initialClaimedAmount` immutable with a trigger, and backfills
`allowedFileExtensions` only from the exact pre-Phase-4 default. No historical
business row is rewritten.

Before production, rehearse the full path on a disposable, restored copy:
restore the verified backup, apply the migration, run the rollback SQL, verify
the rollback, reapply forward as described in step 4, and start the previous
image. Record the result. Never rehearse on production.

Rollout order:

1. Take and verify the database backup; confirm the target migration version.
2. Run both preflights and record the results.
3. Apply the migration with the owner URL, then confirm `npm run db:status` and
   a clean `npm run db:validate`:

   ```bash
   DATABASE_URL="<migration-owner-url>" npm run db:deploy
   DATABASE_URL="<migration-owner-url>" npm run db:status
   npm run db:validate
   ```

4. Deploy or start the new application image; keep `RUN_SEED=false` on
   upgrades.
5. Check `/api/health` and one authorized claim/document read before running the
   document migration or opening uploads to users.
6. Run the read-only `graph:spike` and one authorized claim/document read. The
   write smoke `graph:smoke` belongs to the approved development gate in §2 and
   must not run against production. Then run the document dry run and execute
   steps in §2.

Rollback order:

1. Stop the new application image and any writer that uses the new columns.
2. Take a fresh pre-rollback backup.
3. Run `docs/migrations/phase4-rollback.sql` as the migration owner with
   `psql -v ON_ERROR_STOP=1 "<migration-owner-url>" -f docs/migrations/phase4-rollback.sql`.
   The script also sets `ON_ERROR_STOP`, so a refusal exits non-zero. It refuses
   while any `SHAREPOINT` document exists and has no override flag; an approved
   retention decision still requires an authorized DBA to export/repoint/delete
   those rows first. `documents:revert` covers only manifest-listed documents
   with a verified local original; Graph-native uploads are not in that manifest
   and have no local copy. Revert local copies before dropping the provider
   columns. The script drops the Phase 4 trigger, priority constraint, provider
   columns and `StorageProvider` type, does not delete local files or quarantined
   files, and intentionally does not revert the allowlist backfill.
4. Reconcile migration history before any later forward deploy. Prisma 7.10.1
   `migrate resolve --rolled-back` only accepts failed migrations; on this
   successful migration it fails with `P3012`. The safe forward path is to
   restore the pre-rollback backup or recreate the database and run
   `db:deploy`. For a disposable rehearsal only, after verifying the rollback,
   delete only the Phase 4 row from `_prisma_migrations`, then run
   `DATABASE_URL="<migration-owner-url>" npm run db:deploy`. Never hand-edit
   migration history on a shared or production database without a verified
   backup and an approved recovery plan.

5. Deploy the previous application image, then check `/api/health` and a
   document download. Never run the rollback as `letters_app`; it cannot and
   must not execute DDL.
