#!/usr/bin/env python3
"""Refresh seeded ambulance GPS timestamps so a demo stays dispatchable.

V2 only dispatches ambulances whose latest position is at most
GPS_FRESHNESS_SECONDS old. A seed run takes long enough that some positions can
age out before you click through the UI, so run this before a manual demo.

Usage:
    python scripts/refresh_demo.py
    python scripts/refresh_demo.py --dsn postgresql://...
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")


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
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dsn", default=owner_dsn())
    args = parser.parse_args()

    with psycopg.connect(args.dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """UPDATE ambulance
                   SET last_ping_at = now(),
                       location_source = COALESCE(location_source, 'gps'),
                       location_accuracy_m = COALESCE(location_accuracy_m, 8.0)
                   WHERE status IN ('available','dispatched','on_scene','transporting')
                     AND COALESCE(location_source, 'gps') = 'gps'
                   RETURNING ambulance_id"""
            )
            count = len(cur.fetchall())
        conn.commit()

    print(f"Refreshed {count} ambulance positions.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
