-- 016_v2_indexes.sql
-- V2 lookup paths: public tracking token, dispatch freshness, readiness, graph.

-- Public tracking resolves one incident by an unguessable token.
CREATE UNIQUE INDEX IF NOT EXISTS uq_incident_tracking_token
    ON incident (tracking_token)
    WHERE tracking_token IS NOT NULL;

-- Dispatch scans only available ambulances with a position, then filters freshness.
CREATE INDEX IF NOT EXISTS idx_ambulance_dispatchable
    ON ambulance (last_ping_at DESC)
    WHERE status = 'available' AND last_location IS NOT NULL;

-- Hospital "prepare to receive" status is read with the incoming list.
CREATE INDEX IF NOT EXISTS idx_assignment_prepared
    ON assignment (hospital_id, hospital_prepared_at)
    WHERE status IN ('dispatched','on_scene','transporting','arrived');

-- Road graph indexes used by fn_snap_vertex, pgr_dijkstra and route geometry.
CREATE INDEX IF NOT EXISTS idx_ways_vertices_geom
    ON ways_vertices_pgr USING GIST (the_geom);
CREATE INDEX IF NOT EXISTS idx_ways_geom
    ON ways USING GIST (the_geom);
CREATE INDEX IF NOT EXISTS idx_ways_source ON ways (source);
CREATE INDEX IF NOT EXISTS idx_ways_target ON ways (target);
