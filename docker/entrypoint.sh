#!/bin/sh
set -eu

echo "[entrypoint] Applying database migrations..."
prisma7 migrate deploy --config /app/prisma7.config.ts

if [ "${RUN_SEED:-false}" = "true" ]; then
  echo "[entrypoint] Seeding baseline data..."
  prisma7 db seed --config /app/prisma7.config.ts
fi

exec "$@"
