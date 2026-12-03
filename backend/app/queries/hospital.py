"""Hospital staff queries: beds, inbound ambulances, reservations."""
from flask import current_app

from .. import db
from ..errors import ApiError
from . import iso, jsonable
from .incidents import ACTIVE
from . import routing

_INCOMING = """
SELECT a.assignment_id, a.status, a.dispatched_at, a.on_scene_at,
       a.transporting_at, a.arrived_at,
       a.hospital_eta_seconds, a.hospital_road_distance_m, a.hospital_prepared_at,
       i.incident_id, i.severity, i.status AS incident_status,
       it.name AS incident_type,
       am.reg_no AS ambulance_reg, am.last_ping_at,
       at.name AS ambulance_type,
       ST_X(am.last_location::geometry) AS _ambulance_lon,
       ST_Y(am.last_location::geometry) AS _ambulance_lat,
       ST_X(h.location::geometry) AS _hospital_lon,
       ST_Y(h.location::geometry) AS _hospital_lat,
       u.name AS crew_name
FROM assignment a
JOIN incident i ON i.incident_id = a.incident_id
JOIN incident_type it ON it.incident_type_id = i.incident_type_id
JOIN ambulance am ON am.ambulance_id = a.ambulance_id
JOIN ambulance_type at ON at.ambulance_type_id = am.ambulance_type_id
JOIN hospital h ON h.hospital_id = a.hospital_id
LEFT JOIN app_user u ON u.ambulance_id = am.ambulance_id
WHERE a.hospital_id = %s AND a.status IN """ + ACTIVE + """
ORDER BY a.dispatched_at DESC
"""


def require_hospital(user: dict) -> None:
    if user.get("hospital_id") is None:
        raise ApiError("FORBIDDEN", 403, "Your account is not linked to a hospital.")


def departments(user: dict) -> list[dict]:
    return db.fetchall(
        """
        SELECT d.dept_id, d.name, hd.total_beds, hd.available_beds,
               hd.total_beds - hd.available_beds AS occupied_beds
        FROM app_user u
        JOIN hospital_department hd ON hd.hospital_id = u.hospital_id
        JOIN department d ON d.dept_id = hd.dept_id
        WHERE u.user_id = %s ORDER BY d.name
        """,
        (user["user_id"],),
    )


def update_beds(hospital_id: int, dept_id: int, payload, user: dict) -> dict:
    rows = db.call_function(
        "update_bed_counts",
        hospital_id, dept_id, payload.total_beds, payload.available_beds, user["user_id"],
    )
    return rows[0]


def _incoming_eta(row: dict) -> tuple[int | None, float | None, bool]:
    """Live road ETA when possible, else stored snapshot, else straight-line."""
    routing_enabled = bool(current_app.config.get("ROUTING_ENABLED", True))
    amb_lon, amb_lat = row["_ambulance_lon"], row["_ambulance_lat"]
    hospital_lon, hospital_lat = row["_hospital_lon"], row["_hospital_lat"]

    if routing_enabled and None not in (amb_lon, amb_lat, hospital_lon, hospital_lat):
        live = routing.fetch_road_route(amb_lon, amb_lat, hospital_lon, hospital_lat)
        if live is not None and live.get("travel_time_s") is not None:
            return int(round(live["travel_time_s"])), live["distance_m"], False

    if row["hospital_eta_seconds"] is not None:
        return row["hospital_eta_seconds"], row["hospital_road_distance_m"], False

    if None not in (amb_lon, amb_lat, hospital_lon, hospital_lat):
        distance = routing.haversine_m(amb_lon, amb_lat, hospital_lon, hospital_lat)
        return int(round(distance / routing.FALLBACK_SPEED_MPS)), distance, True

    return None, None, True


def incoming(user: dict) -> list[dict]:
    rows = db.fetchall(_INCOMING, (user["hospital_id"],))
    result: list[dict] = []
    for row in rows:
        eta_seconds, road_distance_m, degraded = _incoming_eta(row)
        for key in ("_ambulance_lon", "_ambulance_lat", "_hospital_lon", "_hospital_lat"):
            row.pop(key, None)
        row["eta_seconds"] = eta_seconds
        row["road_distance_m"] = road_distance_m
        row["degraded"] = degraded
        row["hospital_prepared_at"] = iso(row["hospital_prepared_at"])
        row["last_ping_at"] = iso(row["last_ping_at"])
        result.append(jsonable(row))
    return result


def mark_hospital_ready(assignment_id: int, user: dict) -> dict:
    rows = db.call_function("mark_hospital_ready", assignment_id, user["user_id"])
    return jsonable(rows[0])


def confirm_arrival(assignment_id: int, user: dict) -> dict:
    rows = db.call_function("confirm_patient_arrival", assignment_id, user["user_id"])
    return rows[0]


def reservations(user: dict) -> list[dict]:
    return db.fetchall(
        """
        SELECT br.reservation_id, br.status, br.reserved_at, br.released_at,
               br.assignment_id, br.dept_id, d.name AS department,
               a.incident_id, a.hospital_id, i.severity, it.name AS incident_type
        FROM bed_reservation br
        JOIN department d ON d.dept_id = br.dept_id
        JOIN assignment a ON a.assignment_id = br.assignment_id
        JOIN incident i ON i.incident_id = a.incident_id
        JOIN incident_type it ON it.incident_type_id = i.incident_type_id
        WHERE br.hospital_id = %s ORDER BY br.reserved_at DESC LIMIT 200
        """,
        (user["hospital_id"],),
    )
