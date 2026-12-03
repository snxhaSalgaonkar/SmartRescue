"""Crew queries and status/location/availability function calls."""
from datetime import datetime, timezone

from flask import current_app

from .. import db
from ..errors import ApiError
from . import iso, jsonable
from .incidents import ACTIVE
from . import routing

CURRENT_ASSIGNMENT = """
SELECT a.assignment_id, a.status, a.dispatched_at, a.on_scene_at, a.transporting_at, a.arrived_at,
       a.incident_id, a.hospital_id,
       a.road_distance_m, a.dispatch_eta_seconds,
       a.hospital_road_distance_m, a.hospital_eta_seconds, a.hospital_prepared_at,
       i.severity, i.status AS incident_status,
       ST_AsGeoJSON(i.location::geometry)::json AS incident_location,
       ST_X(i.location::geometry) AS incident_lon, ST_Y(i.location::geometry) AS incident_lat,
       it.name AS incident_type, z.name AS zone,
       h.name AS hospital_name,
       ST_X(h.location::geometry) AS hospital_lon, ST_Y(h.location::geometry) AS hospital_lat,
       am.reg_no, am.status AS ambulance_status,
       am.last_ping_at, am.location_source, am.location_accuracy_m,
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

_ROUTE_SELECT = """
SELECT a.assignment_id, a.status,
       ST_X(am.last_location::geometry) AS ambulance_lon,
       ST_Y(am.last_location::geometry) AS ambulance_lat,
       am.last_ping_at, am.location_accuracy_m AS accuracy_m, am.location_source,
       ST_X(i.location::geometry) AS scene_lon, ST_Y(i.location::geometry) AS scene_lat,
       ST_X(h.location::geometry) AS hospital_lon, ST_Y(h.location::geometry) AS hospital_lat
FROM assignment a
JOIN incident i ON i.incident_id = a.incident_id
JOIN ambulance am ON am.ambulance_id = a.ambulance_id
LEFT JOIN hospital h ON h.hospital_id = a.hospital_id
WHERE am.ambulance_id = %s AND a.status IN """ + ACTIVE + """
ORDER BY a.dispatched_at DESC LIMIT 1
"""


def current_assignment(user: dict) -> dict | None:
    row = db.fetchone(CURRENT_ASSIGNMENT, (user["ambulance_id"],))
    return jsonable(row) if row else None


def assignment_route(user: dict) -> dict | None:
    """Route/ETA for the crew's current leg, or None when there is no live leg."""
    row = db.fetchone(_ROUTE_SELECT, (user["ambulance_id"],))
    if not row or row["status"] == "arrived":
        return None

    target = "scene" if row["status"] in ("dispatched", "on_scene") else "hospital"
    if target == "scene":
        to_lon, to_lat = row["scene_lon"], row["scene_lat"]
    else:
        to_lon, to_lat = row["hospital_lon"], row["hospital_lat"]

    result = routing.route_between(
        row["ambulance_lon"], row["ambulance_lat"], to_lon, to_lat
    )

    now = datetime.now(timezone.utc)
    last_ping = row["last_ping_at"]
    age_seconds = None
    if last_ping is not None:
        if last_ping.tzinfo is None:
            last_ping = last_ping.replace(tzinfo=timezone.utc)
        age_seconds = max(0, int((now - last_ping).total_seconds()))

    return {
        "assignment_id": row["assignment_id"],
        "target": target,
        "eta_seconds": result["eta_seconds"],
        "road_distance_m": result["road_distance_m"],
        "rank_source": result["rank_source"],
        "route": result["route"],
        "degraded": result["degraded"],
        "as_of": iso(now),
        "last_ping_at": iso(last_ping),
        "accuracy_m": row["accuracy_m"],
        "location_source": row["location_source"],
        "gps_age_seconds": age_seconds,
        "gps_fresh": bool(
            age_seconds is not None
            and age_seconds <= current_app.config["GPS_FRESHNESS_SECONDS"]
        ),
    }


def update_status(assignment_id: int, status: str, user: dict) -> dict:
    rows = db.call_function("update_assignment_status", assignment_id, status, user["user_id"])
    return rows[0]


def update_location(payload, user: dict) -> dict:
    rows = db.call_function(
        "update_ambulance_location",
        user["ambulance_id"], payload.lon, payload.lat, user["user_id"],
        payload.accuracy_m, payload.source, payload.heading_deg, payload.speed_mps,
    )
    return jsonable(rows[0])


def set_availability(status: str, user: dict) -> dict:
    rows = db.call_function(
        "set_ambulance_availability", user["ambulance_id"], status, user["user_id"]
    )
    return rows[0]


def require_ambulance(user: dict) -> None:
    if user.get("ambulance_id") is None:
        raise ApiError("FORBIDDEN", 403, "Your account is not linked to an ambulance.")


def history(user: dict) -> list[dict]:
    rows = db.fetchall(
        """
        SELECT a.assignment_id, a.status, a.dispatched_at, a.on_scene_at,
               a.transporting_at, a.arrived_at, a.released_at,
               a.road_distance_m, a.dispatch_eta_seconds,
               a.hospital_road_distance_m, a.hospital_eta_seconds, a.hospital_prepared_at,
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
    return jsonable(rows)
