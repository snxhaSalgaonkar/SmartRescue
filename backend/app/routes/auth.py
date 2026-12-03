"""Login, logout and current-user endpoints."""
from flask import Blueprint, jsonify
from flask_jwt_extended import get_csrf_token, jwt_required, set_access_cookies

from .. import db
from ..auth import clear_access_cookie, create_access_token_for, current_user, verify_password
from ..errors import ApiError
from ..schemas import LoginIn, parse
from . import ok

bp = Blueprint("auth", __name__)


@bp.post("/auth/login")
def login():
    payload = parse(LoginIn)
    user = db.fetchone(
        "SELECT user_id, name, email, role, password_hash, is_active, hospital_id, ambulance_id "
        "FROM app_user WHERE email = %s",
        (payload.email,),
    )
    if not user or not verify_password(user["password_hash"], payload.password):
        raise ApiError("UNAUTHORIZED", 401, "Incorrect email or password.")
    if not user["is_active"]:
        raise ApiError("FORBIDDEN", 403, "This account is inactive.")

    profile = {
        "user_id": user["user_id"], "name": user["name"], "email": user["email"],
        "role": user["role"], "hospital_id": user["hospital_id"],
        "ambulance_id": user["ambulance_id"],
    }
    token = create_access_token_for(user)
    profile["csrf_token"] = get_csrf_token(token)
    response = jsonify({"data": profile})
    set_access_cookies(response, token)
    return response


@bp.post("/auth/logout")
@jwt_required()
def logout():
    response = ok({"success": True})[0]
    return clear_access_cookie(response)


@bp.get("/auth/me")
@jwt_required()
def me():
    user = db.fetchone(
        "SELECT user_id, name, email, role, is_active, hospital_id, ambulance_id "
        "FROM app_user WHERE user_id = %s",
        (current_user()["user_id"],),
    )
    if not user or not user["is_active"]:
        raise ApiError("UNAUTHORIZED", 401, "Your account is no longer active.")
    return ok(user)
