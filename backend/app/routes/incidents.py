"""Dispatcher incident routes."""
from flask import Blueprint, current_app, request

from ..auth import current_user, role_required
from ..errors import ApiError
from ..queries import incidents as queries
from ..schemas import IncidentIn, parse
from . import ok

bp = Blueprint("incidents", __name__)


@bp.post("/incidents")
@role_required("dispatcher")
def create_incident():
    payload = parse(IncidentIn)
    return ok({"incident_id": queries.register(payload, current_user())}, 201)


@bp.get("/incidents")
@role_required("dispatcher", "admin")
def list_incidents():
    return ok(queries.list_incidents(request.args.get("status")))


@bp.get("/incidents/<int:incident_id>")
@role_required("dispatcher", "admin")
def get_incident(incident_id: int):
    return ok(queries.get_incident(incident_id))


@bp.get("/incidents/<int:incident_id>/ambulance-candidates")
@role_required("dispatcher")
def ambulance_candidates(incident_id: int):
    queries.get_incident(incident_id)
    return ok(queries.ambulance_candidates(incident_id))


@bp.get("/incidents/<int:incident_id>/hospital-recommendations")
@role_required("dispatcher")
def hospital_recommendations(incident_id: int):
    queries.get_incident(incident_id)
    return ok(queries.hospital_recommendations(incident_id))


@bp.post("/incidents/<int:incident_id>/dispatch")
@role_required("dispatcher")
def dispatch(incident_id: int):
    return ok(queries.dispatch(incident_id, current_user()))


@bp.get("/incidents/<int:incident_id>/tracking-link")
@role_required("dispatcher", "admin")
def tracking_link(incident_id: int):
    queries.get_incident(incident_id)
    return ok(queries.tracking_link(
        incident_id, current_app.config["TRACKING_TOKEN_TTL_HOURS"]
    ))


@bp.post("/incidents/<int:incident_id>/cancel")
@role_required("dispatcher")
def cancel(incident_id: int):
    body = request.get_json(silent=True) or {}
    reason = body.get("reason") if isinstance(body, dict) else None
    if reason is not None and (not isinstance(reason, str) or len(reason) > 500):
        raise ApiError("VALIDATION_ERROR", 422, "Reason must be text of at most 500 characters.")
    return ok(queries.cancel(incident_id, current_user(), reason))


@bp.get("/incidents/<int:incident_id>/timeline")
@role_required("dispatcher", "admin")
def timeline(incident_id: int):
    queries.get_incident(incident_id)
    return ok(queries.timeline(incident_id))
