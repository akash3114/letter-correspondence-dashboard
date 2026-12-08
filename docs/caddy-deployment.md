# Caddy TLS deployment

This document covers the opt-in Caddy reverse proxy for the standalone Next.js
app. Caddy terminates TLS, redirects HTTP to HTTPS, and forwards requests to the
app without exposing the app port off-host. Two TLS modes are supported:

| Mode         | Caddyfile                            | Certificate source                             |
| ------------ | ------------------------------------ | ---------------------------------------------- |
| Public ACME  | `docker/caddy/Caddyfile`             | Caddy-managed, stored in `caddy_data`          |
| Explicit PEM | `docker/caddy/Caddyfile.custom-cert` | `fullchain.pem` + `privkey.pem` under `/certs` |

Nothing in this document was deployed to a live server. No domain or
certificate path is invented; replace the placeholders with your values.

## 1. Topology and security boundary

```text
Internet
  │  TCP 80, TCP 443, optional UDP 443
  ▼
Caddy container (profiles: ["tls"], edge network only)
  │  Compose edge network: http://app:3000
  ▼
Next.js app container (default + edge networks)
  │  published only as 127.0.0.1:${APP_PORT:-3000}
  ├── PostgreSQL (default network, loopback-only host port)
  └── ClamAV (default network, no published port)
```

- The app is **not** exposed on a public interface. Its Compose port mapping is
  `127.0.0.1:${APP_PORT:-3000}:3000`.
- Caddy does not use the host loopback address. It reaches the app as
  `app:3000` over the Compose network, which is the correct upstream for a
  containerized proxy. A host-installed Caddy would instead use
  `127.0.0.1:${APP_PORT:-3000}` (section 9).
- Caddy publishes only 80/443 and joins only the dedicated `edge` network, so a
  proxy compromise cannot directly reach PostgreSQL or ClamAV. The app joins
  both `default` (database/clamd) and `edge` (proxy). PostgreSQL and ClamAV stay
  off the public network.
- The Caddyfile and certificate directory are mounted read-only. Caddy's own
  state (`/data`, `/config`) uses named volumes.

## 2. Prerequisites

1. A Linux VM with Docker Engine and the Compose plugin.
2. The app built and running from this repository, with `.env` populated
   (mode `600`, never committed).
3. For **public ACME**:
   - `APP_DOMAIN` set to a real public DNS name.
   - An `A` (IPv4) and/or `AAAA` (IPv6) record for that name pointing at the
     host. Avoid a TLS-terminating CDN/proxy in front of Caddy until issuance
     works; use DNS-only mode during initial setup.
   - Inbound TCP 80 and TCP 443 allowed by the host firewall, security group,
     and any upstream NAT. Port 80 serves the HTTP-to-HTTPS redirect and the
     HTTP-01 challenge; TLS-ALPN-01 uses 443. UDP 443 is only needed for HTTP/3
     and is optional.
   - Outbound TCP 443 allowed so Caddy can reach the ACME directory and OCSP
     responders.
4. For **custom PEM**:
   - A certificate whose DNS SAN matches `APP_DOMAIN`.
   - The full chain (leaf plus intermediates) and the matching unencrypted
     private key in PEM format. The `nhit_ssl_files/` bundle has the public
     certificates only; the private key must be supplied separately from the
     issuer/secret store.
5. No other host service (including a host-installed Caddy/Nginx) may already
   own ports 80/443 while the Compose `tls` profile is enabled.
6. Do not put certificate private keys, database passwords, or
   `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` in `docker-compose.yml` or a committed
   file.

## 3. Environment contract

Set these in `.env` (see `.env.example`):

| Variable                             | Default                    | Purpose                                                                      |
| ------------------------------------ | -------------------------- | ---------------------------------------------------------------------------- |
| `APP_DOMAIN`                         | required for `tls` profile | Public site address. Set `localhost` only for a local smoke test.            |
| `CADDYFILE`                          | `./docker/caddy/Caddyfile` | ACME or custom-cert Caddyfile.                                               |
| `CADDY_CERT_DIR`                     | `./docker/caddy/certs`     | Host directory mounted at `/certs:ro` for the custom variant.                |
| `MAX_REQUEST_BODY_SIZE`              | `26MiB`                    | Caddy request-body cap. Keep aligned with the Next.js limits.                |
| `DOCUMENTS_HOST_PATH`                | unset (named volume)       | Optional host bind path for `DOCUMENTS_ROOT` (for example `/mnt/documents`). |
| `STAGING_HOST_PATH`                  | unset (named volume)       | Optional host bind path for `STAGING_ROOT`; keep on local disk.              |
| `APP_PORT`                           | `3000`                     | Host loopback port only. Do not publish it publicly.                         |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | empty                      | Stable base64 AES key for Server Action references. Treat as a secret.       |
| `APP_VERSION`                        | `dev`                      | Reported by `/api/health`; set to the deployed commit/tag.                   |

`APP_DOMAIN` has no implicit default. The mounted Caddy entrypoint checks it and
exits before Caddy starts if it is blank, instead of silently issuing a local-CA
certificate. Set it explicitly to `localhost` only for a local smoke test; that
is not a production domain and browsers warn until you trust Caddy's local CA.
Public ACME requires a real DNS name.

### Server Actions key

Next embeds the Server Actions encryption key in the build output. Compose
passes the same value to the image build and the runtime container. Set it
**before** building, and keep it stable across rebuilds and instances:

```bash
openssl rand -base64 32
# Put the single-line result in .env as NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=...
```

Changing the key requires rebuilding and redeploying; action references created
by the previous build will no longer decrypt. If it is left empty, Next
generates a per-build key and uses the embedded value at runtime, which is fine
for one instance but not for multi-instance or mixed-build deployments.

## 4. Public ACME TLS

1. Point DNS at the host and open inbound 80/443.
2. Set the environment:

   ```dotenv
   APP_DOMAIN=letters.example.com
   CADDYFILE=./docker/caddy/Caddyfile
   MAX_REQUEST_BODY_SIZE=26MiB
   NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=replace-with-base64-key
   APP_VERSION=replace-with-commit-or-tag
   ```

3. Validate the rendered Compose model and the Caddyfile (section 11).
4. Build and start the stack with the TLS profile:

   ```bash
   docker compose --profile tls up -d --build --wait
   docker compose --profile tls ps
   docker compose --profile tls logs -f caddy
   ```

Caddy obtains the certificate during startup/reload for the configured site
address and renews it automatically.
ACME account state and managed certificates live in the `caddy_data` volume;
keep that volume across restarts and upgrades.

> Port 80 is not optional for first issuance with the default challenge set.
> If an upstream load balancer terminates TLS, either forward TCP 80/443
> unchanged or configure Caddy's DNS challenge and TLS termination deliberately.

## 5. Explicit custom PEM certificate TLS

Use this mode when certificates are issued by an internal CA or another ACME
client. The local, gitignored bundle in `nhit_ssl_files/` contains the public
certificates for `*.nhit.co.in` and `nhit.co.in`; it does **not** contain a
private key. Do not commit, copy into the image, or print private key material.

### NHIT bundle: exact chain order

Caddy expects one `fullchain.pem` containing the server leaf first, followed by
its intermediates. For this bundle use exactly this order:

| Order | File                                                     | Role                                                               |
| ----- | -------------------------------------------------------- | ------------------------------------------------------------------ |
| 1     | `STAR_nhit_co_in.crt`                                    | Server leaf (`CN=*.nhit.co.in`, SANs `*.nhit.co.in`, `nhit.co.in`) |
| 2     | `SectigoPublicServerAuthenticationCADVR36.crt`           | Intermediate CA (issued by Root R46)                               |
| 3     | `SectigoPublicServerAuthenticationRootR46_USERTrust.crt` | Root R46 cross-signed by USERTrust; include as an intermediate     |
| —     | `USERTrustRSACertificationAuthority.crt`                 | Self-signed trust anchor; do **not** put it in `fullchain.pem`     |

The leaf is valid from **2026-12-05 to 2027-06-21** (UTC). The chain verifies
successfully against the USERTrust root; include R46 in the served chain so
clients that trust the widely deployed USERTrust root can build the path. Do not
serve the self-signed USERTrust root; it is a trust anchor, not a chain
certificate.

1. Create the directory (the repository has a placeholder at
   `docker/caddy/certs/`):

   ```bash
   install -d -m 700 /srv/letters/certs
   ```

2. Assemble the full chain in the order above, then install the private key from
   your secret source:

   ```bash
   cat nhit_ssl_files/STAR_nhit_co_in.crt \
       nhit_ssl_files/SectigoPublicServerAuthenticationCADVR36.crt \
       nhit_ssl_files/SectigoPublicServerAuthenticationRootR46_USERTrust.crt \
       > /srv/letters/certs/fullchain.pem
   chmod 644 /srv/letters/certs/fullchain.pem

   # The key is NOT in nhit_ssl_files/. Replace the source path with the
   # issuer-supplied/secret-store file; do not invent or generate it.
   install -m 600 /path/to/issuer-supplied.key /srv/letters/certs/privkey.pem
   ```

   The current Caddyfile expects the key at **`/certs/privkey.pem`**, so the host
   file must be named `privkey.pem` (or change the second argument of the `tls`
   directive). The key must be the unencrypted PEM key matching
   `STAR_nhit_co_in.crt`; Caddy cannot prompt for a passphrase.

3. Verify the public chain locally before starting Caddy:

   ```bash
   for f in nhit_ssl_files/*.crt; do
     openssl x509 -in "$f" -noout -subject -issuer -dates
     openssl x509 -in "$f" -noout -ext subjectAltName 2>/dev/null || true
   done

   cat nhit_ssl_files/SectigoPublicServerAuthenticationCADVR36.crt \
       nhit_ssl_files/SectigoPublicServerAuthenticationRootR46_USERTrust.crt \
       > /tmp/nhit-intermediates.pem
   openssl verify \
     -CAfile nhit_ssl_files/USERTrustRSACertificationAuthority.crt \
     -untrusted /tmp/nhit-intermediates.pem \
     nhit_ssl_files/STAR_nhit_co_in.crt

   # Optional: compare public-key digests (prints hashes only, not key material)
   openssl x509 -in /srv/letters/certs/fullchain.pem -noout -pubkey \
     | openssl pkey -pubin -outform DER | openssl sha256
   openssl pkey -in /srv/letters/certs/privkey.pem -pubout -outform DER \
     | openssl sha256
   ```

   The two public-key digests must match. The `openssl verify` command must print
   `OK`.

4. Set the environment. `APP_DOMAIN` must be a name covered by the certificate:
   the apex `nhit.co.in` or the actual single-label hostname under it. The
   wildcard does **not** cover multi-level names such as `a.b.nhit.co.in`.

   ```dotenv
   APP_DOMAIN=nhit.co.in
   CADDYFILE=./docker/caddy/Caddyfile.custom-cert
   CADDY_CERT_DIR=/srv/letters/certs
   MAX_REQUEST_BODY_SIZE=26MiB
   ```

5. Start:

   ```bash
   docker compose --profile tls up -d --build --wait
   docker compose --profile tls logs --tail=100 caddy
   ```

6. After renewing the PEM files, reassemble `fullchain.pem` in the same order and
   reload or restart Caddy so it reads the new certificate:

   ```bash
   docker compose --profile tls exec caddy caddy reload --config /etc/caddy/Caddyfile
   # If reload is unavailable, restart only the proxy:
   docker compose --profile tls restart caddy
   ```

### Certificate mount permissions

- The official `caddy:2.10.2-alpine` image runs as root by default. A root-owned
  `privkey.pem` with mode `600` and a `fullchain.pem` with mode `644` are
  readable by the container while staying unreadable to other host users.
- The mount is read-only (`:ro`). Caddy does not need to write to `/certs`.
- If you add a `user:` override to the Caddy service, make the files readable by
  that UID/GID instead. Do not loosen the key to world-readable. A common
  alternative is group ownership with mode `640` and the container's group.
- `*.pem` and the local `nhit_ssl_files/` bundle are gitignored, and
  `.dockerignore` excludes both `docker/caddy/certs` and `nhit_ssl_files/` so
  keys cannot be sent into the Docker build context.

## 6. Caddyfile syntax used here

Both variants use the same proxy core:

```caddyfile
{$APP_DOMAIN} {                    # required site address
    request_body {
        max_size {$MAX_REQUEST_BODY_SIZE:26MiB}   # Caddy 2.10+ (experimental)
    }

    reverse_proxy app:3000 {       # Compose service name, not host loopback
        flush_interval -1          # flush immediately for RSC/Server Action streaming
        header_up X-Real-IP {remote_host}
        header_up -Accept-Encoding
        transport http {
            compression off        # do not hold streaming chunks for gzip
        }
    }

    log {
        output stdout               # visible via docker compose logs
        format json
    }
}
```

The ACME variant relies on Caddy's automatic HTTPS for the site address. The
custom variant adds an explicit `tls` pair and disables certificate automation
so it can never silently fall back to ACME; HTTP-to-HTTPS redirects remain
enabled:

```caddyfile
{
    auto_https disable_certs
}

{$APP_DOMAIN} {
    tls /certs/fullchain.pem /certs/privkey.pem
    ...
}
```

`request_body max_size` rejects oversized requests with HTTP 413 before the app
sees them. It is an experimental directive available from Caddy 2.10; the
Compose service pins `caddy:2.10.2-alpine` for that reason. Caddy's
`reverse_proxy` already preserves `Host` and sets `X-Forwarded-For`,
`X-Forwarded-Host`, and `X-Forwarded-Proto`; it ignores spoofed incoming values
for those three headers when Caddy is the edge proxy. This configuration
deliberately does not overwrite them, which keeps Next.js Server Actions origin
checks working, so `serverActions.allowedOrigins` does not need to be set for
this topology.

## 7. Body limits and streaming

Keep these three limits aligned:

| Layer                     | Setting                                                   | Value   |
| ------------------------- | --------------------------------------------------------- | ------- |
| Caddy                     | `request_body { max_size ... }`                           | `26MiB` |
| Next.js proxy body buffer | `experimental.proxyClientMaxBodySize` in `next.config.ts` | `26mb`  |
| Next.js Server Actions    | `experimental.serverActions.bodySizeLimit`                | `26mb`  |

`proxy.ts` makes Next clone and buffer request bodies. Its default buffer is
10 MiB, which would silently truncate larger uploads even though the Server
Action accepts 26 MiB. Next's `mb` suffix is binary (26 MiB = 27,262,976 bytes),
so Caddy must use `26MiB`, not `26MB` (26,000,000 bytes). The decimal value
would sit below the application's 25 MiB (26,214,400-byte) total-upload cap and
reject legitimate near-limit uploads. The explicit binary-aligned value fixes
both gaps without changing the application's per-file and per-letter limits
(20 MiB/file, 25 MiB/letter).

If you raise `MAX_REQUEST_BODY_SIZE`, also raise the two Next.js values and
rebuild. Larger buffers increase per-request memory use, so do not raise them
without a deliberate capacity review. The app remains the final authority on
file type, size, malware scanning, and authorization.

Streaming is preserved by:

- removing `Accept-Encoding` and disabling the proxy transport compression so
  neither Next.js nor Caddy holds chunks to compress;
- `flush_interval -1` so RSC/Server Action responses are not held;
- keeping the app's normal HTTP/1.1 upstream (no forced protocol downgrade).

## 8. Persistent data and volumes

| Volume           | Mount                    | Contents                                                 |
| ---------------- | ------------------------ | -------------------------------------------------------- |
| `caddy_data`     | `/data`                  | ACME account, managed certificates, OCSP state           |
| `caddy_config`   | `/config`                | Caddy's autosaved runtime configuration                  |
| `documents_data` | `/app/storage/documents` | Durable `DOCUMENTS_ROOT` when no host bind is configured |
| `staging_data`   | `/app/storage/staging`   | Local `STAGING_ROOT` when no host bind is configured     |
| `postgres_data`  | PostgreSQL data          | Existing database volume                                 |
| `clamav_data`    | ClamAV signatures        | Existing signature cache                                 |

The app image creates `/app/storage/documents` and `/app/storage/staging`, owns them as
`node` (uid/gid 1000), and seeds `/app/storage/documents/.healthcheck`. Empty named
volumes inherit that ownership and sentinel. `/api/health` reports the document
store as unavailable (and uploads are blocked) when the sentinel is missing.

### Using host bind mounts or the rclone mount

Set `DOCUMENTS_HOST_PATH` and/or `STAGING_HOST_PATH` in `.env`:

```dotenv
DOCUMENTS_HOST_PATH=/mnt/documents
STAGING_HOST_PATH=/var/lib/letters/staging
```

Then prepare the host directories for uid/gid 1000 and create the sentinel:

```bash
sudo install -d -o 1000 -g 1000 /var/lib/letters/staging
sudo install -d -o 1000 -g 1000 /mnt/documents
sudo -u '#1000' touch /mnt/documents/.healthcheck
```

For an rclone/OneDrive mount, use `--allow-other` as described in the operator
runbook. Keep staging on local disk, not on the network mount. If the mount is
unavailable, leave records untouched and remount rather than deleting files.

Back up Caddy state and any named document volumes using your normal volume
backup procedure. Do not use `docker compose down --volumes` on data you need.

## 9. Host-only Caddy alternative

If Caddy is installed on the host instead of in Compose, do **not** enable the
`tls` profile. Keep the app published on `127.0.0.1:${APP_PORT:-3000}` and use a
host Caddyfile such as:

```caddyfile
{$APP_DOMAIN} {
    request_body {
        max_size 26MiB
    }

    reverse_proxy 127.0.0.1:3000 {
        flush_interval -1
        header_up X-Real-IP {remote_host}
        header_up -Accept-Encoding
        transport http {
            compression off
        }
    }
}
```

For a host certificate, replace the address block with
`tls /etc/ssl/letters/fullchain.pem /etc/ssl/letters/privkey.pem`, add the
`{ auto_https disable_certs }` global option from the custom Caddyfile, and
ensure the `caddy` service user can read the key. Validate and reload:

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

The host Caddy user needs write access to its own data directory for ACME
state. The app's loopback binding means Caddy is the only public listener.

## 10. Database migrations and upgrades

The app entrypoint still owns migrations:

```text
container start
  → prisma7 migrate deploy
  → optional prisma7 db seed when RUN_SEED=true
  → node server.js
```

Caddy does not run migrations. For an upgrade:

1. Back up PostgreSQL using the operator runbook (custom-format dump).
2. Build the new app image with the same `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`.
3. Start/update the app; wait for `/api/health` to be healthy.
4. Caddy continues to proxy; it returns 502 while the app is restarting.
5. Leave `RUN_SEED=false` for normal upgrades. Seeding is idempotent but is an
   explicit bootstrap action.

If a migration fails, the app will not become healthy. Roll back the image tag,
restore the pre-upgrade dump only after confirming data loss, and restart the
app. Caddy needs no migration rollback; it only forwards traffic.

## 11. Verification commands

Run from the repository root on the deployment host.

```bash
# Load APP_DOMAIN for the curl/openssl checks if it is not already exported.
# Replace ${APP_DOMAIN} below if you prefer to type the value directly.
export APP_DOMAIN="$(sed -n 's/^APP_DOMAIN=//p' .env)"
test -n "$APP_DOMAIN" || { echo "Set APP_DOMAIN in .env first"; exit 1; }

# Rendered configuration (catches interpolation and schema errors)
docker compose config
docker compose --profile tls config

# Caddyfile syntax (Caddy binary in a throwaway container)
docker run --rm --entrypoint caddy \
  -e APP_DOMAIN=letters.example.test \
  -e MAX_REQUEST_BODY_SIZE=26MiB \
  -v "$PWD/docker/caddy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  caddy:2.10.2-alpine validate --config /etc/caddy/Caddyfile

# Custom variant syntax check (works before the PEM files exist).
docker run --rm --entrypoint caddy \
  -e APP_DOMAIN=letters.example.test \
  -e MAX_REQUEST_BODY_SIZE=26MiB \
  -v "$PWD/docker/caddy/Caddyfile.custom-cert:/etc/caddy/Caddyfile:ro" \
  caddy:2.10.2-alpine adapt --config /etc/caddy/Caddyfile --adapter caddyfile

# Custom variant full validation (only when fullchain.pem and privkey.pem are
# installed). For the NHIT bundle use a covered name (nhit.co.in or the actual
# single-label host) and replace /srv/letters/certs if CADDY_CERT_DIR differs.
docker run --rm --entrypoint caddy \
  -e APP_DOMAIN=nhit.co.in \
  -e MAX_REQUEST_BODY_SIZE=26MiB \
  -v "$PWD/docker/caddy/Caddyfile.custom-cert:/etc/caddy/Caddyfile:ro" \
  -v /srv/letters/certs:/certs:ro \
  caddy:2.10.2-alpine validate --config /etc/caddy/Caddyfile

# Start and inspect
docker compose --profile tls up -d --build --wait
docker compose --profile tls ps
docker compose --profile tls logs --tail=200 caddy
docker compose --profile tls logs --tail=200 app

# Health and headers through TLS
curl -fsS "https://${APP_DOMAIN}/api/health"
curl -sSI "https://${APP_DOMAIN}/login"
curl -sSI "http://${APP_DOMAIN}/" | grep -i '^location:'

# Certificate subject, issuer, and validity
openssl s_client -connect "${APP_DOMAIN}:443" -servername "${APP_DOMAIN}" \
  </dev/null 2>/dev/null | openssl x509 -noout -subject -issuer -dates

# App must not be reachable off-host; this should connect only via loopback
docker compose port app 3000

# Optional: inspect published listeners on the host
ss -ltnp | grep -E ':(80|443|3000)\b'
```

Expected results:

- `/api/health` returns HTTP 200 (or 200 `degraded` when ClamAV or the document
  mount is unavailable).
- `/login` includes the security headers from `next.config.ts` and HSTS in
  production.
- Port 80 redirects to HTTPS.
- `docker compose port app 3000` shows `127.0.0.1:3000`, never `0.0.0.0:3000`.
- A certificate from the expected issuer covers `APP_DOMAIN`.

## 12. Troubleshooting

| Symptom                               | Check                                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Caddy returns 502                     | `docker compose ps`; app health; `docker compose logs app`; app must be listening on `0.0.0.0:3000`.        |
| ACME cannot issue                     | DNS A/AAAA, inbound 80/443, no CDN proxy/TLS interception, `docker compose logs caddy`.                     |
| Browser certificate warning           | `APP_DOMAIN` unset/`localhost`, or it does not match the certificate SAN.                                   |
| HTTP 413 on upload                    | `MAX_REQUEST_BODY_SIZE` too low, or Next body limits were not raised/rebuild not done.                      |
| “Failed to find Server Action”        | Key changed between build and runtime, or instances use different keys. Rebuild and deploy together.        |
| Uploads blocked / health degraded     | `/app/storage/documents/.healthcheck` missing; rclone mount down; host bind ownership not uid/gid 1000.     |
| Caddy cannot read custom key          | Mount/ownership/mode; default image is root, custom `user:` needs matching read access.                     |
| Server Action origin/cross-site error | Host or `X-Forwarded-Host` changed upstream. Preserve the public host; only then consider `allowedOrigins`. |

## 13. Rollback

- Disable TLS without deleting data:
  `docker compose --profile tls stop caddy`
  The app remains loopback-only.
- Remove the Caddy service definition by reverting the compose change; keep the
  `caddy_data` volume if you may re-enable ACME.
- Revert application files with git; do not delete `documents_data`,
  `staging_data`, `postgres_data`, or host-mounted documents as part of a
  rollback.
- There is no schema or data migration in this deployment slice; the Next.js
  and Prisma changes are configuration-only.

## 14. Residual risks in this slice

- The configuration was validated statically and with Compose/Caddy syntax
  checks where available; no live DNS, ACME issuance, or certificate handshake
  was performed.
- `request_body` is experimental in Caddy 2.10 and the image is pinned to
  `2.10.2-alpine`. Re-validate before upgrading Caddy.
- Custom certificates are renewed by an external process; Caddy must be
  reloaded/restarted to pick up new files.
- No WAF or general request rate limiter is added here. The existing login
  lockout and application authorization remain the controls; a proxy rate
  limiter is a separate hardening decision.
- Next's proxy clones up to 26 MiB per request in memory before route logic, so
  concurrent unauthenticated large POSTs can amplify memory use. This is a
  consequence of supporting 25 MiB letter uploads; add proxy/application rate
  limiting and capacity monitoring before broad exposure.
- The Caddy service has no readiness healthcheck. `docker compose --wait` does
  not prove that TLS is serving or that ACME succeeded; use the section 11
  checks.
- Host bind mounts assume uid/gid 1000 and conventional root Docker. SELinux
  (`:z`/`:Z` labels), rootless Docker, or a different container user may need
  additional mount/ownership configuration.
- The default named volumes require an explicit backup process; they are not a
  substitute for the approved document-store retention policy.
- Next embeds `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` in the standalone build
  output by design. Docker's build check flags any build `ARG`/`ENV` containing
  it; the image already contains the embedded value, so the build argument is
  not a confidentiality boundary. Keep the key stable and out of git, but do not
  treat image access as unable to read it.
