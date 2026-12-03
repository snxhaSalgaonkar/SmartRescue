"""Single database access module: pool, stored-function calls and parameterised SQL.

Every mutating call is one stored-function call inside one transaction.
No route file writes SQL business logic.
"""
from __future__ import annotations

import logging
import socket
from contextlib import contextmanager
from urllib.parse import parse_qsl, urlparse

import psycopg
from flask import current_app
from psycopg import sql
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .errors import ApiError, api_error_from_sqlstate

log = logging.getLogger("smartrescue.db")

_RETRYABLE = {"40001", "40P01"}


def _ipv4_hostaddr(dsn: str) -> str | None:
    """Pin libpq to IPv4 when DNS also returns unreachable IPv6 addresses.

    Some WSL setups have no IPv6 route. psycopg tries every DNS result and can
    surface the IPv6 failure even when an IPv4 address would connect fine.
    An explicit hostaddr makes libpq use the IPv4 address while TLS still
    validates the hostname from the URL.
    """
    parsed = urlparse(dsn)
    query = dict(parse_qsl(parsed.query))
    if "hostaddr" in query:
        return None
    host = parsed.hostname
    if not host or host in {"localhost", "127.0.0.1", "::1"}:
        return None
    try:
        infos = socket.getaddrinfo(host, parsed.port or 5432, socket.AF_INET, socket.SOCK_STREAM)
    except OSError:
        return None
    return infos[0][4][0] if infos else None


def init_db(app) -> None:
    kwargs = {"row_factory": dict_row}
    hostaddr = _ipv4_hostaddr(app.config["DATABASE_URL"])
    if hostaddr:
        kwargs["hostaddr"] = hostaddr
        log.info("Using IPv4 hostaddr %s for database connection", hostaddr)

    pool = ConnectionPool(
        app.config["DATABASE_URL"],
        min_size=app.config["DB_POOL_MIN"],
        max_size=app.config["DB_POOL_MAX"],
        kwargs=kwargs,
        open=True,
    )
    app.extensions["db_pool"] = pool


def get_pool() -> ConnectionPool:
    return current_app.extensions["db_pool"]


@contextmanager
def connection():
    with get_pool().connection() as conn:
        yield conn


def _raise(exc: psycopg.Error):
    error = api_error_from_sqlstate(getattr(exc, "sqlstate", None), str(exc))
    raise error from exc


def call_function(function_name: str, *args, retry: bool = True) -> list[dict]:
    """Call a public stored function with bound parameters; returns list of dict rows."""
    statement = sql.SQL("SELECT * FROM public.{}(").format(sql.Identifier(function_name))
    statement += sql.SQL(", ").join(sql.Placeholder() for _ in args)
    statement += sql.SQL(")")
    attempts = 2 if retry else 1
    for attempt in range(attempts):
        try:
            with connection() as conn:
                with conn.transaction():
                    with conn.cursor() as cur:
                        # Keep routing policy scoped to this transaction so pooled
                        # connections cannot leak one request's settings to another.
                        cur.execute(
                            "SELECT set_config('smartrescue.routing_enabled', %s, true), "
                            "set_config('smartrescue.routing_fallback_enabled', %s, true), "
                            "set_config('smartrescue.gps_freshness_seconds', %s, true), "
                            "set_config('smartrescue.ambulance_shortlist_size', %s, true), "
                            "set_config('smartrescue.hospital_shortlist_size', %s, true), "
                            "set_config('smartrescue.tracking_token_ttl_hours', %s, true)",
                            (
                                str(bool(current_app.config.get("ROUTING_ENABLED", True))).lower(),
                                str(bool(current_app.config.get("ROUTING_FALLBACK_ENABLED", True))).lower(),
                                str(current_app.config.get("GPS_FRESHNESS_SECONDS", 60)),
                                str(current_app.config.get("AMBULANCE_SHORTLIST_SIZE", 10)),
                                str(current_app.config.get("HOSPITAL_SHORTLIST_SIZE", 5)),
                                str(current_app.config.get("TRACKING_TOKEN_TTL_HOURS", 24)),
                            ),
                        )
                        cur.execute(statement, args)
                        return cur.fetchall()
        except psycopg.Error as exc:
            if retry and getattr(exc, "sqlstate", None) in _RETRYABLE and attempt == 0:
                log.warning("Retrying %s after SQLSTATE %s", function_name, exc.sqlstate)
                continue
            _raise(exc)
    raise ApiError("TRY_AGAIN", 503, "Please try again.")


def fetchall(query: str, params: tuple | list | None = None) -> list[dict]:
    try:
        with connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, params)
                return cur.fetchall()
    except psycopg.Error as exc:
        _raise(exc)


def fetchone(query: str, params: tuple | list | None = None) -> dict | None:
    rows = fetchall(query, params)
    return rows[0] if rows else None


def execute(query: str, params: tuple | list | None = None) -> int:
    """Run a parameterised write and return the affected row count."""
    try:
        with connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, params)
                return cur.rowcount
    except psycopg.Error as exc:
        _raise(exc)


def execute_returning(query: str, params: tuple | list | None = None) -> dict | None:
    try:
        with connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, params)
                return cur.fetchone()
    except psycopg.Error as exc:
        _raise(exc)
