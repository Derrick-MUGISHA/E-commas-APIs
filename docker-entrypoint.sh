#!/bin/sh
set -e

# No DATABASE_URL given: build one for the bundled Postgres service from POSTGRES_* (credentials URL-encoded).
if [ -z "${DATABASE_URL:-}" ] && [ -n "${POSTGRES_HOST:-}" ]; then
  DATABASE_URL="$(node -e '
    const e = encodeURIComponent, v = process.env;
    const auth = e(v.POSTGRES_USER || "postgres") + ":" + e(v.POSTGRES_PASSWORD || "");
    process.stdout.write("postgresql://" + auth + "@" + v.POSTGRES_HOST + ":" + (v.POSTGRES_PORT || 5432) + "/" + e(v.POSTGRES_DB || "postgres") + "?schema=public");
  ')"
  export DATABASE_URL
fi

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
