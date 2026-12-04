"""Pytest fixtures for the SmartRescue API tests.

The tests exercise a real PostgreSQL/PostGIS database. Set DATABASE_URL (and
optionally OWNER_DATABASE_URL for DB-level tests) before running pytest.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

os.environ.setdefault(
    "DATABASE_URL", "postgresql://smartrescue_app:AppPass123!@localhost:5432/smartrescue"
)
os.environ.setdefault("JWT_SECRET_KEY", "test-only-secret-at-least-32-bytes-long")
os.environ.setdefault("JWT_COOKIE_CSRF_PROTECT", "true")

from app import create_app  # noqa: E402


@pytest.fixture
def app():
    application = create_app()
    application.config.update(TESTING=True)
    yield application
    application.extensions["db_pool"].close()


@pytest.fixture
def client(app):
    return app.test_client()
