"""Configuration loaded from environment variables (never hard-code secrets)."""
from __future__ import annotations

import os

from dotenv import load_dotenv

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
load_dotenv(os.path.join(ROOT, ".env"))


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


def _bool(name: str, default: bool) -> bool:
    return os.getenv(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


class Config:
    DEBUG = _bool("FLASK_DEBUG", False)
    TESTING = False
    LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO").upper()

    # Runtime (least-privilege) database role. Migrations use OWNER_DATABASE_URL.
    DATABASE_URL = os.getenv(
        "DATABASE_URL",
        "postgresql://smartrescue_app:change-me@localhost:5432/smartrescue",
    )
    DB_POOL_MIN = _int("DB_POOL_MIN", 1)
    DB_POOL_MAX = _int("DB_POOL_MAX", 10)

    # V2 routing and live-position policy.
    GPS_FRESHNESS_SECONDS = _int("GPS_FRESHNESS_SECONDS", 60)
    AMBULANCE_SHORTLIST_SIZE = _int("AMBULANCE_SHORTLIST_SIZE", 10)
    HOSPITAL_SHORTLIST_SIZE = _int("HOSPITAL_SHORTLIST_SIZE", 5)
    ROUTING_ENABLED = _bool("ROUTING_ENABLED", True)
    ROUTING_FALLBACK_ENABLED = _bool("ROUTING_FALLBACK_ENABLED", True)

    # Public tracking tokens and rate limiting.
    TRACKING_TOKEN_TTL_HOURS = _int("TRACKING_TOKEN_TTL_HOURS", 24)
    PUBLIC_RATE_LIMIT_PER_MIN = _int("PUBLIC_RATE_LIMIT_PER_MIN", 60)
    PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "http://localhost:3000")

    # JWT in an HttpOnly cookie (AD12). CSRF double-submit protects mutations.
    JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "dev-only-insecure-secret-change-me")
    JWT_ACCESS_TOKEN_HOURS = _int("JWT_ACCESS_TOKEN_HOURS", 8)
    JWT_TOKEN_LOCATION = ["cookies"]
    JWT_COOKIE_NAME = "access_token_cookie"
    JWT_COOKIE_SECURE = _bool("COOKIE_SECURE", False)
    JWT_COOKIE_SAMESITE = os.getenv("COOKIE_SAMESITE", "Lax")
    JWT_COOKIE_HTTPONLY = True
    JWT_COOKIE_CSRF_PROTECT = _bool("JWT_COOKIE_CSRF_PROTECT", True)
    JWT_CSRF_CHECK_FORM = False
    JWT_CSRF_HEADER_NAME = "X-CSRF-TOKEN"

    JSON_SORT_KEYS = False
