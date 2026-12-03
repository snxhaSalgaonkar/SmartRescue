"""Routing health, ad-hoc route lookup, and shared road-route helpers."""
from __future__ import annotations

import math

from flask import current_app

from .. import db
from ..errors import api_error
from . import iso

# Straight-line speed used only for degraded/fallback ETA estimates.
FALLBACK_SPEED_MPS = 8.33


def fetch_road_route(from_lon: float, from_lat: float, to_lon: float, to_lat: float) -> dict | None:
    """Call fn_road_route directly; returns None when no routing row exists."""
    return db.fetchone(
        """
        SELECT travel_time_s, distance_m,
               ST_AsGeoJSON(route_geom)::json AS route
        FROM public.fn_road_route(
            ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
            ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography
        )
        """,
        (from_lon, from_lat, to_lon, to_lat),
    )


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6_371_000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def route_between(
    from_lon: float | None,
    from_lat: float | None,
    to_lon: float | None,
    to_lat: float | None,
) -> dict:
    """Road route when available, otherwise a straight-line estimate if allowed.

    Raises ROUTING_DISABLED / NO_ROUTE when routing is unavailable and fallback
    is disabled. Successful fallback responses carry rank_source='fallback' and
    degraded=True; route is None and distance fields are straight-line estimates.
    """
    enabled = bool(current_app.config.get("ROUTING_ENABLED", True))
    fallback_allowed = bool(current_app.config.get("ROUTING_FALLBACK_ENABLED", True))

    distance_m = None
    if None not in (from_lon, from_lat, to_lon, to_lat):
        distance_m = haversine_m(from_lon, from_lat, to_lon, to_lat)

    if enabled and distance_m is not None:
        row = fetch_road_route(from_lon, from_lat, to_lon, to_lat)
        if row is not None and row.get("travel_time_s") is not None:
            return {
                "eta_seconds": int(round(row["travel_time_s"])),
                "road_distance_m": row["distance_m"],
                "route": row["route"],
                "rank_source": "road",
                "degraded": False,
            }

    if not fallback_allowed:
        raise api_error("NO_ROUTE" if enabled else "ROUTING_DISABLED")
    if distance_m is None:
        raise api_error("NO_ROUTE")

    return {
        "eta_seconds": int(round(distance_m / FALLBACK_SPEED_MPS)),
        "road_distance_m": distance_m,
        "route": None,
        "rank_source": "fallback",
        "degraded": True,
    }


def _graph_meta() -> dict:
    exists = db.fetchone(
        """
        SELECT to_regclass('public.ways') IS NOT NULL AS ways_exists,
               to_regclass('public.ways_vertices_pgr') IS NOT NULL AS vertices_exists,
               to_regclass('public.routing_graph_meta') IS NOT NULL AS meta_exists
        """
    ) or {}
    tables_exist = bool(exists.get("ways_exists") and exists.get("vertices_exists"))
    if not tables_exist:
        return {
            "tables_exist": False,
            "imported_at": None,
            "edge_count": None,
            "vertex_count": None,
        }

    meta = None
    if exists.get("meta_exists"):
        meta = db.fetchone(
            """SELECT imported_at, edge_count, vertex_count
               FROM routing_graph_meta ORDER BY id LIMIT 1"""
        )
    if meta:
        edge_count = meta["edge_count"]
        vertex_count = meta["vertex_count"]
        imported_at = iso(meta["imported_at"])
        if edge_count is None or vertex_count is None:
            counts = db.fetchone(
                """SELECT (SELECT COUNT(*) FROM ways)::int AS edge_count,
                          (SELECT COUNT(*) FROM ways_vertices_pgr)::int AS vertex_count"""
            ) or {}
            edge_count = edge_count if edge_count is not None else counts.get("edge_count")
            vertex_count = vertex_count if vertex_count is not None else counts.get("vertex_count")
    else:
        counts = db.fetchone(
            """SELECT (SELECT COUNT(*) FROM ways)::int AS edge_count,
                      (SELECT COUNT(*) FROM ways_vertices_pgr)::int AS vertex_count"""
        ) or {}
        edge_count = counts.get("edge_count")
        vertex_count = counts.get("vertex_count")
        imported_at = None

    return {
        "tables_exist": True,
        "imported_at": imported_at,
        "edge_count": edge_count,
        "vertex_count": vertex_count,
    }


def health() -> dict:
    enabled = bool(current_app.config.get("ROUTING_ENABLED", True))
    meta = _graph_meta()
    graph_loaded = bool(
        meta["tables_exist"] and meta["edge_count"] is not None and meta["edge_count"] > 0
    )
    return {
        "routing_enabled": enabled,
        "graph_loaded": graph_loaded,
        "edge_count": meta["edge_count"],
        "vertex_count": meta["vertex_count"],
        "imported_at": meta["imported_at"],
        "degraded": (not enabled) or (not graph_loaded),
    }


def adhoc_route(from_lon: float, from_lat: float, to_lon: float, to_lat: float) -> dict:
    return route_between(from_lon, from_lat, to_lon, to_lat)
