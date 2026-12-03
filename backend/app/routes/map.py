"""Live map snapshot polled by the frontend every 5 seconds."""
from datetime import datetime, timezone

from flask import Blueprint

from ..auth import role_required
from ..queries import incidents as queries
from . import ok

bp = Blueprint("map", __name__)


@bp.get("/map/snapshot")
@role_required("dispatcher", "admin")
def snapshot():
    return ok({
        "incidents": queries.map_incidents(),
        "ambulances": queries.map_ambulances(),
        "hospitals": queries.map_hospitals(),
        "server_time": datetime.now(timezone.utc).isoformat(),
    })
