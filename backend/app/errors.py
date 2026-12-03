"""Consistent JSON errors and SQLSTATE -> HTTP mapping (Architecture §5.1/§8.2)."""
from __future__ import annotations

import logging

from flask import jsonify
from werkzeug.exceptions import HTTPException

log = logging.getLogger("smartrescue.errors")


class ApiError(Exception):
    def __init__(self, code: str, status: int, message: str, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.message = message
        self.details = details or {}

    def to_dict(self) -> dict:
        return {"error": {"code": self.code, "message": self.message, "details": self.details}}


# Application-level error codes added by V2. SQL errors keep the SQLSTATE map
# below; these are raised directly by routes/queries.
_ERROR_CODES = {
    "RATE_LIMITED": (429, "Too many requests. Please try again shortly."),
    "TOKEN_INVALID": (404, "This tracking link is invalid or has expired."),
    "ROUTING_DISABLED": (409, "Routing is disabled and fallback routing is not allowed."),
    "NO_ROUTE": (409, "No road route could be found between these points."),
}


def api_error(code: str, details: dict | None = None) -> ApiError:
    """Build an ApiError for a V2 application-level error code."""
    status, message = _ERROR_CODES[code]
    return ApiError(code, status, message, details)


_SQLSTATE_MAP = {
    "SR001": (409, "NO_AMBULANCE_AVAILABLE", "No suitable ambulance is available right now."),
    "SR002": (409, "NO_SUITABLE_HOSPITAL", "No hospital with the required department and a free bed was found."),
    "SR003": (409, "INVALID_STATE_TRANSITION", "That status change is not allowed from the current state."),
    "SR004": (409, "INCIDENT_NOT_DISPATCHABLE", "This incident is not dispatchable in its current state."),
    "SR005": (403, "FORBIDDEN", "You are not allowed to perform this action."),
    "SR006": (404, "NOT_FOUND", "The requested record was not found."),
    "SR007": (422, "VALIDATION_ERROR", "The submitted data is invalid."),
    "SR008": (409, "ROUTING_DISABLED", "Routing is disabled and fallback routing is not allowed."),
    "SR009": (409, "NO_ROUTE", "No road route could be found for a suitable response."),
    "23505": (409, "DUPLICATE", "A record with these details already exists."),
    "23503": (422, "INVALID_REFERENCE", "A referenced record does not exist."),
    "23514": (422, "VALIDATION_ERROR", "A database constraint rejected this value."),
    "23502": (422, "VALIDATION_ERROR", "A required value is missing."),
    "22003": (422, "VALIDATION_ERROR", "A value is out of range."),
    "22P02": (422, "VALIDATION_ERROR", "A value has the wrong format."),
    "55P03": (409, "RESOURCE_BUSY", "The resource is busy; please try again."),
    "40001": (503, "TRY_AGAIN", "The request conflicted with another dispatch; please try again."),
    "40P01": (503, "TRY_AGAIN", "The request conflicted with another dispatch; please try again."),
}


def api_error_from_sqlstate(sqlstate: str | None, raw_message: str = "") -> ApiError:
    if sqlstate in _SQLSTATE_MAP:
        status, code, message = _SQLSTATE_MAP[sqlstate]
        return ApiError(code, status, message)
    log.error("Unmapped database error [%s]: %s", sqlstate, raw_message)
    return ApiError("INTERNAL_ERROR", 500, "An unexpected error occurred.")


def register_error_handlers(app) -> None:
    @app.errorhandler(ApiError)
    def handle_api_error(exc: ApiError):
        return jsonify(exc.to_dict()), exc.status

    @app.errorhandler(HTTPException)
    def handle_http_error(exc: HTTPException):
        code = {401: "UNAUTHORIZED", 403: "FORBIDDEN", 404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}.get(
            exc.code, "HTTP_ERROR"
        )
        return jsonify({"error": {"code": code, "message": exc.description, "details": {}}}), exc.code

    @app.errorhandler(Exception)
    def handle_unexpected(exc: Exception):
        log.exception("Unhandled application error")
        return jsonify(
            {"error": {"code": "INTERNAL_ERROR", "message": "An unexpected error occurred.", "details": {}}}
        ), 500
