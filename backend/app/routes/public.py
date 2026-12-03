"""Public, unauthenticated reporter tracking.

No cookie, no JWT, no CSRF. Rate limiting is an in-process fixed window keyed by
client IP; this is intentionally isolated from the authenticated blueprints.
"""
from __future__ import annotations

import threading
import time

from flask import Blueprint, current_app, request

from ..errors import api_error
from ..queries import incidents as queries
from ..queries import iso
from . import ok

bp = Blueprint("public", __name__)


class _FixedWindowLimiter:
    """Small thread-safe rolling-fixed-window counter."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._windows: dict[str, tuple[float, int]] = {}
        self._last_sweep = time.monotonic()

    def allow(self, key: str, limit: int, window_seconds: float = 60.0) -> bool:
        now = time.monotonic()
        with self._lock:
            self._sweep(now, window_seconds)
            start, count = self._windows.get(key, (now, 0))
            if now - start >= window_seconds:
                start, count = now, 0
            count += 1
            self._windows[key] = (start, count)
            return count <= limit

    def _sweep(self, now: float, window_seconds: float) -> None:
        if now - self._last_sweep < window_seconds:
            return
        self._last_sweep = now
        stale = [
            key for key, (start, _count) in self._windows.items()
            if now - start >= window_seconds
        ]
        for key in stale:
            self._windows.pop(key, None)


def _limiter() -> _FixedWindowLimiter:
    limiter = current_app.extensions.get("public_rate_limiter")
    if limiter is None:
        limiter = _FixedWindowLimiter()
        current_app.extensions["public_rate_limiter"] = limiter
    return limiter


def _eta_text(seconds: int | None) -> str | None:
    if seconds is None:
        return None
    if seconds <= 30:
        return "arriving"
    if seconds < 60:
        return "less than a minute"
    minutes = int(round(seconds / 60))
    suffix = "minute" if minutes == 1 else "minutes"
    return f"about {minutes} {suffix}"


@bp.get("/public/track/<token>")
def track(token: str):
    limit = int(current_app.config.get("PUBLIC_RATE_LIMIT_PER_MIN", 60))
    if limit > 0 and not _limiter().allow(request.remote_addr or "unknown", limit):
        raise api_error("RATE_LIMITED")

    row = queries.public_tracking(token)
    if not row:
        # Uniform response for unknown and expired tokens (no enumeration).
        raise api_error("TOKEN_INVALID")

    eta_seconds = row["eta_seconds"]
    return ok({
        "incident_status": row["incident_status"],
        "ambulance_status": row["ambulance_status"],
        "target": row["target"],
        "eta_seconds": eta_seconds,
        "eta_text": _eta_text(eta_seconds),
        "last_update": iso(row["last_update"]),
        "degraded": bool(row["degraded"]),
    })
