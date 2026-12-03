"""Routing health (admin) and ad-hoc route lookup (dispatcher, crew)."""
from __future__ import annotations

import math

from flask import Blueprint, request

from ..auth import role_required
from ..errors import ApiError
from ..queries import routing as queries
from . import ok

bp = Blueprint("routing", __name__)


def _coord(name: str, minimum: float, maximum: float) -> float:
    raw = request.args.get(name)
    if raw in (None, ""):
        raise ApiError(
            "VALIDATION_ERROR", 422, f"{name} is required.",
            [{"field": name, "message": "This query parameter is required."}],
        )
    try:
        value = float(raw)
    except ValueError:
        raise ApiError(
            "VALIDATION_ERROR", 422, f"{name} must be a number.",
            [{"field": name, "message": "Must be a number."}],
        )
    if not math.isfinite(value) or value < minimum or value > maximum:
        raise ApiError(
            "VALIDATION_ERROR", 422, f"{name} is out of range.",
            [{"field": name, "message": f"Must be between {minimum} and {maximum}."}],
        )
    return value


@bp.get("/routing/health")
@role_required("admin")
def health():
    return ok(queries.health())


@bp.get("/routing/route")
@role_required("dispatcher", "crew")
def route():
    from_lon = _coord("from_lon", -180, 180)
    from_lat = _coord("from_lat", -90, 90)
    to_lon = _coord("to_lon", -180, 180)
    to_lat = _coord("to_lat", -90, 90)
    return ok(queries.adhoc_route(from_lon, from_lat, to_lon, to_lat))
