#!/usr/bin/env bash
# Regenerate the synthetic SmartRescue dataset.
#
# Loads .env (an exported OWNER_DATABASE_URL takes precedence), then delegates
# to database/seed/generate_seed.py (which truncates and refills all tables).
#
# Usage:
#   PYTHON=/root/srvenv/bin/python bash scripts/seed.sh   # WSL venv
#   bash scripts/seed.sh                                   # destructive by design
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Preserve an explicit caller override before .env is sourced.
PRE_OWNER_DATABASE_URL="${OWNER_DATABASE_URL:-}"

set -a
# .env may have CRLF line endings on Windows; strip CR before sourcing in bash.
# shellcheck disable=SC1091
if [ -f .env ]; then
    source <(tr -d '\r' < .env)
fi
set +a

if [ -n "$PRE_OWNER_DATABASE_URL" ]; then
    export OWNER_DATABASE_URL="$PRE_OWNER_DATABASE_URL"
fi

if [ -z "${OWNER_DATABASE_URL:-}" ]; then
    echo "OWNER_DATABASE_URL is not set; copy .env.example to .env and edit it first." >&2
    exit 1
fi
export OWNER_DATABASE_URL

PYTHON_BIN="${PYTHON:-python}"
echo "Seeding ${OWNER_DATABASE_URL##*@} with ${PYTHON_BIN} ..."
exec "$PYTHON_BIN" database/seed/generate_seed.py "$@"
