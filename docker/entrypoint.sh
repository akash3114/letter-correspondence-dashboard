#!/bin/sh
set -eu

# Prisma 7 owns schema migrations. This entrypoint never applies the DBA-only
# append-only role script (scripts/append-only.sql); a DBA applies that in each
# environment and the app then connects as the restricted letters_app role.
echo "[entrypoint] Applying database migrations..."
prisma7 migrate deploy --config /app/prisma7.config.ts

if [ "${RUN_SEED:-false}" = "true" ]; then
  echo "[entrypoint] Seeding baseline data..."
  prisma7 db seed --config /app/prisma7.config.ts
fi

exec "$@"
