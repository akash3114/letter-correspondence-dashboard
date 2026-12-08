#!/bin/sh
set -eu

# Prisma 7 owns schema migrations. This entrypoint never applies the DBA-only
# append-only role script (scripts/append-only.sql); a DBA applies that in each
# environment and the app then connects as the restricted letters_app role.
skip_migrations="${SKIP_DB_MIGRATIONS:-false}"
if [ "$skip_migrations" = "true" ] || [ "$skip_migrations" = "1" ]; then
  echo "[entrypoint] Skipping database migrations (SKIP_DB_MIGRATIONS is set)."
else
  # A production start can keep DATABASE_URL on the restricted app role while
  # supplying a separate migration-owner URL only to this deploy step.
  migration_url="${MIGRATION_DATABASE_URL:-${DATABASE_URL:-}}"
  if [ -z "$migration_url" ]; then
    echo "[entrypoint] DATABASE_URL or MIGRATION_DATABASE_URL is required unless SKIP_DB_MIGRATIONS=true." >&2
    exit 1
  fi
  echo "[entrypoint] Applying database migrations..."
  DATABASE_URL="$migration_url" prisma7 migrate deploy --config /app/prisma7.config.ts
fi

# Do not leave the privileged owner URL in the long-lived app process, including
# when migrations were skipped after an out-of-band deploy.
unset MIGRATION_DATABASE_URL

if [ "${RUN_SEED:-false}" = "true" ]; then
  echo "[entrypoint] Seeding baseline data..."
  prisma7 db seed --config /app/prisma7.config.ts
fi

exec "$@"
