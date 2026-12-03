"""Reference data reads shared by all roles."""
from .. import db

INCIDENT_TYPES = """
SELECT it.incident_type_id, it.name,
       it.required_dept_id, d.name AS required_dept_name,
       it.min_ambulance_type_id, at.name AS min_ambulance_type, at.level AS min_level
FROM incident_type it
JOIN department d ON d.dept_id = it.required_dept_id
JOIN ambulance_type at ON at.ambulance_type_id = it.min_ambulance_type_id
ORDER BY it.name
"""

ZONES = """
SELECT z.zone_id, z.name, z.parent_zone_id,
       ST_AsGeoJSON(z.boundary)::json AS boundary
FROM zone z ORDER BY z.name
"""

AMBULANCE_TYPES = "SELECT ambulance_type_id, name, level FROM ambulance_type ORDER BY level"

DEPARTMENTS = "SELECT dept_id, name FROM department ORDER BY name"


def incident_types() -> list[dict]:
    return db.fetchall(INCIDENT_TYPES)


def zones() -> list[dict]:
    return db.fetchall(ZONES)


def ambulance_types() -> list[dict]:
    return db.fetchall(AMBULANCE_TYPES)


def departments() -> list[dict]:
    return db.fetchall(DEPARTMENTS)
