#!/usr/bin/env python3
"""Executable concurrency proof for ``dispatch_ambulance``.

The script:

1. creates ONE fresh ``reported`` incident,
2. opens TWO independent database connections in TWO threads,
3. releases both threads through a barrier so they call
   ``dispatch_ambulance(incident_id, dispatcher_id)`` at the same time,
4. asserts that exactly one call succeeded and the other failed with SR004 (or
   a serialisation/deadlock SQLSTATE),
5. asserts that the incident has exactly one active assignment, and
6. cancels the incident and removes the test rows afterwards.

Connection string: ``OWNER_DATABASE_URL`` (preferred) or ``DATABASE_URL``.

Usage (WSL with the prepared venv):
    OWNER_DATABASE_URL='postgresql://smartrescue_owner:...@localhost:5432/smartrescue' \
        /root/srvenv/bin/python database/tests/concurrency/parallel_dispatch_test.py

Prints ``PASS: ...`` and exits 0 on success, ``FAIL: ...`` and exits 1
otherwise.
"""
from __future__ import annotations

import os
import sys
import threading

try:
    import psycopg
except ImportError as exc:  # pragma: no cover - environment problem
    print(f"FAIL: psycopg is not importable ({exc}).")
    sys.exit(1)

ACTIVE_STATUSES = ("dispatched", "on_scene", "transporting", "arrived")
ACCEPTABLE_CONFLICTS = {
    "SR004",  # incident not dispatchable / already has an active assignment
    "40001",  # serialization_failure
    "40P01",  # deadlock_detected
}


def die(message: str) -> None:
    print(f"FAIL: {message}")
    sys.exit(1)


def create_incident(dsn: str) -> tuple[int, int]:
    """Return (incident_id, highest_existing_log_id) for a fresh incident."""
    with psycopg.connect(dsn, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT COALESCE(max(log_id), 0) FROM status_log")
            baseline_log_id: int = cur.fetchone()[0]

            # V2 excludes positions older than 60 s.
            cur.execute("UPDATE ambulance SET last_ping_at = now() "
                        "WHERE status = 'available' AND last_location IS NOT NULL")

            cur.execute("SELECT count(*) FROM ambulance "
                        "WHERE status = 'available' AND last_location IS NOT NULL")
            if cur.fetchone()[0] < 1:
                die("no available ambulance with a location in the database")

            cur.execute(
                """SELECT z.zone_id,
                          ST_X(ST_PointOnSurface(z.boundary::geometry)),
                          ST_Y(ST_PointOnSurface(z.boundary::geometry))
                     FROM zone z ORDER BY z.zone_id LIMIT 1"""
            )
            zone_id, lon, lat = cur.fetchone()

            cur.execute(
                """SELECT it.incident_type_id
                     FROM incident_type it
                    WHERE it.name = 'Chest pain'
                    ORDER BY it.incident_type_id LIMIT 1"""
            )
            row = cur.fetchone()
            if row is None:
                cur.execute("SELECT incident_type_id FROM incident_type "
                            "ORDER BY incident_type_id LIMIT 1")
                row = cur.fetchone()
            type_id = row[0]

            cur.execute(
                """SELECT count(*)
                     FROM hospital_department hd
                     JOIN hospital h ON h.hospital_id = hd.hospital_id
                    WHERE hd.dept_id = (SELECT required_dept_id FROM incident_type
                                         WHERE incident_type_id = %s)
                      AND hd.available_beds > 0 AND h.is_active""",
                (type_id,),
            )
            if cur.fetchone()[0] < 1:
                die("no hospital has a free bed for the selected incident type")

            cur.execute(
                """INSERT INTO incident
                        (location, zone_id, incident_type_id, severity, reported_at, status)
                   VALUES (ST_SetSRID(ST_MakePoint(%s, %s), 4326)::GEOGRAPHY,
                           %s, %s, 3, now(), 'reported')
                   RETURNING incident_id""",
                (lon, lat, zone_id, type_id),
            )
            incident_id: int = cur.fetchone()[0]
    return incident_id, baseline_log_id


def cleanup(dsn: str, incident_id: int, baseline_log_id: int) -> str:
    """Cancel the incident and delete only the rows created by this test."""
    try:
        with psycopg.connect(dsn) as conn:  # one transaction, committed on exit
            with conn.cursor() as cur:
                cur.execute("SAVEPOINT sp_cancel")
                try:
                    cur.execute(
                        "SELECT cancel_incident(%s, 2, 'parallel dispatch test cleanup')",
                        (incident_id,),
                    )
                except psycopg.Error:
                    cur.execute("ROLLBACK TO SAVEPOINT sp_cancel")
                    cur.execute("RELEASE SAVEPOINT sp_cancel")

                cur.execute(
                    """SELECT array_agg(assignment_id), array_agg(DISTINCT ambulance_id)
                         FROM assignment WHERE incident_id = %s""",
                    (incident_id,),
                )
                assignment_ids, ambulance_ids = cur.fetchone()

                # status_log is append-only, so suspend the immutability trigger
                # for the duration of this single, rolled-back-on-failure txn.
                cur.execute("ALTER TABLE status_log DISABLE TRIGGER trg_status_log_immutable")
                cur.execute(
                    """DELETE FROM status_log
                        WHERE log_id > %s
                          AND (   (entity_type = 'incident'   AND entity_id = %s)
                               OR (entity_type = 'assignment' AND entity_id = ANY(%s))
                               OR (entity_type = 'ambulance'  AND entity_id = ANY(%s)) )""",
                    (
                        baseline_log_id,
                        incident_id,
                        assignment_ids or [],
                        ambulance_ids or [],
                    ),
                )
                cur.execute("ALTER TABLE status_log ENABLE TRIGGER trg_status_log_immutable")

                cur.execute(
                    """DELETE FROM bed_reservation
                        WHERE assignment_id IN
                              (SELECT assignment_id FROM assignment WHERE incident_id = %s)""",
                    (incident_id,),
                )
                cur.execute("DELETE FROM assignment WHERE incident_id = %s", (incident_id,))
                cur.execute("DELETE FROM incident WHERE incident_id = %s", (incident_id,))
        return "cleanup complete"
    except Exception as exc:  # pragma: no cover - best-effort cleanup
        return f"cleanup WARNING: {exc}"


def main() -> int:
    dsn = os.getenv("OWNER_DATABASE_URL") or os.getenv("DATABASE_URL")
    if not dsn:
        die("set OWNER_DATABASE_URL (or DATABASE_URL) before running this test")

    incident_id, baseline_log_id = create_incident(dsn)
    print(f"created reported incident {incident_id}")

    barrier = threading.Barrier(2, timeout=30)
    results: dict[str, tuple[str, object | None, str | None]] = {}

    def worker(name: str, dispatcher_id: int) -> None:
        try:
            with psycopg.connect(dsn, autocommit=True) as conn:
                with conn.cursor() as cur:
                    barrier.wait()
                    cur.execute(
                        "SELECT assignment_id FROM dispatch_ambulance(%s, %s)",
                        (incident_id, dispatcher_id),
                    )
                    row = cur.fetchone()
                    results[name] = ("success", row[0] if row else None, None)
        except psycopg.Error as exc:
            results[name] = ("error", None, exc.sqlstate)
        except Exception as exc:  # barrier timeout, connection failure, ...
            results[name] = ("error", None, type(exc).__name__)

    threads = [
        threading.Thread(target=worker, args=("A", 2), name="dispatcher-A"),
        threading.Thread(target=worker, args=("B", 3), name="dispatcher-B"),
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    winners = [name for name, r in results.items() if r[0] == "success"]
    conflicts = [
        (name, r[2]) for name, r in results.items()
        if r[0] == "error" and r[2] in ACCEPTABLE_CONFLICTS
    ]

    try:
        if len(winners) != 1 or len(conflicts) != 1:
            detail = ", ".join(f"{n}:{r}" for n, r in sorted(results.items()))
            die(f"expected exactly one success and one conflict; got [{detail}]")

        with psycopg.connect(dsn, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT count(*) FROM assignment WHERE incident_id = %s "
                    "AND status = ANY(%s)",
                    (incident_id, list(ACTIVE_STATUSES)),
                )
                active = cur.fetchone()[0]
                cur.execute("SELECT status FROM incident WHERE incident_id = %s", (incident_id,))
                incident_status = cur.fetchone()[0]

        if active != 1 or incident_status != "dispatched":
            die(f"expected 1 active assignment and status 'dispatched'; "
                f"got {active} and '{incident_status}'")

        print(
            f"PASS: incident {incident_id} - winner={winners[0]}, "
            f"conflict={conflicts[0][0]}/{conflicts[0][1]}, "
            f"active_assignments={active}."
        )
        return 0
    finally:
        result = cleanup(dsn, incident_id, baseline_log_id)
        print(result + ".")


if __name__ == "__main__":
    raise SystemExit(main())
