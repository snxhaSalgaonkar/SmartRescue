#!/usr/bin/env python3
"""Generate a deterministic synthetic road graph for local SmartRescue demos.

The production path is an OSM extract imported with osm2pgrouting. This script
fills the same `ways` / `ways_vertices_pgr` tables with a two-way grid so the
pgRouting dispatch pipeline can be exercised without an OSM download.

Usage:
    python database/routing/generate_road_graph.py
    python database/routing/generate_road_graph.py --dsn postgresql://...
    python database/routing/generate_road_graph.py --step 0.01

Costs are seconds at a constant urban speed; geometry is EPSG:4326.
"""
from __future__ import annotations

import argparse
import math
import os
import sys
from pathlib import Path

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")

# Compact synthetic grid over Goa. This intentionally stays small for the
# demo database while still giving pgRouting a connected graph to use.
DEFAULT_BBOX = (73.65, 14.85, 74.35, 15.80)
DEFAULT_STEP = 0.475
SPEED_MPS = 12.5  # 45 km/h


def owner_dsn() -> str:
    dsn = os.getenv("OWNER_DATABASE_URL")
    if dsn:
        return dsn
    host = os.getenv("POSTGRES_HOST", "localhost")
    port = os.getenv("POSTGRES_PORT", "5432")
    db = os.getenv("POSTGRES_DB", "smartrescue")
    user = os.getenv("POSTGRES_USER", "smartrescue_owner")
    password = os.getenv("POSTGRES_PASSWORD", "")
    return f"postgresql://{user}:{password}@{host}:{port}/{db}"


def parse_bbox(value: str) -> tuple[float, float, float, float]:
    parts = [float(p.strip()) for p in value.split(",")]
    if len(parts) != 4:
        raise argparse.ArgumentTypeError("bbox must be min_lon,min_lat,max_lon,max_lat")
    min_lon, min_lat, max_lon, max_lat = parts
    if not (min_lon < max_lon and min_lat < max_lat):
        raise argparse.ArgumentTypeError("bbox minimums must be less than maximums")
    return min_lon, min_lat, max_lon, max_lat


def metres(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """Equirectangular distance, accurate enough at city scale."""
    mean_lat = math.radians((lat1 + lat2) / 2.0)
    dx = (lon2 - lon1) * 111_320.0 * math.cos(mean_lat)
    dy = (lat2 - lat1) * 110_540.0
    return math.hypot(dx, dy)


def grid_values(start: float, stop: float, step: float) -> list[float]:
    values: list[float] = []
    value = start
    # Round to avoid 12.799999999-style keys and drifting vertex ids.
    while value <= stop + step * 1e-6:
        values.append(round(value, 8))
        value += step
    if not values or abs(values[-1] - stop) > step * 1e-6:
        values.append(round(stop, 8))
    return values


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dsn", default=owner_dsn())
    parser.add_argument(
        "--bbox",
        type=parse_bbox,
        default=DEFAULT_BBOX,
        help="min_lon,min_lat,max_lon,max_lat (default: %(default)s)",
    )
    parser.add_argument("--step", type=float, default=DEFAULT_STEP, help="grid spacing in degrees")
    args = parser.parse_args()

    if args.step <= 0:
        parser.error("--step must be positive")

    lons = grid_values(args.bbox[0], args.bbox[2], args.step)
    lats = grid_values(args.bbox[1], args.bbox[3], args.step)
    cols, rows = len(lons), len(lats)
    total_vertices = cols * rows

    def vid(col: int, row: int) -> int:
        return row * cols + col + 1

    vertex_rows = [
        (vid(col, row), lons[col], lats[row])
        for row in range(rows)
        for col in range(cols)
    ]

    # One undirected edge per grid adjacency with both cost and reverse_cost
    # positive, exactly the shape osm2pgrouting produces for two-way streets.
    edge_rows: list[tuple[int, int, float, float, float, float, float]] = []
    gid = 1
    for row in range(rows):
        for col in range(cols - 1):
            length = metres(lons[col], lats[row], lons[col + 1], lats[row])
            cost = length / SPEED_MPS
            edge_rows.append((gid, vid(col, row), vid(col + 1, row), cost, cost, length,
                              lons[col], lats[row], lons[col + 1], lats[row]))
            gid += 1
    for row in range(rows - 1):
        for col in range(cols):
            length = metres(lons[col], lats[row], lons[col], lats[row + 1])
            cost = length / SPEED_MPS
            edge_rows.append((gid, vid(col, row), vid(col, row + 1), cost, cost, length,
                              lons[col], lats[row], lons[col], lats[row + 1]))
            gid += 1
    # The compact demo keeps the road tables at ten rows or fewer. For a
    # larger grid, retain all horizontal links plus a vertical backbone; this
    # stays connected while avoiding a large synthetic graph in the DB.
    if len(edge_rows) > 10:
        edge_rows = [
            edge for edge in edge_rows
            if edge[2] == edge[1] + 1
            or (edge[2] == edge[1] + cols and edge[1] % cols == 1)
        ]
        edge_rows = [
            (index + 1, *edge[1:])
            for index, edge in enumerate(edge_rows)
        ]
    total_edges = len(edge_rows)

    print(
        f"Generating synthetic road graph: {cols}x{rows} = {total_vertices} vertices, "
        f"{total_edges} two-way edges, step {args.step} deg"
    )

    with psycopg.connect(args.dsn) as conn:
        with conn.cursor() as cur:
            cur.execute("CREATE EXTENSION IF NOT EXISTS pgrouting")
            for table in ("ways", "ways_vertices_pgr", "routing_graph_meta"):
                cur.execute("SELECT to_regclass(%s)", (f"public.{table}",))
                if cur.fetchone()[0] is None:
                    raise SystemExit(
                        f"Missing table {table}; run migrations through 012_road_graph.sql first."
                    )

            cur.execute("TRUNCATE ways, ways_vertices_pgr RESTART IDENTITY")
            cur.executemany(
                """
                INSERT INTO ways_vertices_pgr (id, the_geom)
                VALUES (%s, ST_SetSRID(ST_MakePoint(%s, %s), 4326))
                """,
                vertex_rows,
            )
            cur.executemany(
                """
                INSERT INTO ways
                    (gid, source, target, cost, reverse_cost, length_m, the_geom)
                VALUES (
                    %s, %s, %s, %s, %s, %s,
                    ST_SetSRID(ST_MakeLine(ST_MakePoint(%s, %s), ST_MakePoint(%s, %s)), 4326)
                )
                """,
                edge_rows,
            )
            cur.execute(
                """
                INSERT INTO routing_graph_meta
                    (id, source_file, imported_at, edge_count, vertex_count)
                VALUES (TRUE, %s, now(), %s, %s)
                ON CONFLICT (id) DO UPDATE
                SET source_file = EXCLUDED.source_file,
                    imported_at = EXCLUDED.imported_at,
                    edge_count = EXCLUDED.edge_count,
                    vertex_count = EXCLUDED.vertex_count
                """,
                (
                    f"synthetic-grid step={args.step} bbox={','.join(map(str, args.bbox))}",
                    total_edges,
                    total_vertices,
                ),
            )
            cur.execute("ANALYZE ways")
            cur.execute("ANALYZE ways_vertices_pgr")
        conn.commit()

    print("Road graph ready.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
