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
   Keep `db`, `clamav` and `rclone` off the public network.
5. Build and start:

   ```bash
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
The committed compose file currently defines `db`, `clamav` and `app`; `db` is
loopback-only for local development, `clamav` publishes no ports, and `app` is
published only on `127.0.0.1:${APP_PORT:-3000}` for the host proxy. The rclone
mount and TLS proxy described in `PLAN.md` §10 are added at the host/deployment
level. ClamAV downloads signatures on first start and can take several minutes.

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
   propagation mount into the app container. Keep `STAGING_ROOT` on local disk,
   not on this mount.

3. Create a sentinel file for health checks: `touch /mnt/documents/.healthcheck`.
   Set `DOCUMENTS_ROOT=/mnt/documents` in `.env`. The current implementation
   checks `.healthcheck` inside `DOCUMENTS_ROOT`; `DOCUMENTS_HEALTHCHECK_FILE`
   is an optional override reserved for future use.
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
- The 50 MiB upload size, extension allowlist and future-date policy are
  editable in `/admin/settings` but are not yet enforced at runtime (Phase 4).
  The current enforcement remains 20 MB/file, 25 MB/letter, 10 files and a
  26 MB Server Action body. Do not raise the setting beyond the enforced limit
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
   either also requires `--change-ticket <ticket>`. Running with other active
   database connections requires `--allow-active-connections`.

**Dry-run (default; writes nothing and deletes no files)**

```bash
npm run reset:data -- \
  --backup ./backups/letters-YYYY-MM-DD.dump \
  --manifest ./backups/reset-manifest.json
```

Review the printed target, backup SHA-256, confirmation token, current counts,
projects and entities to remove, the exact 18-account/28-grant access preview,
and the storage manifest. The dry-run exits without opening a write
transaction. The known demo artifacts `DEVP1`/`DEVSPV` are removed
automatically; if the dry-run lists any other unexpected project or entity,
review it and add `--allow-extra-projects` to the execute command. Without that
explicit flag the reset refuses the unexpected coverage.

**Execute (only after reviewing the dry-run)**

```bash
npm run reset:data -- \
  --backup ./backups/letters-YYYY-MM-DD.dump \
  --execute \
  --confirmation-token <token-from-dry-run> \
  --manifest ./backups/reset-manifest.json
```

The reset runs under an advisory lock in one transaction, disables the
published-workflow immutability trigger only for that transaction, performs the
ordered deletes and baseline reseed, re-enables the trigger, and asserts the
result before commit. Any failed assertion rolls the whole transaction back.
Files are never deleted before commit.

After the database commits, the command writes the manifest and deletes only
the listed document/staging files. It preserves `.healthcheck`, rejects
absolute and traversal paths, and reports unknown quarantine files without
deleting them. If cleanup reports failures, keep the manifest and retry:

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
