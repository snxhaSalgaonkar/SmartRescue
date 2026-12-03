"""Hospital staff queries: beds, inbound ambulances, reservations."""
from .. import db
from ..errors import ApiError
from .incidents import ACTIVE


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


def incoming(user: dict) -> list[dict]:
    return db.fetchall(
        """
        SELECT a.assignment_id, a.status, a.dispatched_at, a.on_scene_at,
               a.transporting_at, a.arrived_at,
               i.incident_id, i.severity, i.status AS incident_status,
               it.name AS incident_type,
               am.reg_no AS ambulance_reg, at.name AS ambulance_type,
               u.name AS crew_name
        FROM assignment a
        JOIN incident i ON i.incident_id = a.incident_id
        JOIN incident_type it ON it.incident_type_id = i.incident_type_id
        JOIN ambulance am ON am.ambulance_id = a.ambulance_id
        JOIN ambulance_type at ON at.ambulance_type_id = am.ambulance_type_id
        LEFT JOIN app_user u ON u.ambulance_id = am.ambulance_id
        WHERE a.hospital_id = %s AND a.status IN """ + ACTIVE + """
        ORDER BY a.dispatched_at DESC
        """,
        (user["hospital_id"],),
    )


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
