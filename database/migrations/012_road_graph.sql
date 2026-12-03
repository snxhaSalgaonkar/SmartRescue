-- 012_road_graph.sql
-- V2: routing metadata plus an osm2pgrouting-compatible empty graph.
--
-- Real deployments populate `ways` / `ways_vertices_pgr` with osm2pgrouting.
-- The local/demo build uses `database/routing/generate_road_graph.py` to fill
-- the same tables. Creating the empty tables here keeps migrations, indexes and
-- local graph generation independent of whether an OSM extract is available.

CREATE TABLE IF NOT EXISTS ways_vertices_pgr (
    id       BIGINT PRIMARY KEY,
    the_geom GEOMETRY(Point, 4326),
    cnt      INTEGER,
    chk      INTEGER,
    ein      INTEGER,
    eout     INTEGER
);

CREATE TABLE IF NOT EXISTS ways (
    gid          BIGINT PRIMARY KEY,
    source       BIGINT,
    target       BIGINT,
    cost         DOUBLE PRECISION,
    reverse_cost DOUBLE PRECISION,
    length_m     DOUBLE PRECISION,
    the_geom     GEOMETRY(LineString, 4326)
);

CREATE TABLE IF NOT EXISTS routing_graph_meta (
    id           BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    source_file  TEXT,
    imported_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    edge_count   INTEGER,
    vertex_count INTEGER
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM ways LIMIT 1) THEN
        RAISE NOTICE 'Road graph is empty; dispatch runs in degraded mode until a graph is imported or generated.';
    END IF;
END $$;
