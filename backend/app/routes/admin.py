"""Admin master-data, analytics and audit routes."""
from types import SimpleNamespace

from flask import Blueprint, request

from ..auth import current_user, hash_password, role_required
from ..errors import ApiError
from ..queries import admin as queries
from ..schemas import (
    AmbulanceIn, AmbulancePatchIn, DepartmentIn, HospitalDepartmentIn,
    HospitalIn, HospitalPatchIn, IncidentTypeIn, IncidentTypePatchIn,
    NeighbourIn, UserIn, UserPatchIn, ZoneIn, ZonePatchIn, parse,
)
from . import ok

bp = Blueprint("admin", __name__)


def _int_arg(name: str, default: int) -> int:
    raw = request.args.get(name)
    if raw in (None, ""):
        return default
    try:
        return int(raw)
    except ValueError:
        raise ApiError("VALIDATION_ERROR", 422, f"{name} must be an integer.")


def _float_arg(name: str, default: float) -> float:
    raw = request.args.get(name)
    if raw in (None, ""):
        return default
    try:
        return float(raw)
    except ValueError:
        raise ApiError("VALIDATION_ERROR", 422, f"{name} must be a number.")


# ---- Users -----------------------------------------------------------------
@bp.get("/admin/users")
@role_required("admin")
def users():
    return ok(queries.users())


@bp.post("/admin/users")
@role_required("admin")
def create_user():
    payload = parse(UserIn)
    return ok(queries.create_user(payload, hash_password(payload.password)), 201)


@bp.patch("/admin/users/<int:user_id>")
@role_required("admin")
def patch_user(user_id: int):
    payload = parse(UserPatchIn)
    data = payload.model_dump(exclude_unset=True)
    if "password" in data:
        payload = payload.model_copy(update={"password": hash_password(data["password"])})
    return ok(queries.patch_user(user_id, payload))


# ---- Ambulances ------------------------------------------------------------
@bp.get("/admin/ambulances")
@role_required("admin")
def ambulances():
    return ok(queries.ambulances())


@bp.post("/admin/ambulances")
@role_required("admin")
def create_ambulance():
    return ok(queries.create_ambulance(parse(AmbulanceIn)), 201)


@bp.patch("/admin/ambulances/<int:ambulance_id>")
@role_required("admin")
def patch_ambulance(ambulance_id: int):
    return ok(queries.patch_ambulance(ambulance_id, parse(AmbulancePatchIn)))


# ---- Hospitals -------------------------------------------------------------
@bp.get("/admin/hospitals")
@role_required("admin")
def hospitals():
    return ok(queries.hospitals())


@bp.post("/admin/hospitals")
@role_required("admin")
def create_hospital():
    return ok(queries.create_hospital(parse(HospitalIn)), 201)


@bp.patch("/admin/hospitals/<int:hospital_id>")
@role_required("admin")
def patch_hospital(hospital_id: int):
    return ok(queries.patch_hospital(hospital_id, parse(HospitalPatchIn)))


@bp.get("/admin/departments")
@role_required("admin")
def departments():
    return ok(queries.departments())


@bp.post("/admin/departments")
@role_required("admin")
def create_department():
    return ok(queries.create_department(parse(DepartmentIn)), 201)


@bp.get("/admin/hospitals/<int:hospital_id>/departments")
@role_required("admin")
def hospital_departments(hospital_id: int):
    return ok(queries.hospital_departments(hospital_id))


@bp.put("/admin/hospitals/<int:hospital_id>/departments")
@role_required("admin")
def set_hospital_department(hospital_id: int):
    return ok(queries.set_hospital_department(hospital_id, parse(HospitalDepartmentIn)))


# ---- Zones -----------------------------------------------------------------
@bp.get("/admin/zones")
@role_required("admin")
def zones():
    return ok(queries.zones())


@bp.post("/admin/zones")
@role_required("admin")
def create_zone():
    return ok(queries.create_zone(parse(ZoneIn)), 201)


@bp.patch("/admin/zones/<int:zone_id>")
@role_required("admin")
def patch_zone(zone_id: int):
    return ok(queries.patch_zone(zone_id, parse(ZonePatchIn)))


@bp.post("/admin/zones/<int:zone_id>/neighbours")
@role_required("admin")
def add_neighbour(zone_id: int):
    payload = parse(NeighbourIn)
    if payload.zone_id != zone_id:
        raise ApiError("VALIDATION_ERROR", 422, "zone_id in the body must match the URL.")
    queries.add_neighbour(payload, current_user())
    return ok({"success": True})


@bp.delete("/admin/zones/<int:zone_id>/neighbours/<int:neighbour_id>")
@role_required("admin")
def remove_neighbour(zone_id: int, neighbour_id: int):
    payload = SimpleNamespace(zone_id=zone_id, neighbour_id=neighbour_id)
    queries.remove_neighbour(payload, current_user())
    return ok({"success": True})


# ---- Incident types --------------------------------------------------------
@bp.get("/admin/incident-types")
@role_required("admin")
def incident_types():
    return ok(queries.incident_types())


@bp.post("/admin/incident-types")
@role_required("admin")
def create_incident_type():
    return ok(queries.create_incident_type(parse(IncidentTypeIn)), 201)


@bp.patch("/admin/incident-types/<int:type_id>")
@role_required("admin")
def patch_incident_type(type_id: int):
    return ok(queries.patch_incident_type(type_id, parse(IncidentTypePatchIn)))


# ---- Analytics -------------------------------------------------------------
@bp.get("/admin/analytics/response-times")
@role_required("admin")
def response_times():
    return ok(queries.response_times())


@bp.get("/admin/analytics/hospital-load")
@role_required("admin")
def hospital_load():
    return ok(queries.hospital_load())


@bp.get("/admin/analytics/hotspots")
@role_required("admin")
def hotspots():
    return ok(queries.hotspots(
        _int_arg("days", 30), _float_arg("eps_m", 1000),
        _int_arg("min_points", 3), _int_arg("utm_srid", 32643),
    ))


@bp.get("/admin/analytics/utilisation")
@role_required("admin")
def utilisation():
    return ok(queries.utilisation())


# ---- Audit -----------------------------------------------------------------
@bp.get("/admin/audit")
@role_required("admin")
def audit():
    filters = {
        "incident_id": request.args.get("incident_id", type=int),
        "ambulance_id": request.args.get("ambulance_id", type=int),
        "assignment_id": request.args.get("assignment_id", type=int),
        "user_id": request.args.get("user_id", type=int),
        "from": request.args.get("from"),
        "to": request.args.get("to"),
    }
    return ok(queries.audit(filters))
