"""Flask application factory."""
from __future__ import annotations

import logging
from datetime import timedelta

from flask import Flask

from .config import Config
from .db import init_db
from .auth import init_auth
from .errors import register_error_handlers
from .routes import ok, register_blueprints


def create_app(config_object=Config) -> Flask:
    app = Flask(__name__)
    app.config.from_object(config_object)
    app.config["JWT_ACCESS_TOKEN_EXPIRES"] = timedelta(hours=app.config["JWT_ACCESS_TOKEN_HOURS"])

    logging.basicConfig(
        level=getattr(logging, app.config["LOG_LEVEL"], logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    init_db(app)
    init_auth(app)
    register_error_handlers(app)
    register_blueprints(app)

    @app.get("/api/health")
    def health():
        return ok({"status": "ok", "service": "smartrescue-api"})

    return app
