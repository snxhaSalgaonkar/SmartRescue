#!/usr/bin/env python3
"""Add demo capacity safely without truncating existing SmartRescue records.

Adds one Ponda hospital, five departments to the reference list, fills missing
hospital/department pairs, and adds 20 available ambulances within 8 km of
Ponda. Safe to rerun. Use --dry-run to preview the resulting counts.
"""
from __future__ import annotations

import argparse
import math
import os
import random
from pathlib import Path

import psycopg
import yaml
from argon2 import PasswordHasher
from dotenv import load_dotenv
from psycopg.rows import dict_row

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")
PONDA = (74.0124, 15.3991)
RADIUS_M = 8_000
NEW_DEPARTMENTS = ("Emergency Medicine", "Radiology", "Dialysis", "Neonatal Care", "Oncology")
HOSPITAL_NAME = "Goa Regional Hospital - Ponda East"
HOSPITAL_POINT = (74.0450, 15.4020)
AMBULANCE_COUNT = 20


def point_near_ponda(rng: random.Random) -> tuple[float, float]:
    radius = math.sqrt(rng.random()) * RADIUS_M
    angle = rng.uniform(0, math.tau)
    lat = PONDA[1] + radius * math.sin(angle) / 111_320
    lon = PONDA[0] + radius * math.cos(angle) / (111_320 * math.cos(math.radians(PONDA[1])))
    return lon, lat


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="roll back after calculating the resulting counts")
    args = parser.parse_args()
    cfg = yaml.safe_load((ROOT / "database/seed/seed_config.yaml").read_text(encoding="utf-8"))
    dsn = os.getenv(cfg["database"]["dsn_env"])
    if not dsn:
        raise SystemExit(f"Set {cfg['database']['dsn_env']} before running this script.")
    password_hash = PasswordHasher().hash(cfg["credentials"]["default_password"])
    rng = random.Random(42)

    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT hospital_id FROM hospital WHERE name = %s ORDER BY hospital_id LIMIT 1", (HOSPITAL_NAME,))
            row = cur.fetchone()
            if row:
                hospital_id = row["hospital_id"]
            else:
                cur.execute(
                    """INSERT INTO hospital (name, location)
                       VALUES (%s, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography)
                       RETURNING hospital_id""",
                    (HOSPITAL_NAME, *HOSPITAL_POINT),
                )
                hospital_id = cur.fetchone()["hospital_id"]

            cur.executemany(
                "INSERT INTO department (name) VALUES (%s) ON CONFLICT (name) DO NOTHING",
                [(name,) for name in NEW_DEPARTMENTS],
            )
            cur.execute("SELECT 1 FROM app_user WHERE role = 'hospital_staff' AND hospital_id = %s", (hospital_id,))
            if not cur.fetchone():
                cur.execute(
                    """INSERT INTO app_user (name, email, role, password_hash, is_active, hospital_id)
                       VALUES ('Ponda East Hospital Staff', 'staff.ponda@smartrescue.local',
                               'hospital_staff', %s, TRUE, %s)
                       ON CONFLICT (email) DO NOTHING""",
                    (password_hash, hospital_id),
                )
            cur.execute(
                """INSERT INTO hospital_department (hospital_id, dept_id, total_beds, available_beds)
                   SELECT h.hospital_id, d.dept_id, 30, 24
                   FROM hospital h CROSS JOIN department d
                   LEFT JOIN hospital_department hd
                     ON hd.hospital_id = h.hospital_id AND hd.dept_id = d.dept_id
                   WHERE hd.hospital_id IS NULL"""
            )

            cur.execute("SELECT ambulance_type_id, name FROM ambulance_type")
            type_ids = {row["name"]: row["ambulance_type_id"] for row in cur.fetchall()}
            if not {"BLS", "ALS", "ICU"}.issubset(type_ids):
                raise RuntimeError("Expected BLS, ALS, and ICU ambulance types before expansion.")

            for index in range(1, AMBULANCE_COUNT + 1):
                reg_no = f"GA-PONDA-{index:03d}"
                cur.execute("SELECT ambulance_id FROM ambulance WHERE reg_no = %s", (reg_no,))
                row = cur.fetchone()
                if row:
                    ambulance_id = row["ambulance_id"]
                else:
                    for _attempt in range(100):
                        lon, lat = point_near_ponda(rng)
                        cur.execute(
                            """SELECT zone_id FROM zone
                               WHERE ST_Covers(boundary::geometry, ST_SetSRID(ST_MakePoint(%s, %s), 4326))
                               ORDER BY zone_id LIMIT 1""",
                            (lon, lat),
                        )
                        zone = cur.fetchone()
                        if zone:
                            break
                    else:
                        raise RuntimeError("Could not place a Ponda vehicle inside a service zone.")
                    ambulance_type = ("BLS", "ALS", "BLS", "ICU")[(index - 1) % 4]
                    cur.execute(
                        """INSERT INTO ambulance
                           (reg_no, ambulance_type_id, home_zone_id, status, last_location, last_ping_at,
                            location_accuracy_m, location_source)
                           VALUES (%s, %s, %s, 'available',
                                   ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
                                   now(), 8.0, 'gps')
                           RETURNING ambulance_id""",
                        (reg_no, type_ids[ambulance_type], zone["zone_id"], lon, lat),
                    )
                    ambulance_id = cur.fetchone()["ambulance_id"]

                cur.execute("SELECT 1 FROM app_user WHERE ambulance_id = %s", (ambulance_id,))
                if not cur.fetchone():
                    email = f"crew.ponda{index:03d}@smartrescue.local"
                    cur.execute(
                        """INSERT INTO app_user (name, email, role, password_hash, is_active, ambulance_id)
                           VALUES (%s, %s, 'crew', %s, TRUE, %s)
                           ON CONFLICT (email) DO NOTHING""",
                        (f"Ponda Crew {index:03d}", email, password_hash, ambulance_id),
                    )

            cur.execute(
                """SELECT
                     (SELECT count(*) FROM ambulance) AS ambulances,
                     (SELECT count(*) FROM hospital) AS hospitals,
                     (SELECT count(*) FROM department) AS departments,
                     (SELECT count(*) FROM hospital_department) AS hospital_departments,
                     (SELECT count(*) FROM ambulance a
                       WHERE ST_DWithin(a.last_location,
                         ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography, 20000)) AS ambulances_within_20km
                   """,
                PONDA,
            )
            counts = cur.fetchone()
        if args.dry_run:
            conn.rollback()
            print("Dry run; changes rolled back.")
        else:
            conn.commit()
            print("Expansion committed; existing incidents and assignments were preserved.")
        print(counts)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
