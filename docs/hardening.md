# Security hardening checklist

Status legend: **Implemented** · **In progress** · **Planned** · **Requires DBA
action**. This is an OWASP-style review of the controls actually delivered in
this repository. It is not a claim of full compliance or of a deployed
production environment. An opt-in Caddy TLS profile is provided in Compose
(public ACME or explicit PEM); WAF/rate-limiting and the live deployment remain
operator responsibilities.

## 1. Authentication — Implemented

- Passwords are hashed with **Argon2id** (`@node-rs/argon2`); no plaintext or
  reversible passwords are stored.
- **Database-backed sessions** with an httpOnly, `SameSite=Lax` cookie; the
  `secure` flag is set in production. Proxy only refreshes the cookie for
  authenticated GET requests.
- **Idle timeout** is server-enforced (default 30 minutes) from the
  `sessionIdleTimeoutSeconds` setting; a longer browser cookie lifetime does not
  extend the server session.
- **Lockout** after 5 failed logins for 15 minutes, configurable via
  `loginFailureThreshold` / `loginLockoutSeconds`. Failed logins are audited.
- Seeded and reset accounts have `mustChangePassword = true` and are forced
  through `/change-password` before workspace access.
- ⚠️ Change `SEED_ADMIN_PASSWORD` immediately on any non-local deployment; the
  example value is deliberately not a secret.

## 2. Authorization — helper Implemented, query rollout In progress

- `lib/authz.ts` provides `can(user, action, scope)` and
  `scopeWhere(user, action)` with deny-wins precedence over role permissions and
  allow grants; Super Admin is global unless explicitly denied.
- **Every** list/search/dashboard/export query must use `scopeWhere`, and every
  mutation must call `can()` with the record's scope. Direct URLs
  (`/claims/[id]`, document downloads) re-check `can()` and return 404 when out
  of scope.
- The document download route already combines `scopeWhere(user, "download")`
  with `can(user, "download", ...)`.
- Verify each new query and Server Action in review: schema validation checks
  the _shape_ of input, not ownership. Send an ID, re-read the row under the
  caller's scope, and never accept ownership/amounts from the client.

## 3. CSRF / Server Actions — Implemented by the framework

- Next.js 16 Server Actions are **POST-only** and compare the `Origin` header to
  `Host` (or `X-Forwarded-Host`); mismatches are aborted. Action IDs are
  encrypted, unused actions are stripped from client bundles, and closed-over
  values are encrypted. **Do not disable or bypass these checks.**
- `serverActions.allowedOrigins` is intentionally unset. Add it only if a
  trusted reverse proxy presents a different public origin than the app host.
- For multi-instance/self-hosted deployments set a stable
  `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (base64, 16/24/32-byte decoded key) so
  action references remain decryptable across instances and rebuilds.
- Session cookies use `SameSite=Lax`, which further reduces cross-site POST risk.

## 4. Uploads and documents — In progress

- **Limits:** Server Action body capped at **26 MB** (`bodySizeLimit`); per-file
  20 MB, total 25 MB, at most 10 files per letter, enforced in
  `lib/validation/files.ts`. Keep the seeded `max upload` Setting aligned with
  these enforced values.
- **Validation:** extension allowlist (PDF, DOC/DOCX, XLS/XLSX, JPG/JPEG, PNG,
  MSG, EML) plus magic-byte / container-content checks that compare file bytes
  to the declared extension. Uploaded bytes are staged locally first; paths are
  sanitized and resolved inside the configured root to prevent traversal.
- **Malware scanning:** clamd over TCP when `CLAMAV_HOST` is set. **ClamAV is
  optional**: a local signature fallback is used when clamd is unavailable.
  Uploads are refused when no scanner is available; do not bypass this in
  production. Scan status is `PENDING` → `CLEAN` / `INFECTED` / `FAILED`.
- **Quarantine:** infected files are moved to `<DOCUMENTS_ROOT>/.quarantine`
  and are never indexed for download (the optional `QUARANTINE_ROOT` setting is
  reserved for an explicit override).
- **Downloads:** `GET /api/documents/[id]/download` re-authorizes, requires
  `scanStatus = "CLEAN"`, streams with `Content-Disposition: attachment`,
  `Cache-Control: private, no-store` and `nosniff`. No direct SharePoint/OneDrive
  URLs are exposed. Re-uploads create new records; files are never overwritten.

## 5. Security headers and CSP — Implemented (baseline)

`next.config.ts` `headers()` applies to `/:path*`:

| Header                      | Value                                                                                                                                                                               | Purpose                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `X-Content-Type-Options`    | `nosniff`                                                                                                                                                                           | Stops MIME sniffing of downloads                                 |
| `X-Frame-Options`           | `DENY`                                                                                                                                                                              | Clickjacking defence (legacy companion to CSP `frame-ancestors`) |
| `Referrer-Policy`           | `strict-origin-when-cross-origin`                                                                                                                                                   | Limits referrer leakage                                          |
| `Permissions-Policy`        | `camera=(), microphone=(), geolocation=()`                                                                                                                                          | Disables unused browser features                                 |
| `Content-Security-Policy`   | `default-src 'self'`, self + `'unsafe-inline'` scripts/styles, `img-src 'self' blob: data:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'` | Baseline XSS/injection boundary                                  |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload`                                                                                                                                      | **Production only** (`NODE_ENV === "production"`)                |

`cacheComponents: true` and `partialPrefetching: true` are preserved; the header
rule does not change caching behaviour. `'unsafe-eval'` is added only in
development, and `upgrade-insecure-requests` only outside development.

**Honest limitation:** the delivered CSP permits `'unsafe-inline'` for scripts
and styles because App Router/RSC and the current rendering mode rely on them.
It is _not_ a nonce-based strict CSP and should not be described as one. A
**nonce-based strict CSP remains a future hardening item**: it requires a
per-request nonce via Proxy, dynamic rendering, and is incompatible with the
current partial-prerendering/cacheComponents setup, so it needs a deliberate
performance/architecture decision first. See the bundled Next.js
`content-security-policy.md` guide.

## 6. Audit trail — Implemented for auth/admin, In progress elsewhere

- `AuditEvent` records logins, failed logins, user/permission/master changes,
  register exports and document downloads. Verify that every new export or
  download path logs an event in the same transaction.
- `AmountRevision` stores old/new values **and a mandatory reason**;
  `WorkflowEvent` stores status snapshots and remarks. Amount changes must never
  be silent.
- **Viewer redaction — Implemented.** `lib/audit.ts` sanitizes `before`, `after`
  and `meta` at one viewer-serialization boundary: keys matching
  password/secret/token/hash/authorization/cookie/API-key patterns (case
  insensitive) become `[REDACTED]`, and long strings, large collections and deep
  nesting are marked `[Truncated]`. Stored JSONB is unchanged; callers must
  still avoid writing secrets into audit events.
- **Append-only enforcement — Requires DBA action.** `scripts/append-only.sql`
  grants `SELECT`/`INSERT` and revokes `UPDATE`/`DELETE`/`TRUNCATE` (including
  from `PUBLIC`) on `AmountRevision`, `WorkflowEvent` and `AuditEvent` for the
  `letters_app` role. It is a DBA script, **not** a Prisma migration and not run
  by the app entrypoint. Prisma migrations remain owned by the migration role;
  the history tables must not be owned by `letters_app` or inherited from a
  privileged role. Apply the script in each environment, then connect the app
  as `letters_app`. `npm run verify:append-only` re-checks this on a disposable
  isolated database. Until then, history is application-enforced only.
- **Retention — Approved: indefinite/no purge.** Decision 6.5 is approved for
  application records, uploaded documents, and audit history. No automatic
  purge or deletion job is configured. Backups and document-store availability
  remain governed separately by recovery/retention operations.

## 7. Rate limiting — Partial

- Login abuse is bounded by the lockout policy (§1). There is **no general
  per-IP/per-user request rate limiter** on expensive endpoints yet. Add one at
  the reverse proxy (recommended) or in Proxy before broad exposure.

## 8. Dependency audit — instructions (not executed here)

`npm audit --omit=dev` is read-only: it reports vulnerabilities in production
dependencies without modifying the lockfile.

```bash
npm audit --omit=dev
npm audit --omit=dev --audit-level=high   # CI-style gate
npm audit fix --dry-run                    # preview only; do not auto-apply in a release branch
```

Review each advisory against actual usage, record accepted risks with an owner
and expiry, and apply fixes through the dependency owner. Running `npm install`
or `npm audit fix` is intentionally out of scope for this hardening slice; the
pre-existing lockfile must be preserved. See `docs/dependency-gaps.md` for the
known dependency blocker.

## 9. Residual risks / follow-ups

1. `'unsafe-inline'` CSP — strong baseline headers but not a strict nonce CSP.
2. The append-only DBA script must be applied and the app role switched in each
   environment; until then history is not database-enforced.
3. No global rate limiter beyond login lockout.
4. Malware scanning depends on clamd or the local signature database; both must
   be updated and monitored, and the fallback is a lower-assurance control.
5. Document availability depends on the rclone mount and a sentinel file;
   document-store backup relies on SharePoint/OneDrive retention.
6. Workflow enforcement and some feature-query authorisation are still being
   wired up; re-audit every new Server Action for `can()` + `scopeWhere()`.
7. Seeded workflow/party data and transition rules still need business sign-off.
8. Multi-instance deployments need a shared
   `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` and consistent env/secret management.

## 10. Production topology evidence (source/config only)

The committed `docker-compose.yml` keeps both backend services off the public
network: `db` publishes only to `127.0.0.1:${POSTGRES_PORT:-5432}` for local
development, `clamav` publishes no ports at all, and `app` publishes only to
`127.0.0.1:${APP_PORT:-3000}`. The optional `caddy` service (`profiles: ["tls"]`)
terminates TLS on 80/443, reaches the app only as `app:3000` over the dedicated
`edge` network, and cannot reach `db`/`clamav` directly. It supports public ACME
or explicit PEM certificates; see `docs/caddy-deployment.md`. A WAF, general
rate limiter, and the live deployment remain operator responsibilities.
Security headers are delivered in `next.config.ts` (§5) and the login lockout
bounds authentication abuse (§1); a general rate limiter remains Planned (§7).

Secret handling for the audit path: `letters_app` credentials and any
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` are supplied by the deployment secret
manager, never committed in `.env`, `.env.example` or compose. Sensitive keys
in audit payloads are masked in the viewer (§6), but that is a viewer safety
net, not permission to log secrets.
