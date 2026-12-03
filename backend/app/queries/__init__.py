"""Parameterised SQL and stored-function calls, grouped by functional area."""
from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any


def iso(value: Any) -> Any:
    """Render datetimes as ISO-8601 UTC strings (``...Z``); pass other values through."""
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    return value


def jsonable(value: Any) -> Any:
    """Recursively convert DB values (datetimes, Decimals) to JSON-safe values."""
    if isinstance(value, dict):
        return {key: jsonable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(item) for item in value]
    if isinstance(value, datetime):
        return iso(value)
    if isinstance(value, Decimal):
        return float(value)
    return value
