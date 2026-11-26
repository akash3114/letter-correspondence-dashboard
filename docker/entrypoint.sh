#!/bin/sh
set -eu

echo "[entrypoint] Applying database migrations..."
prisma migrate deploy

if [ "${RUN_SEED:-false}" = "true" ]; then
  echo "[entrypoint] Seeding baseline data..."
  prisma db seed
fi

exec "$@"
