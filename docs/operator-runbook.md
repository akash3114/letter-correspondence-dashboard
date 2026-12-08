# Operator runbook

Target: a Linux VM running the production image with Docker Compose. Commands
below use a shell on that VM. Local Windows development steps are in `README.md`.

## 1. Deploy on a Linux VM

1. Install Docker Engine and the Compose plugin; create a dedicated service user
   and a directory for the deployment that holds `.env` (mode `600`).
2. Copy `.env.example` to `.env` and set real values for `POSTGRES_USER`,
   `POSTGRES_PASSWORD`, `POSTGRES_DB`, `SEED_ADMIN_*`, `APP_TIMEZONE`, and the
   document paths. Never commit `.env`; the example contains no real secrets.
3. Set `APP_VERSION` to the deployed commit/tag so `/api/health` reports it.
4. Put a TLS-terminating reverse proxy (Caddy or Nginx) in front of the app. The
   app container publishes only to `127.0.0.1:${APP_PORT:-3000}` by default.
   Keep `db`, `clamav` and `rclone` off the public network. This repository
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
   the server. Leave `RUN_SEED=false` for upgrades. The entrypoint does **not**
   apply the DBA-only append-only script described below.

6. Verify `curl -fsS https://<host>/api/health` returns HTTP 200 and that
   security headers are present (`curl -I https://<host>/login`).

Check the services present in your build with `docker compose config --services`.
The committed compose file defines `db`, `clamav`, `app`, and an opt-in `caddy`
service under the `tls` profile. `db` is loopback-only for local development,
`clamav` publishes no ports, and `app` is published only on
`127.0.0.1:${APP_PORT:-3000}`. Caddy reaches `app:3000` over the internal `edge`
network and publishes 80/443; see `caddy-deployment.md`. The rclone mount is
added at the host/deployment level and bind-mounted via `DOCUMENTS_HOST_PATH`.
ClamAV downloads signatures on first start and can take several minutes.

### DBA-only append-only setup (staging/production)

This is a separate manual step, **not** part of migrations, seeding, or the
container entrypoint. Perform it in each environment after migrations have
created `AmountRevision`, `WorkflowEvent` and `AuditEvent`:

1. As a superuser/table owner, apply `scripts/append-only.sql`. It creates the
   `letters_app` role if missing, clears stale direct grants, revokes
   `UPDATE`/`DELETE`/`TRUNCATE` from `PUBLIC` and the role, and grants
   `SELECT`/`INSERT` on the three history tables. Keep those tables owned by
   the migration/DBA role and do not make `letters_app` a member of a broader
   role; ownership or inherited privileges would bypass the grants.
2. Supply the `letters_app` password through the deployment secret manager and
   inject `DATABASE_URL` at runtime. Never commit it to `.env` or compose.
3. Verify on a disposable, already-migrated copy with
   `APPEND_ONLY_VERIFY_DATABASE_URL=<isolated-url> npm run verify:append-only`.
   The script refuses to run if the URL is unset or matches `DATABASE_URL` or
   `TEST_DATABASE_URL`, and rolls back every write it attempts.
4. In the audit viewer, values under password/secret/token/hash/authorization/
   cookie/API-key-like keys are masked and oversized payloads are truncated;
   the stored rows are unchanged. Do not treat this as permission to log
   secrets. Retention is approved as indefinite/no purge (decision 6.5); do not
   add deletion jobs or manual purge procedures unless this policy is changed.

## 2. rclone / SharePoint (OneDrive) mount

Use an organisation-controlled account or app registration, not a personal
password. Store the rclone config as a secret (mode `600`), never in the repo.

1. On the host (or in the `rclone` sidecar), configure the remote:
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
   For the Compose app, set `DOCUMENTS_HOST_PATH=/mnt/documents` and
   `STAGING_HOST_PATH=/var/lib/letters/staging` in `.env`; the container
   receives `DOCUMENTS_ROOT=/data/documents` and mounts the host path there.
   Host-side `npm run dev` can set `DOCUMENTS_ROOT`/`STAGING_ROOT` directly. The
   current implementation checks `.healthcheck` inside `DOCUMENTS_ROOT`;
   `DOCUMENTS_HEALTHCHECK_FILE` is an optional override reserved for future use.
4. Validate: `ls -l /mnt/documents/.healthcheck`, then check the `documents`
   entry in `/api/health`. If the mount drops, remount rather than deleting
   records (see §7).

Folder layout written by the app:
`/<SPV>/<ProjectCode>/<MatterNumber>/<CorrespondenceId>/<documentId>_<filename>`.

## 3. Health endpoints

`GET /api/health` is uncached (`Cache-Control: no-store`) and returns JSON with
per-check status/latency and the `APP_VERSION`. Error details are never exposed.

| Check          | Key in report                                                    | Meaning / failure effect                                                                                                                             |
| -------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL     | `checks.database`                                                | Required. Failure → HTTP 503, `status: "error"`.                                                                                                     |
| ClamAV         | `checks.clamav`                                                  | Optional. Unreachable → HTTP 200 `status: "degraded"`; unset `CLAMAV_HOST` → `skipped`.                                                              |
| Document mount | `checks.documents` (sentinel `.healthcheck` in `DOCUMENTS_ROOT`) | Unavailable → HTTP 200 `status: "degraded"`; uploads blocked with a clear error, downloads report "temporarily unavailable"; records left untouched. |

A container `HEALTHCHECK` and compose `depends_on` use this endpoint. Error
details are logged server-side, never returned in the JSON body.

## 4. Backup and restore

Document files are backed up by SharePoint/OneDrive retention; back up the
database nightly with 30-day retention.

The 30-day backup-copy retention is an operational recovery control, not a
data-record retention period. Under decision 6.5, application records,
uploaded documents, and audit history are retained indefinitely and are never
purged automatically.

Backup (custom-format dump):

```bash
docker compose exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --format=custom --file=/tmp/letters.dump
docker compose cp db:/tmp/letters.dump ./backups/letters-$(date +%F).dump
```

Restore — **stop the app first**, keep the pre-restore dump, and confirm the
target database matches the migration version:

```bash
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
2. **Reset password:** use "Reset password" and hand the temporary password to
   the user through an approved channel. The account gets
   `mustChangePassword = true`; the user must set a new password at
   `/change-password` before accessing the workspace.
3. Deactivate rather than delete users; deactivation preserves history and
   audit attribution.
4. If no admin can sign in, create a new admin only via `npm run db:seed` on a
   database where the seeded admin does not exist, then change its password
   immediately. The seed never overwrites existing users.

## 6. Master-data maintenance

Super Admin UI: `/admin/masters` (entities, projects, parties, claim types and
document types), `/admin/workflow` (visual status/transition/approval map,
canvas layout, validation and publication), `/admin/roles` (custom roles and
departments) and `/admin/settings`.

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
- The 50 MiB upload size, extension allowlist and future-date policy are
  editable in `/admin/settings` but are not yet enforced at runtime (Phase 4).
  The current enforcement remains 20 MB/file, 25 MB/letter, 10 files and a
  26 MiB (`26mb`) Server Action body. Do not raise the setting beyond the enforced limit
  without completing the Phase 4 work.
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
- If clamd is down, the local signature fallback is used. If neither is
  available, uploads are blocked — restore scanning rather than bypassing it.

**Unavailable document mount**

- `/api/health` shows the document check as failed; uploads are refused and
  downloads return "temporarily unavailable". Records are **not** marked
  deleted, so no data repair is needed after the mount returns.
- Check `rclone mount` process/logs, the `rclone` container health, and the
  sentinel file. Remount and re-check `/api/health`; restart only the `app`
  container if cached availability state needs refreshing.
- If files are missing after a mount recovery, compare DB `storagePath` values
  with the mount tree; restore from SharePoint/OneDrive retention if needed.

**Database unhealthy (HTTP 503)**

- Check `docker compose logs db` and disk space. Restore from the latest dump
  only after confirming the failure is data loss rather than connectivity.
