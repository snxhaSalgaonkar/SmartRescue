"""Flask blueprints. Every route validates, checks role, calls one helper, returns JSON."""
from __future__ import annotations

from flask import jsonify


def ok(data=None, status: int = 200):
    return jsonify({"data": {} if data is None else data}), status


def register_blueprints(app) -> None:
    from .admin import bp as admin_bp
    from .auth import bp as auth_bp
    from .crew import bp as crew_bp
    from .hospital import bp as hospital_bp
    from .incidents import bp as incidents_bp
    from .map import bp as map_bp
    from .public import bp as public_bp
    from .reference import bp as reference_bp
    from .routing import bp as routing_bp

    for blueprint in (
        auth_bp, reference_bp, incidents_bp, map_bp,
        crew_bp, hospital_bp, admin_bp, routing_bp, public_bp,
    ):
        app.register_blueprint(blueprint, url_prefix="/api")
