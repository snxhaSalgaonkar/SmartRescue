"""Shared reference data for all authenticated roles."""
from flask import Blueprint
from flask_jwt_extended import jwt_required

from ..queries import reference
from . import ok

bp = Blueprint("reference", __name__)


@bp.get("/reference/incident-types")
@jwt_required()
def incident_types():
    return ok(reference.incident_types())


@bp.get("/reference/zones")
@jwt_required()
def zones():
    return ok(reference.zones())


@bp.get("/reference/ambulance-types")
@jwt_required()
def ambulance_types():
    return ok(reference.ambulance_types())


@bp.get("/reference/departments")
@jwt_required()
def departments():
    return ok(reference.departments())
