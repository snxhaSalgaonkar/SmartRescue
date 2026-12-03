"""Crew queries and status/location/availability function calls."""
from .. import db
from ..errors import ApiError
from .incidents import ACTIVE

CURRENT_ASSIGNMENT = """
SELECT a.assignment_id, a.status, a.dispatched_at, a.on_scene_at, a.transporting_at, a.arrived_at,
       a.incident_id, a.hospital_id,
       i.severity, i.status AS incident_status,
       ST_AsGeoJSON(i.location::geometry)::json AS incident_location,
       ST_X(i.location::geometry) AS incident_lon, ST_Y(i.location::geometry) AS incident_lat,
       it.name AS incident_type, z.name AS zone,
       h.name AS hospital_name,
       ST_X(h.location::geometry) AS hospital_lon, ST_Y(h.location::geometry) AS hospital_lat,
       am.reg_no, am.status AS ambulance_status,
       ST_X(am.last_location::geometry) AS ambulance_lon,
       ST_Y(am.last_location::geometry) AS ambulance_lat
FROM assignment a
JOIN incident i ON i.incident_id = a.incident_id
JOIN incident_type it ON it.incident_type_id = i.incident_type_id
JOIN zone z ON z.zone_id = i.zone_id
JOIN hospital h ON h.hospital_id = a.hospital_id
JOIN ambulance am ON am.ambulance_id = a.ambulance_id
WHERE am.ambulance_id = %s AND a.status IN """ + ACTIVE + """
ORDER BY a.dispatched_at DESC LIMIT 1
"""


def current_assignment(user: dict) -> dict | None:
    return db.fetchone(CURRENT_ASSIGNMENT, (user["ambulance_id"],))


def update_status(assignment_id: int, status: str, user: dict) -> dict:
    rows = db.call_function("update_assignment_status", assignment_id, status, user["user_id"])
    return rows[0]


def update_location(payload, user: dict) -> dict:
    rows = db.call_function(
        "update_ambulance_location",
        user["ambulance_id"], payload.lon, payload.lat, user["user_id"],
    )
    return rows[0]


def set_availability(status: str, user: dict) -> dict:
    rows = db.call_function(
        "set_ambulance_availability", user["ambulance_id"], status, user["user_id"]
    )
    return rows[0]


def require_ambulance(user: dict) -> None:
    if user.get("ambulance_id") is None:
        raise ApiError("FORBIDDEN", 403, "Your account is not linked to an ambulance.")


def history(user: dict) -> list[dict]:
    return db.fetchall(
        """
        SELECT a.assignment_id, a.status, a.dispatched_at, a.on_scene_at,
               a.transporting_at, a.arrived_at, a.released_at,
               a.incident_id, i.severity, it.name AS incident_type,
               z.name AS zone, h.name AS hospital_name
        FROM assignment a
        JOIN incident i ON i.incident_id = a.incident_id
        JOIN incident_type it ON it.incident_type_id = i.incident_type_id
        JOIN zone z ON z.zone_id = i.zone_id
        JOIN hospital h ON h.hospital_id = a.hospital_id
        WHERE a.ambulance_id = %s
        ORDER BY a.dispatched_at DESC LIMIT 100
        """,
        (user["ambulance_id"],),
    )
