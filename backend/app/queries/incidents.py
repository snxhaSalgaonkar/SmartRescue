"""Dispatcher incident queries: reads plus the dispatch/cancel function calls."""
from .. import db
from ..errors import ApiError

ACTIVE = "('dispatched','on_scene','transporting','arrived')"

_DETAIL_SELECT = """
SELECT i.incident_id, i.reported_at, i.severity, i.status, i.zone_id, i.incident_type_id,
       i.reported_by, i.closed_at,
       ST_AsGeoJSON(i.location::geometry)::json AS location,
       ST_X(i.location::geometry) AS lon, ST_Y(i.location::geometry) AS lat,
       it.name AS incident_type_name, it.required_dept_id, it.min_ambulance_type_id,
       z.name AS zone_name,
       a.assignment_id, a.status AS assignment_status, a.dispatched_at, a.on_scene_at,
       a.transporting_at, a.arrived_at, a.released_at, a.hospital_id, a.ambulance_id,
       am.reg_no AS ambulance_reg, am.status AS ambulance_status, at.name AS ambulance_type,
       h.name AS hospital_name,
       d.name AS required_dept_name
FROM incident i
JOIN incident_type it ON it.incident_type_id = i.incident_type_id
JOIN department d ON d.dept_id = it.required_dept_id
JOIN ambulance_type at ON at.ambulance_type_id = it.min_ambulance_type_id
JOIN zone z ON z.zone_id = i.zone_id
LEFT JOIN assignment a ON a.incident_id = i.incident_id AND a.status IN """ + ACTIVE + """
LEFT JOIN ambulance am ON am.ambulance_id = a.ambulance_id
LEFT JOIN hospital h ON h.hospital_id = a.hospital_id
"""


def register(payload, user: dict) -> int:
    rows = db.call_function(
        "register_incident",
        payload.lon, payload.lat, payload.incident_type_id,
        payload.severity, user["user_id"], payload.zone_id,
    )
    return rows[0]["register_incident"]


def list_incidents(status: str | None) -> list[dict]:
    if status == "active":
        where, params = "WHERE i.status NOT IN ('closed','cancelled')", ()
    elif status:
        where, params = "WHERE i.status = %s", (status,)
    else:
        where, params = "", ()
    return db.fetchall(
        _DETAIL_SELECT + where + " ORDER BY i.reported_at DESC LIMIT 500", params
    )


def get_incident(incident_id: int) -> dict:
    row = db.fetchone(_DETAIL_SELECT + " WHERE i.incident_id = %s", (incident_id,))
    if not row:
        raise ApiError("NOT_FOUND", 404, "Incident not found.")
    return row


def ambulance_candidates(incident_id: int) -> list[dict]:
    return db.call_function("find_nearest_ambulances", incident_id, 8, 3)


def hospital_recommendations(incident_id: int) -> list[dict]:
    return db.call_function("recommend_hospitals", incident_id, 8, 0.7, 0.3)


def dispatch(incident_id: int, user: dict) -> dict:
    rows = db.call_function("dispatch_ambulance", incident_id, user["user_id"])
    return rows[0]


def cancel(incident_id: int, user: dict, reason: str | None) -> dict:
    rows = db.call_function("cancel_incident", incident_id, user["user_id"], reason)
    return rows[0]


def timeline(incident_id: int) -> list[dict]:
    return db.call_function("incident_timeline", incident_id)


def map_incidents() -> list[dict]:
    return db.fetchall(
        """
        SELECT i.incident_id, i.status, i.severity, i.reported_at,
               ST_X(i.location::geometry) AS lon, ST_Y(i.location::geometry) AS lat,
               it.name AS incident_type, z.name AS zone
        FROM incident i
        JOIN incident_type it ON it.incident_type_id = i.incident_type_id
        JOIN zone z ON z.zone_id = i.zone_id
        WHERE i.status NOT IN ('closed','cancelled')
        ORDER BY i.reported_at DESC LIMIT 500
        """
    )


def map_ambulances() -> list[dict]:
    return db.fetchall(
        """
        SELECT a.ambulance_id, a.reg_no, a.status, at.name AS ambulance_type,
               ST_X(a.last_location::geometry) AS lon, ST_Y(a.last_location::geometry) AS lat,
               z.name AS zone, a.last_ping_at
        FROM ambulance a
        JOIN ambulance_type at ON at.ambulance_type_id = a.ambulance_type_id
        JOIN zone z ON z.zone_id = a.home_zone_id
        WHERE a.last_location IS NOT NULL
        ORDER BY a.ambulance_id LIMIT 1000
        """
    )


def map_hospitals() -> list[dict]:
    return db.fetchall(
        """
        SELECT h.hospital_id, h.name,
               ST_X(h.location::geometry) AS lon, ST_Y(h.location::geometry) AS lat,
               COALESCE(SUM(hd.available_beds), 0)::int AS available_beds,
               COALESCE(SUM(hd.total_beds), 0)::int AS total_beds
        FROM hospital h
        LEFT JOIN hospital_department hd ON hd.hospital_id = h.hospital_id
        WHERE h.is_active
        GROUP BY h.hospital_id, h.name
        ORDER BY h.name
        """
    )
