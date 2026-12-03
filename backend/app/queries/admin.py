"""Admin master-data CRUD, analytics views and audit queries."""
from __future__ import annotations

import json
from datetime import datetime, timezone

from .. import db
from ..errors import ApiError

# ---- Users -----------------------------------------------------------------
_USERS = """
SELECT u.user_id, u.name, u.email, u.phone, u.role, u.is_active,
       u.hospital_id, h.name AS hospital_name,
       u.ambulance_id, a.reg_no AS ambulance_reg, u.created_at
FROM app_user u
LEFT JOIN hospital h ON h.hospital_id = u.hospital_id
LEFT JOIN ambulance a ON a.ambulance_id = u.ambulance_id
ORDER BY u.user_id
"""


def users() -> list[dict]:
    return db.fetchall(_USERS)


def _user_links(payload) -> tuple[int | None, int | None]:
    hospital_id = payload.hospital_id if payload.role == "hospital_staff" else None
    ambulance_id = payload.ambulance_id if payload.role == "crew" else None
    if payload.role == "hospital_staff" and hospital_id is None:
        raise ApiError("VALIDATION_ERROR", 422, "Hospital staff need a hospital.")
    if payload.role == "crew" and ambulance_id is None:
        raise ApiError("VALIDATION_ERROR", 422, "Crew need an ambulance.")
    return hospital_id, ambulance_id


def create_user(payload, password_hash: str) -> dict:
    hospital_id, ambulance_id = _user_links(payload)
    return db.execute_returning(
        """INSERT INTO app_user
           (name, email, phone, role, password_hash, is_active, hospital_id, ambulance_id)
           VALUES (%s, %s, %s, %s, %s, TRUE, %s, %s)
           RETURNING user_id, name, email, role, is_active""",
        (payload.name, payload.email, payload.phone, payload.role,
         password_hash, hospital_id, ambulance_id),
    )


def patch_user(user_id: int, payload) -> dict:
    row = db.fetchone("SELECT * FROM app_user WHERE user_id = %s", (user_id,))
    if not row:
        raise ApiError("NOT_FOUND", 404, "User not found.")
    data = payload.model_dump(exclude_unset=True)
    if "password" in data:
        row["password_hash"] = data.pop("password")
    if "hospital_id" in data and row["role"] != "hospital_staff":
        data.pop("hospital_id")
    if "ambulance_id" in data and row["role"] != "crew":
        data.pop("ambulance_id")
    for key in ("name", "phone", "is_active", "hospital_id", "ambulance_id"):
        if key in data:
            row[key] = data[key]
    updated = db.execute_returning(
        """UPDATE app_user SET name=%s, phone=%s, is_active=%s, password_hash=%s,
           hospital_id=%s, ambulance_id=%s WHERE user_id=%s
           RETURNING user_id, name, email, role, is_active""",
        (row["name"], row["phone"], row["is_active"], row["password_hash"],
         row["hospital_id"], row["ambulance_id"], user_id),
    )
    if not updated:
        raise ApiError("NOT_FOUND", 404, "User not found.")
    return updated


# ---- Ambulances ------------------------------------------------------------
_AMBULANCES = """
SELECT a.ambulance_id, a.reg_no, a.status, a.last_ping_at,
       at.name AS ambulance_type, at.level, z.zone_id AS home_zone_id, z.name AS home_zone,
       ST_X(a.last_location::geometry) AS lon, ST_Y(a.last_location::geometry) AS lat,
       u.name AS crew_name
FROM ambulance a
JOIN ambulance_type at ON at.ambulance_type_id = a.ambulance_type_id
JOIN zone z ON z.zone_id = a.home_zone_id
LEFT JOIN app_user u ON u.ambulance_id = a.ambulance_id
ORDER BY a.ambulance_id
"""


def ambulances() -> list[dict]:
    return db.fetchall(_AMBULANCES)


def create_ambulance(payload) -> dict:
    has_location = payload.lon is not None and payload.lat is not None
    location = (
        f"SRID=4326;POINT({payload.lon} {payload.lat})" if has_location else None
    )
    # A new available ambulance must be dispatchable immediately: a location
    # without a fresh ping would be filtered out by the 60 s freshness rule.
    return db.execute_returning(
        """INSERT INTO ambulance
              (reg_no, ambulance_type_id, home_zone_id, status, last_location,
               last_ping_at, location_source, location_accuracy_m)
           VALUES (%s, %s, %s, %s, %s::geography, %s, %s, %s)
           RETURNING ambulance_id, reg_no, status""",
        (
            payload.reg_no, payload.ambulance_type_id, payload.home_zone_id, payload.status,
            location,
            datetime.now(timezone.utc) if has_location else None,
            "manual" if has_location else None,
            25.0 if has_location else None,
        ),
    )


def patch_ambulance(ambulance_id: int, payload) -> dict:
    row = db.fetchone("SELECT * FROM ambulance WHERE ambulance_id = %s", (ambulance_id,))
    if not row:
        raise ApiError("NOT_FOUND", 404, "Ambulance not found.")
    for key, value in payload.model_dump(exclude_unset=True).items():
        row[key] = value
    updated = db.execute_returning(
        """UPDATE ambulance SET reg_no=%s, ambulance_type_id=%s, home_zone_id=%s, status=%s
           WHERE ambulance_id=%s RETURNING ambulance_id, reg_no, status""",
        (row["reg_no"], row["ambulance_type_id"], row["home_zone_id"], row["status"], ambulance_id),
    )
    if not updated:
        raise ApiError("NOT_FOUND", 404, "Ambulance not found.")
    return updated


# ---- Hospitals and departments --------------------------------------------
def hospitals() -> list[dict]:
    return db.fetchall(
        """
        SELECT h.hospital_id, h.name, h.is_active,
               ST_X(h.location::geometry) AS lon, ST_Y(h.location::geometry) AS lat,
               COALESCE(SUM(hd.total_beds), 0)::int AS total_beds,
               COALESCE(SUM(hd.available_beds), 0)::int AS available_beds
        FROM hospital h LEFT JOIN hospital_department hd ON hd.hospital_id = h.hospital_id
        GROUP BY h.hospital_id, h.name, h.is_active, h.location ORDER BY h.name
        """
    )


def create_hospital(payload) -> dict:
    return db.execute_returning(
        """INSERT INTO hospital (name, location, is_active)
           VALUES (%s, %s::geography, %s) RETURNING hospital_id, name, is_active""",
        (payload.name, f"SRID=4326;POINT({payload.lon} {payload.lat})", payload.is_active),
    )


def patch_hospital(hospital_id: int, payload) -> dict:
    row = db.fetchone("SELECT * FROM hospital WHERE hospital_id = %s", (hospital_id,))
    if not row:
        raise ApiError("NOT_FOUND", 404, "Hospital not found.")
    data = payload.model_dump(exclude_unset=True)
    name = data.get("name", row["name"])
    is_active = data.get("is_active", row["is_active"])
    updated = db.execute_returning(
        "UPDATE hospital SET name=%s, is_active=%s WHERE hospital_id=%s RETURNING hospital_id, name, is_active",
        (name, is_active, hospital_id),
    )
    if not updated:
        raise ApiError("NOT_FOUND", 404, "Hospital not found.")
    return updated


def departments() -> list[dict]:
    return db.fetchall("SELECT dept_id, name FROM department ORDER BY name")


def create_department(payload) -> dict:
    return db.execute_returning(
        "INSERT INTO department (name) VALUES (%s) RETURNING dept_id, name", (payload.name,)
    )


def hospital_departments(hospital_id: int) -> list[dict]:
    return db.fetchall(
        """SELECT d.dept_id, d.name, hd.total_beds, hd.available_beds
           FROM hospital_department hd JOIN department d ON d.dept_id = hd.dept_id
           WHERE hd.hospital_id = %s ORDER BY d.name""",
        (hospital_id,),
    )


def set_hospital_department(hospital_id: int, payload) -> dict:
    return db.execute_returning(
        """INSERT INTO hospital_department (hospital_id, dept_id, total_beds, available_beds)
           VALUES (%s, %s, %s, %s)
           ON CONFLICT (hospital_id, dept_id) DO UPDATE
           SET total_beds = EXCLUDED.total_beds, available_beds = EXCLUDED.available_beds
           RETURNING hospital_id, dept_id, total_beds, available_beds""",
        (hospital_id, payload.dept_id, payload.total_beds, payload.available_beds),
    )


# ---- Zones and incident types ---------------------------------------------
def zones() -> list[dict]:
    return db.fetchall(
        """SELECT z.zone_id, z.name, z.parent_zone_id, p.name AS parent_name,
                  ST_AsGeoJSON(z.boundary)::json AS boundary
           FROM zone z LEFT JOIN zone p ON p.zone_id = z.parent_zone_id ORDER BY z.name"""
    )


def create_zone(payload) -> dict:
    return db.execute_returning(
        """INSERT INTO zone (name, boundary, parent_zone_id)
           VALUES (%s, ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)::geography, %s)
           RETURNING zone_id, name, parent_zone_id""",
        (payload.name, json.dumps(payload.boundary), payload.parent_zone_id),
    )


def patch_zone(zone_id: int, payload) -> dict:
    row = db.fetchone("SELECT * FROM zone WHERE zone_id = %s", (zone_id,))
    if not row:
        raise ApiError("NOT_FOUND", 404, "Zone not found.")
    data = payload.model_dump(exclude_unset=True)
    name = data.get("name", row["name"])
    parent = data.get("parent_zone_id", row["parent_zone_id"])
    if "boundary" in data:
        db.execute(
            """UPDATE zone SET name=%s, parent_zone_id=%s,
               boundary=ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)::geography WHERE zone_id=%s""",
            (name, parent, json.dumps(data["boundary"]), zone_id),
        )
    else:
        db.execute(
            "UPDATE zone SET name=%s, parent_zone_id=%s WHERE zone_id=%s",
            (name, parent, zone_id),
        )
    return db.fetchone("SELECT zone_id, name, parent_zone_id FROM zone WHERE zone_id = %s", (zone_id,))


def add_neighbour(payload, user: dict) -> None:
    db.call_function(
        "add_zone_neighbour", payload.zone_id, payload.neighbour_id, user["user_id"]
    )


def remove_neighbour(payload, user: dict) -> None:
    db.call_function(
        "remove_zone_neighbour", payload.zone_id, payload.neighbour_id, user["user_id"]
    )


def incident_types() -> list[dict]:
    from .reference import incident_types as read_types
    return read_types()


def create_incident_type(payload) -> dict:
    return db.execute_returning(
        """INSERT INTO incident_type (name, required_dept_id, min_ambulance_type_id)
           VALUES (%s, %s, %s) RETURNING incident_type_id, name, required_dept_id, min_ambulance_type_id""",
        (payload.name, payload.required_dept_id, payload.min_ambulance_type_id),
    )


def patch_incident_type(type_id: int, payload) -> dict:
    row = db.fetchone("SELECT * FROM incident_type WHERE incident_type_id = %s", (type_id,))
    if not row:
        raise ApiError("NOT_FOUND", 404, "Incident type not found.")
    data = payload.model_dump(exclude_unset=True)
    updated = db.execute_returning(
        """UPDATE incident_type SET name=%s, required_dept_id=%s, min_ambulance_type_id=%s
           WHERE incident_type_id=%s
           RETURNING incident_type_id, name, required_dept_id, min_ambulance_type_id""",
        (data.get("name", row["name"]),
         data.get("required_dept_id", row["required_dept_id"]),
         data.get("min_ambulance_type_id", row["min_ambulance_type_id"]),
         type_id),
    )
    if not updated:
        raise ApiError("NOT_FOUND", 404, "Incident type not found.")
    return updated


# ---- Analytics and audit ---------------------------------------------------
def response_times() -> list[dict]:
    return db.fetchall("SELECT * FROM v_response_time_percentiles ORDER BY zone, hour_of_day")


def hospital_load() -> list[dict]:
    return db.fetchall("SELECT * FROM v_hospital_load ORDER BY load_rank, name")


def hotspots(days: int, eps: float, min_points: int, srid: int) -> list[dict]:
    return db.call_function("incident_hotspots", days, eps, min_points, srid)


def utilisation() -> list[dict]:
    return db.fetchall("SELECT * FROM v_ambulance_utilisation ORDER BY utilisation_pct DESC")


def audit(filters: dict) -> list[dict]:
    conditions: list[str] = []
    params: list = []
    if filters.get("incident_id"):
        conditions.append(
            """(sl.entity_type='incident' AND sl.entity_id=%s
                OR sl.entity_type='assignment' AND sl.entity_id IN
                   (SELECT assignment_id FROM assignment WHERE incident_id=%s)
                OR sl.entity_type='ambulance' AND sl.entity_id IN
                   (SELECT ambulance_id FROM assignment WHERE incident_id=%s))"""
        )
        params += [filters["incident_id"]] * 3
    if filters.get("ambulance_id"):
        conditions.append(
            """(sl.entity_type='ambulance' AND sl.entity_id=%s
                OR sl.entity_type='assignment' AND sl.entity_id IN
                   (SELECT assignment_id FROM assignment WHERE ambulance_id=%s))"""
        )
        params += [filters["ambulance_id"]] * 2
    if filters.get("assignment_id"):
        conditions.append("sl.entity_type='assignment' AND sl.entity_id=%s")
        params.append(filters["assignment_id"])
    if filters.get("user_id"):
        conditions.append("sl.changed_by=%s")
        params.append(filters["user_id"])
    if filters.get("from"):
        conditions.append("sl.changed_at >= %s::timestamptz")
        params.append(filters["from"])
    if filters.get("to"):
        conditions.append("sl.changed_at <= %s::timestamptz")
        params.append(filters["to"])
    where = "WHERE " + " AND ".join(conditions) if conditions else ""
    return db.fetchall(
        f"""SELECT sl.log_id, sl.entity_type, sl.entity_id, sl.old_status, sl.new_status,
                   sl.changed_at, sl.changed_by, u.name AS changed_by_name
            FROM status_log sl LEFT JOIN app_user u ON u.user_id = sl.changed_by
            {where} ORDER BY sl.changed_at DESC, sl.log_id DESC LIMIT 500""",
        tuple(params),
    )
