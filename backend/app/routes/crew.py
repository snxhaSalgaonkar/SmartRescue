"""Ambulance crew routes."""
from flask import Blueprint

from ..auth import current_user, role_required
from ..queries import crew as queries
from ..schemas import AssignmentStatusIn, AvailabilityIn, LocationIn, parse
from . import ok

bp = Blueprint("crew", __name__)


@bp.get("/crew/assignment")
@role_required("crew")
def current_assignment():
    user = current_user()
    queries.require_ambulance(user)
    return ok(queries.current_assignment(user))


@bp.get("/crew/assignment/route")
@role_required("crew")
def assignment_route():
    user = current_user()
    queries.require_ambulance(user)
    data = queries.assignment_route(user)
    if data is None:
        return "", 204
    return ok(data)


@bp.post("/assignments/<int:assignment_id>/status")
@role_required("crew")
def update_status(assignment_id: int):
    payload = parse(AssignmentStatusIn)
    return ok(queries.update_status(assignment_id, payload.status, current_user()))


@bp.patch("/crew/ambulance/location")
@role_required("crew")
def update_location():
    payload = parse(LocationIn)
    return ok(queries.update_location(payload, current_user()))


@bp.put("/crew/ambulance/availability")
@role_required("crew")
def set_availability():
    payload = parse(AvailabilityIn)
    return ok(queries.set_availability(payload.status, current_user()))


@bp.get("/crew/history")
@role_required("crew")
def history():
    user = current_user()
    queries.require_ambulance(user)
    return ok(queries.history(user))
