"""Hospital staff routes."""
from flask import Blueprint

from ..auth import current_user, role_required
from ..queries import hospital as queries
from ..schemas import BedsIn, parse
from . import ok

bp = Blueprint("hospital", __name__)


@bp.get("/hospital/departments")
@role_required("hospital_staff")
def departments():
    user = current_user()
    queries.require_hospital(user)
    return ok(queries.departments(user))


@bp.put("/hospital/departments/<int:dept_id>/beds")
@role_required("hospital_staff")
def update_beds(dept_id: int):
    user = current_user()
    queries.require_hospital(user)
    payload = parse(BedsIn)
    return ok(queries.update_beds(user["hospital_id"], dept_id, payload, user))


@bp.get("/hospital/incoming")
@role_required("hospital_staff")
def incoming():
    user = current_user()
    queries.require_hospital(user)
    return ok(queries.incoming(user))


@bp.post("/hospital/incoming/<int:assignment_id>/ready")
@role_required("hospital_staff")
def mark_ready(assignment_id: int):
    user = current_user()
    queries.require_hospital(user)
    return ok(queries.mark_hospital_ready(assignment_id, user))


@bp.post("/assignments/<int:assignment_id>/confirm-arrival")
@role_required("hospital_staff")
def confirm_arrival(assignment_id: int):
    return ok(queries.confirm_arrival(assignment_id, current_user()))


@bp.get("/hospital/reservations")
@role_required("hospital_staff")
def reservations():
    user = current_user()
    queries.require_hospital(user)
    return ok(queries.reservations(user))
