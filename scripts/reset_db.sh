#!/usr/bin/env bash
# DANGEROUS: destroy and rebuild the entire local SmartRescue database schema.
#
# Drops schema public CASCADE (extensions, tables, functions, views, triggers,
# grants -- everything), recreates it, re-applies all migrations, then reseeds.
# All existing data is lost.  Intended for local development only.
#
# Usage:
#   bash scripts/reset_db.sh                 # prompts for confirmation
#   FORCE=1 bash scripts/reset_db.sh         # skip the prompt
#   PYTHON=/root/srvenv/bin/python FORCE=1 bash scripts/reset_db.sh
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

if [ "${FORCE:-0}" != "1" ]; then
    echo "WARNING: this will DROP SCHEMA public CASCADE on ${OWNER_DATABASE_URL##*@}." >&2
    echo "All tables, functions, triggers, grants and data will be destroyed." >&2
    echo "The schema will then be recreated, migrated and reseeded." >&2
    read -r -p "Type RESET to continue (anything else aborts): " answer
    if [ "$answer" != "RESET" ]; then
        echo "Aborted; database untouched."
        exit 1
    fi
fi

echo "Dropping and recreating schema public on ${OWNER_DATABASE_URL##*@} ..."
"$PYTHON_BIN" - <<'PY'
import os
import psycopg

dsn = os.environ["OWNER_DATABASE_URL"]
with psycopg.connect(dsn, autocommit=True) as conn:
    with conn.cursor() as cur:
        cur.execute("DROP SCHEMA public CASCADE")
        cur.execute("CREATE SCHEMA public AUTHORIZATION CURRENT_USER")
print("Schema public recreated.")
PY

echo "Applying migrations ..."
"$PYTHON_BIN" scripts/migrate.py

echo "Seeding ..."
bash "$ROOT/scripts/seed.sh"

echo "reset_db.sh complete."
