#!/usr/bin/env python3
"""Generate the synthetic SmartRescue benchmark dataset.

Usage:
    python database/seed/generate_seed.py [--config database/seed/seed_config.yaml]

The dataset is deterministic (random_seed), fictional, and large enough for the
indexed nearest-ambulance benchmark: 50k+ incidents, 500 ambulances, 30 hospitals.
Audit rows are generated directly while the logging triggers are disabled, then
the triggers are re-enabled.
"""
from __future__ import annotations

import argparse
import math
import os
import random
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path

import psycopg
import yaml
from argon2 import PasswordHasher
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CONFIG = Path(__file__).with_name("seed_config.yaml")

# Load the git-ignored .env directly so shell quoting/line endings cannot break
# the owner DSN. Explicit environment variables still take precedence.
load_dotenv(ROOT / ".env")


def wkt_point(lon: float, lat: float) -> str:
    return f"SRID=4326;POINT({lon:.7f} {lat:.7f})"


def wkt_rect(x1: float, y1: float, x2: float, y2: float) -> str:
    return (
        f"SRID=4326;POLYGON(({x1:.7f} {y1:.7f},{x2:.7f} {y1:.7f},"
        f"{x2:.7f} {y2:.7f},{x1:.7f} {y2:.7f},{x1:.7f} {y1:.7f}))"
    )


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    args = parser.parse_args()
    cfg = yaml.safe_load(args.config.read_text(encoding="utf-8"))
    random.seed(int(cfg["random_seed"]))

    area, grid, counts = cfg["area"], cfg["grid"], cfg["counts"]
    dsn = os.getenv(cfg["database"]["dsn_env"])
    if not dsn:
        raise SystemExit(f"Set {cfg['database']['dsn_env']} before seeding.")

    password_hash = PasswordHasher().hash(cfg["credentials"]["default_password"])
    now = datetime.now(timezone.utc)
    logs: list[tuple] = []

    def add_log(entity_type, entity_id, old, new, at):
        logs.append((entity_type, entity_id, old, new, at.isoformat()))

    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            print("resetting tables ...")
            cur.execute(
                """TRUNCATE TABLE status_log, bed_reservation, assignment, incident,
                   app_user, ambulance, hospital_department, hospital, zone_neighbour,
                   zone, incident_type, department, ambulance_type
                   RESTART IDENTITY CASCADE"""
            )
            cur.execute("ALTER TABLE incident DISABLE TRIGGER trg_log_incident")
            cur.execute("ALTER TABLE ambulance DISABLE TRIGGER trg_log_ambulance")
            cur.execute("ALTER TABLE assignment DISABLE TRIGGER trg_log_assignment")
            cur.execute("ALTER TABLE status_log DISABLE TRIGGER trg_validate_log_entity")

            cur.execute((ROOT / "database/seed/01_reference_data.sql").read_text(encoding="utf-8"))
            cur.execute("SELECT ambulance_type_id, name, level FROM ambulance_type")
            amb_types = {r[1]: r[0] for r in cur.fetchall()}
            cur.execute("SELECT dept_id, name FROM department")
            depts = {r[1]: r[0] for r in cur.fetchall()}
            cur.execute("SELECT incident_type_id, required_dept_id FROM incident_type")
            incident_type_dept = {r[0]: r[1] for r in cur.fetchall()}
            type_ids = list(incident_type_dept)
            dept_ids = list(depts.values())

            # ---- Zones ------------------------------------------------------
            print("seeding zones ...")
            lon_step = (area["max_lon"] - area["min_lon"]) / grid["cols"]
            lat_step = (area["max_lat"] - area["min_lat"]) / grid["rows"]
            zone_boxes = []
            zone_ids = []
            for r in range(grid["rows"]):
                for c in range(grid["cols"]):
                    x1 = area["min_lon"] + c * lon_step
                    x2 = x1 + lon_step
                    y1 = area["min_lat"] + r * lat_step
                    y2 = y1 + lat_step
                    parent = zone_ids[c] if r > 0 else None  # row 0 is the parent row
                    cur.execute(
                        """INSERT INTO zone (name, boundary, parent_zone_id)
                           VALUES (%s, %s::geography, %s) RETURNING zone_id""",
                        (f"Zone-{r + 1}-{c + 1}", wkt_rect(x1, y1, x2, y2), parent),
                    )
                    zone_ids.append(cur.fetchone()[0])
                    zone_boxes.append((x1, y1, x2, y2))
            for r in range(grid["rows"]):
                for c in range(grid["cols"]):
                    idx = r * grid["cols"] + c
                    if c + 1 < grid["cols"]:
                        cur.execute(
                            "INSERT INTO zone_neighbour (zone_id, neighbour_zone_id) VALUES (%s, %s)",
                            (zone_ids[idx], zone_ids[idx + 1]),
                        )
                    if r + 1 < grid["rows"]:
                        cur.execute(
                            "INSERT INTO zone_neighbour (zone_id, neighbour_zone_id) VALUES (%s, %s)",
                            (zone_ids[idx], zone_ids[idx + grid["cols"]]),
                        )

            def random_point():
                # Keep demo markers near real Goa towns instead of scattering
                # them into the Arabian Sea within a broad rectangular bbox.
                cx, cy = random.choice(area["town_centers"])
                lon = clamp(random.gauss(cx, 0.008), area["min_lon"], area["max_lon"])
                lat = clamp(random.gauss(cy, 0.008), area["min_lat"], area["max_lat"])
                z = next((i for i, (x1, y1, x2, y2) in enumerate(zone_boxes)
                          if x1 <= lon <= x2 and y1 <= lat <= y2), 0)
                return lon, lat, z

            def ponda_point():
                # Keep the dedicated Ponda fleet within 20 km and inside a zone.
                radius_m = math.sqrt(random.random()) * 8000
                angle = random.uniform(0, math.tau)
                lat = 15.3991 + (radius_m * math.sin(angle)) / 111_320
                lon = 74.0124 + (radius_m * math.cos(angle)) / (111_320 * math.cos(math.radians(15.3991)))
                z = next((i for i, (x1, y1, x2, y2) in enumerate(zone_boxes)
                          if x1 <= lon <= x2 and y1 <= lat <= y2), None)
                if z is None:
                    raise ValueError("Generated Ponda ambulance position is outside the service zones")
                return lon, lat, z

            # ---- Hospitals and bed counts ----------------------------------
            print("seeding hospitals ...")
            hospital_ids = []
            hospital_locations = {}
            town_names = [
                "Mapusa", "Panaji", "Ponda", "Vasco da Gama", "Margao",
                "Verna", "Loutolim", "Nuvem", "Mardol", "Madkai", "Ponda East",
            ]
            for h in range(counts["hospitals"]):
                lon, lat = area["town_centers"][h]
                cur.execute(
                    "INSERT INTO hospital (name, location) VALUES (%s, %s::geography) RETURNING hospital_id",
                    (f"Goa Regional Hospital - {town_names[h]}", wkt_point(lon, lat)),
                )
                hospital_id = cur.fetchone()[0]
                hospital_ids.append(hospital_id)
                hospital_locations[hospital_id] = (lon, lat)
            bed_rows = []
            for h, hospital_id in enumerate(hospital_ids, start=1):
                # Every department is present at every hospital. Every bed
                # pool starts with at least one free synthetic bed.
                for dept_id in sorted(dept_ids):
                    total = random.randint(20, 120)
                    bed_rows.append((hospital_id, dept_id, total, random.randint(1, total)))
            cur.executemany(
                """INSERT INTO hospital_department (hospital_id, dept_id, total_beds, available_beds)
                   VALUES (%s, %s, %s, %s)""",
                bed_rows,
            )
            hospitals_by_dept = {dept_id: [] for dept_id in dept_ids}
            for hospital_id, dept_id, _total, _available in bed_rows:
                hospitals_by_dept[dept_id].append(hospital_id)

            # ---- Ambulances -------------------------------------------------
            print("seeding ambulances ...")
            ambulance_rows = []
            ponda_start = counts["ambulances"] - counts.get("ponda_ambulances", 0) + 1
            for a in range(1, counts["ambulances"] + 1):
                is_pond = a >= ponda_start
                lon, lat, z = ponda_point() if is_pond else random_point()
                roll = random.random()
                if is_pond:
                    status = "available"
                elif a == 1 and counts["active_incidents"] >= 1:
                    status = "dispatched"
                elif a == 2 and counts["active_incidents"] >= 2:
                    status = "on_scene"
                elif a == 3 and counts["active_incidents"] >= 3:
                    status = "transporting"
                elif roll < counts["available_fraction"]:
                    status = "available"
                elif roll < 0.78:
                    status = "out_of_service"
                elif roll < 0.89:
                    status = "dispatched"
                elif roll < 0.96:
                    status = "on_scene"
                else:
                    status = "transporting"
                if a >= 23:
                    t = ["BLS", "ALS", "ICU"][(a - 23) % 3]
                else:
                    t = (
                        "ICU" if a in (15, 18, 21)
                        else random.choices(["BLS", "ALS", "ICU"], weights=[60, 30, 10])[0]
                    )
                ambulance_rows.append((
                    f"GA-01-AB-{a:04d}", amb_types[t], zone_ids[z], status,
                    wkt_point(lon, lat),
                    now - timedelta(seconds=random.randint(0, 50)),
                    round(random.uniform(4.0, 25.0), 1), "gps",
                ))
            cur.executemany(
                """INSERT INTO ambulance
                   (reg_no, ambulance_type_id, home_zone_id, status, last_location,
                    last_ping_at, location_accuracy_m, location_source)
                   VALUES (%s, %s, %s, %s, %s::geography, %s, %s, %s)""",
                ambulance_rows,
            )
            ambulance_ids = list(range(1, counts["ambulances"] + 1))

            # ---- Users ------------------------------------------------------
            print("seeding users ...")
            user_rows = [("System Admin", "admin@smartrescue.local", None, "admin", True, None, None)]
            for i in range(1, 2):
                user_rows.append((f"Dispatcher {i}", f"dispatcher{i}@smartrescue.local", None,
                                  "dispatcher", True, None, None))
            for aid in range(1, min(counts["crew_ambulances"], counts["ambulances"]) + 1):
                user_rows.append((f"Crew {aid}", f"crew{aid}@smartrescue.local", None,
                                  "crew", True, None, aid))
            for h, hospital_id in enumerate(hospital_ids, start=1):
                user_rows.append((f"Staff {h}", f"staff{h}@smartrescue.local", None,
                                  "hospital_staff", True, hospital_id, None))
            cur.executemany(
                """INSERT INTO app_user
                   (name, email, phone, role, password_hash, is_active, hospital_id, ambulance_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                [(n, e, p, r, password_hash, active, hid, aid)
                 for n, e, p, r, active, hid, aid in user_rows],
            )
            dispatcher_ids = [2]

            # ---- Incidents --------------------------------------------------
            print(f"seeding {counts['historical_incidents']:,} historical incidents ...")
            hour_weights = [1, 1, 1, 1, 2, 4, 7, 9, 8, 6, 5, 5,
                            6, 5, 5, 6, 8, 9, 7, 5, 4, 3, 2, 1]
            hotspots = [(random.uniform(area["min_lon"], area["max_lon"]),
                         random.uniform(area["min_lat"], area["max_lat"])) for _ in range(8)]

            def make_incident(reported_at: datetime, status: str):
                if random.random() < 0.65:
                    cx, cy = random.choice(hotspots)
                    lon = clamp(random.gauss(cx, 0.012), area["min_lon"], area["max_lon"])
                    lat = clamp(random.gauss(cy, 0.010), area["min_lat"], area["max_lat"])
                    # find the zone that contains this point (rectangles are disjoint)
                    z = next((i for i, (x1, y1, x2, y2) in enumerate(zone_boxes)
                              if x1 <= lon <= x2 and y1 <= lat <= y2), random.randrange(len(zone_boxes)))
                else:
                    lon, lat, z = random_point()
                severity = random.choices([1, 2, 3, 4, 5], weights=[10, 15, 35, 25, 15])[0]
                return (reported_at, wkt_point(lon, lat), zone_ids[z],
                        random.choice(type_ids), severity, status)

            incident_rows = []
            for _ in range(counts["historical_incidents"]):
                day = random.randint(1, 30)
                hour = random.choices(range(24), weights=hour_weights)[0]
                reported_at = now - timedelta(days=day, hours=hour % 24,
                                              minutes=random.randint(0, 59))
                incident_rows.append(make_incident(reported_at, "closed"))
            cur.executemany(
                """INSERT INTO incident
                   (incident_id, reported_at, location, zone_id, incident_type_id, severity, status, reported_by, closed_at)
                   OVERRIDING SYSTEM VALUE
                   VALUES (%s, %s, %s::geography, %s, %s, %s, %s, %s, %s)""",
                [(i + 1, r[0], r[1], r[2], r[3], r[4], r[5],
                  random.choice(dispatcher_ids), r[0] + timedelta(minutes=45))[:9]
                 for i, r in enumerate(incident_rows)],
            )
            historical_end = counts["historical_incidents"]

            reported_rows = []
            reported_tokens: list[tuple[int, str]] = []
            for i in range(counts["reported_incidents"]):
                reported_at = now - timedelta(minutes=random.randint(1, 120))
                reported_rows.append(make_incident(reported_at, "reported"))
                reported_tokens.append((historical_end + i + 1, secrets.token_hex(24)))
            cur.executemany(
                """INSERT INTO incident
                   (incident_id, reported_at, location, zone_id, incident_type_id, severity,
                    status, reported_by, tracking_token)
                   OVERRIDING SYSTEM VALUE
                   VALUES (%s, %s, %s::geography, %s, %s, %s, %s, %s, %s)""",
                [(historical_end + i + 1, r[0], r[1], r[2], r[3], r[4], r[5],
                  random.choice(dispatcher_ids), reported_tokens[i][1])
                 for i, r in enumerate(reported_rows)],
            )
            active_start = historical_end + counts["reported_incidents"] + 1

            # Active demo incidents use types whose department exists at hospitals 1-3.
            cardiac_type = next(t for t, d in incident_type_dept.items() if d == depts["Cardiology"])
            active_specs = [
                ("dispatched", "dispatched", 1, hospital_ids[0]),
                ("in_progress", "on_scene", 2, hospital_ids[1]),
                ("in_progress", "arrived", 3, hospital_ids[2]),
            ][:counts["active_incidents"]]
            active_assignments = []
            active_tokens: list[tuple[int, str]] = []
            for j, (incident_status, assignment_status, ambulance_id, hospital_id) in enumerate(active_specs):
                incident_id = active_start + j
                reported_at = now - timedelta(minutes=25 - j * 5)
                lon, lat, z = random_point()
                # En-route demo vehicle starts a few km from the scene.
                start_lon = clamp(lon + random.uniform(-0.025, 0.025),
                                  area["min_lon"], area["max_lon"])
                start_lat = clamp(lat + random.uniform(-0.020, 0.020),
                                  area["min_lat"], area["max_lat"])
                token = secrets.token_hex(24)
                active_tokens.append((incident_id, token))
                cur.execute(
                    """INSERT INTO incident
                       (incident_id, reported_at, location, zone_id, incident_type_id,
                        severity, status, reported_by, tracking_token)
                       OVERRIDING SYSTEM VALUE
                       VALUES (%s, %s, %s::geography, %s, %s, %s, %s, %s, %s)""",
                    (incident_id, reported_at, wkt_point(lon, lat), zone_ids[z],
                     cardiac_type, 4, incident_status, dispatcher_ids[0], token),
                )
                dispatched_at = reported_at + timedelta(minutes=4)
                on_scene_at = dispatched_at + timedelta(minutes=8) if j >= 1 else None
                transporting_at = on_scene_at + timedelta(minutes=6) if j >= 2 else None
                arrived_at = transporting_at + timedelta(minutes=12) if j >= 2 else None
                cur.execute(
                    """INSERT INTO assignment
                       (assignment_id, incident_id, ambulance_id, hospital_id, assigned_by,
                        dispatched_at, on_scene_at, transporting_at, arrived_at, status)
                       OVERRIDING SYSTEM VALUE
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING assignment_id""",
                    (900000 + j, incident_id, ambulance_id, hospital_id, dispatcher_ids[0],
                     dispatched_at, on_scene_at, transporting_at, arrived_at, assignment_status),
                )
                aid = cur.fetchone()[0]
                active_assignments.append((aid, incident_id, ambulance_id, hospital_id,
                                           dispatched_at, on_scene_at, transporting_at, arrived_at,
                                           assignment_status))

                # Snapshot the planned road time and route for this assignment.
                cur.execute(
                    """UPDATE assignment a
                       SET road_distance_m = r.distance_m,
                           dispatch_eta_seconds = ROUND(r.travel_time_s)::INTEGER,
                           dispatch_route_geom = r.route_geom,
                           hospital_road_distance_m = hr.distance_m,
                           hospital_eta_seconds = ROUND(hr.travel_time_s)::INTEGER,
                           hospital_prepared_at = CASE WHEN %s THEN now() ELSE NULL END
                       FROM incident i, hospital h,
                            LATERAL fn_road_route(
                                ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography, i.location) r,
                            LATERAL fn_road_route(i.location, h.location) hr
                       WHERE a.assignment_id = %s
                         AND i.incident_id = a.incident_id
                         AND h.hospital_id = a.hospital_id""",
                    (assignment_status == "arrived", start_lon, start_lat, aid),
                )

                # Put the live marker where the scenario says the crew is.
                if j == 1:
                    live_lon, live_lat = lon, lat
                elif j == 2:
                    live_lon, live_lat = hospital_locations[hospital_id]
                else:
                    live_lon, live_lat = start_lon, start_lat
                cur.execute(
                    """UPDATE ambulance
                       SET last_location = ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
                           last_ping_at = now(), location_source = 'gps',
                           location_accuracy_m = 8.0
                       WHERE ambulance_id = %s""",
                    (live_lon, live_lat, ambulance_id),
                )

                cur.execute(
                    """INSERT INTO bed_reservation (assignment_id, hospital_id, dept_id, status, reserved_at)
                       VALUES (%s, %s, %s, 'reserved', %s)""",
                    (aid, hospital_id, depts["Cardiology"], dispatched_at),
                )
                cur.execute(
                    """UPDATE hospital_department
                       SET available_beds = available_beds - 1
                       WHERE hospital_id = %s AND dept_id = %s AND available_beds > 0""",
                    (hospital_id, depts["Cardiology"]),
                )
                add_log("incident", incident_id, None, "reported", reported_at)
                add_log("incident", incident_id, "reported", "dispatched", dispatched_at)
                if j >= 1:
                    add_log("incident", incident_id, "dispatched", "in_progress", on_scene_at)
                add_log("assignment", aid, None, "dispatched", dispatched_at)
                add_log("ambulance", ambulance_id, "available", "dispatched", dispatched_at)
                if j >= 1:
                    add_log("assignment", aid, "dispatched", "on_scene", on_scene_at)
                    add_log("ambulance", ambulance_id, "dispatched", "on_scene", on_scene_at)
                if j >= 2:
                    add_log("assignment", aid, "on_scene", "transporting", transporting_at)
                    add_log("ambulance", ambulance_id, "on_scene", "transporting", transporting_at)
                    add_log("assignment", aid, "transporting", "arrived", arrived_at)

            # ---- Historical assignments and reservations -------------------
            print("seeding assignments ...")
            assignment_rows = []
            reservation_rows = []
            for i, (reported_at, _loc, _zone, type_id, severity, _status) in enumerate(incident_rows):
                if random.random() > counts["dispatched_fraction"]:
                    add_log("incident", i + 1, None, "reported", reported_at)
                    add_log("incident", i + 1, "reported", "closed", reported_at + timedelta(minutes=30))
                    continue
                assignment_id = len(assignment_rows) + 1
                ambulance_id = random.choice(ambulance_ids)
                dept_id = incident_type_dept[type_id]
                hospital_id = random.choice(hospitals_by_dept[dept_id])
                dispatched_at = reported_at + timedelta(minutes=random.randint(3, 25),
                                                        seconds=random.randint(0, 59))
                on_scene_at = dispatched_at + timedelta(minutes=random.randint(3, 18))
                transporting_at = on_scene_at + timedelta(minutes=random.randint(4, 14))
                arrived_at = transporting_at + timedelta(minutes=random.randint(6, 25))
                released_at = arrived_at + timedelta(minutes=random.randint(3, 40))
                assignment_rows.append((
                    assignment_id, i + 1, ambulance_id, hospital_id, random.choice(dispatcher_ids),
                    dispatched_at, on_scene_at, transporting_at, arrived_at, released_at, "completed",
                ))
                reservation_rows.append((assignment_id, hospital_id, dept_id,
                                         "released", dispatched_at, arrived_at))

                add_log("incident", i + 1, None, "reported", reported_at)
                add_log("incident", i + 1, "reported", "dispatched", dispatched_at)
                add_log("incident", i + 1, "dispatched", "in_progress", on_scene_at)
                add_log("incident", i + 1, "in_progress", "closed", released_at)
                add_log("assignment", assignment_id, None, "dispatched", dispatched_at)
                add_log("assignment", assignment_id, "dispatched", "on_scene", on_scene_at)
                add_log("assignment", assignment_id, "on_scene", "transporting", transporting_at)
                add_log("assignment", assignment_id, "transporting", "arrived", arrived_at)
                add_log("assignment", assignment_id, "arrived", "completed", released_at)
                add_log("ambulance", ambulance_id, "available", "dispatched", dispatched_at)
                add_log("ambulance", ambulance_id, "dispatched", "on_scene", on_scene_at)
                add_log("ambulance", ambulance_id, "on_scene", "transporting", transporting_at)
                add_log("ambulance", ambulance_id, "transporting", "available", released_at)

            # Batch insert assignments with chunking to keep parameter counts sane.
            def batched(rows, size=2000):
                for i in range(0, len(rows), size):
                    yield rows[i:i + size]

            for chunk in batched(assignment_rows):
                cur.executemany(
                    """INSERT INTO assignment
                       (assignment_id, incident_id, ambulance_id, hospital_id, assigned_by,
                        dispatched_at, on_scene_at, transporting_at, arrived_at, released_at, status)
                       OVERRIDING SYSTEM VALUE VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                    chunk,
                )
            for chunk in batched(reservation_rows):
                cur.executemany(
                    """INSERT INTO bed_reservation
                       (assignment_id, hospital_id, dept_id, status, reserved_at, released_at)
                       VALUES (%s, %s, %s, %s, %s, %s)""",
                    chunk,
                )
            for j in range(counts["reported_incidents"]):
                incident_id = historical_end + j + 1
                at = incident_rows[0][0] if incident_rows else now
                add_log("incident", incident_id, None, "reported", now - timedelta(minutes=120 - j))

            # Fix identity sequences so new operational rows get fresh ids.
            for table, column, last in (
                ("incident", "incident_id", active_start + len(active_specs) - 1),
                ("assignment", "assignment_id", max(900000 + len(active_specs) - 1,
                                                    len(assignment_rows))),
            ):
                cur.execute(
                    "SELECT setval(pg_get_serial_sequence(%s, %s), %s)",
                    (table, column, last),
                )

            # ---- Audit log (COPY for speed) ---------------------------------
            print(f"seeding {len(logs):,} status_log rows ...")
            with cur.copy(
                """COPY status_log (entity_type, entity_id, old_status, new_status, changed_at, changed_by)
                   FROM STDIN"""
            ) as copy:
                for entity_type, entity_id, old, new, at in logs:
                    copy.write_row((entity_type, entity_id, old, new, at, None))

            cur.execute("ALTER TABLE incident ENABLE TRIGGER trg_log_incident")
            cur.execute("ALTER TABLE ambulance ENABLE TRIGGER trg_log_ambulance")
            cur.execute("ALTER TABLE assignment ENABLE TRIGGER trg_log_assignment")
            cur.execute("ALTER TABLE status_log ENABLE TRIGGER trg_validate_log_entity")

            # Seeding 50k incidents can take longer than the 60 s freshness window,
            # so stamp operational ambulances once more at the end.
            cur.execute(
                """UPDATE ambulance
                   SET last_ping_at = now(),
                       location_source = COALESCE(location_source, 'gps'),
                       location_accuracy_m = COALESCE(location_accuracy_m, 10.0)
                   WHERE status IN ('available','dispatched','on_scene','transporting')"""
            )

            for table in ("incident", "assignment", "status_log", "ambulance", "bed_reservation"):
                cur.execute(f"ANALYZE {table}")
            cur.execute("SELECT COUNT(*) FROM incident")
            incidents = cur.fetchone()[0]
            cur.execute("SELECT COUNT(*) FROM ambulance")
            ambulances = cur.fetchone()[0]
            cur.execute("SELECT COUNT(*) FROM hospital")
            hospitals = cur.fetchone()[0]
            cur.execute("SELECT COUNT(*) FROM status_log")
            status_logs = cur.fetchone()[0]
        conn.commit()

    print(f"Seed complete: {incidents:,} incidents, {ambulances} ambulances, "
          f"{hospitals} hospitals, {status_logs:,} audit rows.")
    print(f"Demo password for all seeded accounts: {cfg['credentials']['default_password']}")
    print("Demo public tracking links:")
    for incident_id, token in (active_tokens + reported_tokens[:2]):
        print(f"  incident #{incident_id}: /track/{token}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
