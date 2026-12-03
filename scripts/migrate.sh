#!/usr/bin/env bash
# Apply all numbered SQL migrations in order (wrapper around migrate.py so
# the same ledger/validation logic is used locally and in Docker).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a
# .env may have CRLF line endings on Windows; strip CR before sourcing in bash.
# shellcheck disable=SC1091
if [ -f .env ]; then
    source <(tr -d '\r' < .env)
fi
set +a
PYTHON_BIN="${PYTHON:-python}"
exec "$PYTHON_BIN" scripts/migrate.py "$@"
