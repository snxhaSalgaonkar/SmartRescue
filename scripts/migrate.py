#!/usr/bin/env python3
"""Apply database/migrations/*.sql in numeric order, tracking them in schema_migrations.

Usage:
    python scripts/migrate.py [--force]

Requires OWNER_DATABASE_URL (or POSTGRES_* variables) and APP_DB_PASSWORD in the
environment/.env. The owner role owns the schema and the SECURITY DEFINER functions.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import sys
from pathlib import Path

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "database" / "migrations"


def owner_dsn() -> str:
    dsn = os.getenv("OWNER_DATABASE_URL")
    if dsn:
        return dsn
    host = os.getenv("POSTGRES_HOST", "localhost")
    port = os.getenv("POSTGRES_PORT", "5432")
    db = os.getenv("POSTGRES_DB", "smartrescue")
    user = os.getenv("POSTGRES_USER", "smartrescue_owner")
    password = os.getenv("POSTGRES_PASSWORD", "")
    return f"postgresql://{user}:{password}@{host}:{port}/{db}"


def main() -> int:
    load_dotenv(ROOT / ".env")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="re-apply already recorded migrations")
    args = parser.parse_args()

    files = sorted(p for p in MIGRATIONS.glob("[0-9]*.sql") if p.is_file())
    if not files:
        print("No migration files found.", file=sys.stderr)
        return 1

    app_password = os.getenv("APP_DB_PASSWORD", "")
    print(f"connecting to {owner_dsn().split('@')[-1]}")
    with psycopg.connect(owner_dsn(), autocommit=True) as conn:
        with conn.cursor() as cur:
            for path in files:
                name = path.name
                checksum = hashlib.sha256(path.read_bytes()).hexdigest()
                cur.execute("SELECT to_regclass('public.schema_migrations')")
                ledger_exists = cur.fetchone()[0] is not None
                if ledger_exists and not args.force:
                    cur.execute("SELECT 1 FROM schema_migrations WHERE filename = %s", (name,))
                    if cur.fetchone():
                        print(f"skip   {name}")
                        continue

                sql = path.read_text(encoding="utf-8")
                print(f"apply  {name}")
                try:
                    cur.execute("SELECT set_config('app.app_password', %s, false)", (app_password,))
                    cur.execute(sql)
                except Exception as exc:
                    print(f"FAILED {name}: {exc}", file=sys.stderr)
                    return 1
                if ledger_exists:
                    cur.execute(
                        """INSERT INTO schema_migrations (filename, checksum)
                           VALUES (%s, %s)
                           ON CONFLICT (filename) DO UPDATE
                           SET applied_at = now(), checksum = EXCLUDED.checksum""",
                        (name, checksum),
                    )
    print("Migrations complete.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
