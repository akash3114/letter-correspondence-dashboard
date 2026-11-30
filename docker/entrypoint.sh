#!/bin/sh
set -eu

echo "[entrypoint] Applying database migrations..."
prisma7 migrate deploy

if [ "${RUN_SEED:-false}" = "true" ]; then
  echo "[entrypoint] Seeding baseline data..."
  prisma7 db seed
fi

exec "$@"
