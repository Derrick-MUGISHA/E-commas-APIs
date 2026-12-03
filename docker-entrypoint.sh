#!/bin/sh
set -e

# Apply pending database migrations (safe to run on every start)
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "Applying database migrations..."
  npx prisma migrate deploy
fi

# Optional one-off seed (DESTRUCTIVE: clears products/orders). Set SEED_ON_START=true only on first deploy.
if [ "${SEED_ON_START:-false}" = "true" ]; then
  echo "Seeding database..."
  node prisma/seed.js
fi

# exec so node is PID 1 and receives SIGTERM for graceful shutdown
exec "$@"
