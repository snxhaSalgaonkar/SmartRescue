"""JWT-in-cookie authentication, password hashing and role-based decorators."""
from __future__ import annotations

from functools import wraps

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from flask import jsonify
from flask_jwt_extended import (
    JWTManager,
    create_access_token,
    get_jwt,
    get_jwt_identity,
    jwt_required,
    set_access_cookies,
    unset_access_cookies,
)

from .errors import ApiError

jwt = JWTManager()
_hasher = PasswordHasher()


def init_auth(app) -> None:
    jwt.init_app(app)

    @jwt.unauthorized_loader
    def _unauthorized(_reason):
        return jsonify(
            {"error": {"code": "UNAUTHORIZED", "message": "Please log in to continue.", "details": {}}}
        ), 401

    @jwt.invalid_token_loader
    def _invalid(_reason):
        return jsonify(
            {"error": {"code": "UNAUTHORIZED", "message": "Your session is invalid.", "details": {}}}
        ), 401

    @jwt.expired_token_loader
    def _expired(_header, _payload):
        return jsonify(
            {"error": {"code": "UNAUTHORIZED", "message": "Your session has expired.", "details": {}}}
        ), 401

    @jwt.needs_fresh_token_loader
    def _not_fresh(_header, _payload):
        return jsonify(
            {"error": {"code": "UNAUTHORIZED", "message": "Please log in again.", "details": {}}}
        ), 401


def hash_password(plain: str) -> str:
    return _hasher.hash(plain)


def verify_password(stored_hash: str, plain: str) -> bool:
    try:
        return _hasher.verify(stored_hash, plain)
    except (VerifyMismatchError, InvalidHashError):
        return False


def create_access_token_for(user: dict) -> str:
    claims = {
        "role": user["role"],
        "name": user["name"],
        "hospital_id": user.get("hospital_id"),
        "ambulance_id": user.get("ambulance_id"),
    }
    return create_access_token(identity=str(user["user_id"]), additional_claims=claims)


def issue_access_cookie(response, user: dict):
    token = create_access_token_for(user)
    set_access_cookies(response, token)
    return response


def clear_access_cookie(response):
    unset_access_cookies(response)
    return response


def current_user() -> dict:
    claims = get_jwt()
    return {
        "user_id": int(get_jwt_identity()),
        "role": claims.get("role"),
        "name": claims.get("name"),
        "hospital_id": claims.get("hospital_id"),
        "ambulance_id": claims.get("ambulance_id"),
    }


def role_required(*roles: str):
    """Require a valid JWT and one of the given roles."""
    def decorate(fn):
        @wraps(fn)
        @jwt_required()
        def wrapper(*args, **kwargs):
            if get_jwt().get("role") not in roles:
                raise ApiError("FORBIDDEN", 403, "Your role is not allowed to perform this action.")
            return fn(*args, **kwargs)
        return wrapper
    return decorate
