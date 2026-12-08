#!/bin/sh
set -eu

# Fail closed: a blank APP_DOMAIN must not silently fall back to a local-CA
# certificate. Use an explicit "localhost" only for a local smoke test.
: "${APP_DOMAIN:?APP_DOMAIN must be set for the tls profile}"

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
