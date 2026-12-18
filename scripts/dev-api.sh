#!/usr/bin/env bash
# Starts the FastAPI server. Applies any pending Alembic migrations first, every time.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -x .venv/bin/python ]; then
  echo "Python environment not found. Run:  pnpm bootstrap" >&2
  exit 1
fi

echo "Checking database migrations..."
.venv/bin/alembic upgrade head
echo "Database is up to date ($(.venv/bin/alembic current 2>/dev/null | tail -1))"

exec .venv/bin/uvicorn backend.main:app --port 8000 --reload \
  --reload-dir backend --reload-dir privacygym --reload-dir tasks
