#!/bin/sh
set -e

# Apply any pending Atlas migrations before the app starts. Railway injects
# DATABASE_URL at runtime, so migrations are applied automatically on every
# deploy/boot. Skipped when DATABASE_URL is unset (e.g. a bare local image run)
# so the container can still start.
if [ -n "${DATABASE_URL:-}" ]; then
  echo "[entrypoint] applying database migrations..."
  atlas migrate apply --dir "file://db/migrations" --url "$DATABASE_URL"
else
  echo "[entrypoint] DATABASE_URL unset; skipping migrations"
fi

exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}"
