-- 014_v2_functions_search.sql
-- V2 read-only routing and ranking helpers.
--
-- Pipeline: GiST straight-line shortlist -> pgRouting travel time -> order.
-- If the graph is missing, a point cannot be snapped, or no path exists, the
-- callers receive fallback rows / no row and mark the response degraded.

-- Per-session V2 settings. The backend sets smartrescue.* GUCs on each pooled
-- connection; a missing value falls back to the documented default.
CREATE OR REPLACE FUNCTION v2_config_bool(p_key TEXT, p_default BOOLEAN)
RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
    SELECT CASE lower(trim(COALESCE(current_setting('smartrescue.' || p_key, true), '')))
               WHEN 'true'  THEN TRUE
               WHEN 't'     THEN TRUE
               WHEN 'yes'   THEN TRUE
               WHEN 'on'    THEN TRUE
               WHEN '1'     THEN TRUE
               WHEN 'false' THEN FALSE
               WHEN 'f'     THEN FALSE
               WHEN 'no'    THEN FALSE
               WHEN 'off'   THEN FALSE
               WHEN '0'     THEN FALSE
               ELSE p_default
           END;
$$;

CREATE OR REPLACE FUNCTION v2_config_int(p_key TEXT, p_default INTEGER)
RETURNS INTEGER
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        NULLIF(regexp_replace(
            COALESCE(current_setting('smartrescue.' || p_key, true), ''), '\D', '', 'g'), '')::INTEGER,
        p_default
    );
$$;

-- Nearest graph vertex. Returns NULL when no graph is loaded.
CREATE OR REPLACE FUNCTION fn_snap_vertex(p_point GEOGRAPHY)
RETURNS BIGINT
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
    v_id BIGINT;
BEGIN
    IF p_point IS NULL OR to_regclass('public.ways_vertices_pgr') IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT v.id INTO v_id
    FROM ways_vertices_pgr v
    WHERE v.the_geom IS NOT NULL
    ORDER BY v.the_geom <-> p_point::geometry
    LIMIT 1;
    RETURN v_id;
END;
$$;

-- One point-to-point route using pgRouting. Cost is seconds, distance metres.
-- Returns no row when routing is unavailable or no path exists.
CREATE OR REPLACE FUNCTION fn_road_route(p_from GEOGRAPHY, p_to GEOGRAPHY)
RETURNS TABLE (travel_time_s DOUBLE PRECISION, distance_m DOUBLE PRECISION,
               route_geom GEOMETRY)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
    v_from BIGINT;
    v_to   BIGINT;
BEGIN
    IF p_from IS NULL OR p_to IS NULL
       OR to_regclass('public.ways') IS NULL
       OR to_regclass('public.ways_vertices_pgr') IS NULL
       OR to_regprocedure('public.pgr_dijkstra(text,bigint,bigint,boolean)') IS NULL THEN
        RETURN;
    END IF;

    v_from := fn_snap_vertex(p_from);
    v_to   := fn_snap_vertex(p_to);
    IF v_from IS NULL OR v_to IS NULL THEN
        RETURN;
    END IF;

    IF v_from = v_to THEN
        RETURN QUERY SELECT 0::DOUBLE PRECISION, 0::DOUBLE PRECISION, NULL::GEOMETRY;
        RETURN;
    END IF;

    RETURN QUERY
    WITH p AS (
        SELECT *
        FROM pgr_dijkstra(
            'SELECT gid AS id, source, target, cost, reverse_cost FROM ways',
            v_from, v_to, directed := true
        )
    ),
    stats AS (
        SELECT COUNT(*) FILTER (WHERE p.edge <> -1) AS traversed,
               COALESCE(SUM(w.cost)      FILTER (WHERE p.edge <> -1), 0)::DOUBLE PRECISION AS t,
               COALESCE(SUM(w.length_m)  FILTER (WHERE p.edge <> -1), 0)::DOUBLE PRECISION AS d
        FROM p
        LEFT JOIN ways w ON w.gid = p.edge
    ),
    line AS (
        SELECT ST_SetSRID(ST_MakeLine(v.the_geom ORDER BY p.path_seq), 4326) AS g
        FROM p
        JOIN ways_vertices_pgr v ON v.id = p.node
    )
    SELECT s.t, s.d, l.g
    FROM stats s CROSS JOIN line l
    WHERE s.traversed > 0;
END;
$$;

-- Cost from a set of origins to one destination. Used by benchmarks/tools;
-- the dispatch path calls fn_road_route per shortlisted candidate instead.
CREATE OR REPLACE FUNCTION fn_road_matrix(p_from GEOGRAPHY[], p_to GEOGRAPHY)
RETURNS TABLE (from_idx INTEGER, travel_time_s DOUBLE PRECISION,
               distance_m DOUBLE PRECISION)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
    i INTEGER;
    r RECORD;
BEGIN
    IF p_from IS NULL THEN
        RETURN;
    END IF;
    FOR i IN 1..COALESCE(array_length(p_from, 1), 0) LOOP
        SELECT * INTO r FROM fn_road_route(p_from[i], p_to);
        IF FOUND THEN
            from_idx := i;
            travel_time_s := r.travel_time_s;
            distance_m := r.distance_m;
            RETURN NEXT;
        END IF;
    END LOOP;
END;
$$;

-- Stage 1 ambulance candidates: available, type-suitable, fresh, GiST KNN.
CREATE OR REPLACE FUNCTION find_ambulance_shortlist(
    p_incident_id INTEGER, p_limit INTEGER DEFAULT 10,
    p_fresh_seconds INTEGER DEFAULT 60)
RETURNS TABLE (
    ambulance_id INTEGER, reg_no VARCHAR, type_name VARCHAR,
    home_zone_id INTEGER, distance_m DOUBLE PRECISION,
    last_ping_at TIMESTAMPTZ, accuracy_m DOUBLE PRECISION,
    last_location GEOGRAPHY, zone_depth INTEGER)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
    WITH RECURSIVE inc AS (
        SELECT i.location, i.zone_id, amt.level AS min_level
        FROM incident i
        JOIN incident_type it   ON it.incident_type_id = i.incident_type_id
        JOIN ambulance_type amt ON amt.ambulance_type_id = it.min_ambulance_type_id
        WHERE i.incident_id = p_incident_id
    ),
    zone_search (zone_id, depth) AS (
        SELECT i.zone_id, 0 FROM inc i
        UNION
        SELECT zn.neighbour_zone_id, zs.depth + 1
        FROM zone_search zs
        JOIN zone_neighbour zn ON zn.zone_id = zs.zone_id
        WHERE zs.depth < 3
    ),
    zones AS (
        SELECT zs.zone_id, MIN(zs.depth) AS depth
        FROM zone_search zs GROUP BY zs.zone_id
    ),
    params AS (
        SELECT GREATEST(COALESCE(p_fresh_seconds, 60), 0) AS fresh_seconds
    )
    SELECT a.ambulance_id, a.reg_no, t.name, a.home_zone_id,
           ST_Distance(a.last_location, i.location) AS distance_m,
           a.last_ping_at, a.location_accuracy_m, a.last_location,
           COALESCE(z.depth, 99) AS zone_depth
    FROM inc i
    CROSS JOIN params p
    JOIN ambulance a      ON a.status = 'available'
                         AND a.last_location IS NOT NULL
                         AND a.last_ping_at >= now() - make_interval(secs => p.fresh_seconds)
    JOIN ambulance_type t ON t.ambulance_type_id = a.ambulance_type_id
                         AND t.level >= i.min_level
    LEFT JOIN zones z     ON z.zone_id = a.home_zone_id
    ORDER BY a.last_location <-> i.location
    LIMIT GREATEST(COALESCE(p_limit, 10), 0);
$$;

-- Stage 2 ambulance ranking: road travel time for the shortlist.
-- Rows that route successfully sort first and carry rank_source='road';
-- remaining rows keep the V1 zone/distance order and mark 'fallback'.
CREATE OR REPLACE FUNCTION find_ambulances_ranked(
    p_incident_id INTEGER, p_limit INTEGER DEFAULT 10,
    p_fresh_seconds INTEGER DEFAULT 60)
RETURNS TABLE (
    ambulance_id INTEGER, reg_no VARCHAR, type_name VARCHAR,
    home_zone_id INTEGER, distance_m DOUBLE PRECISION,
    travel_time_s DOUBLE PRECISION, road_distance_m DOUBLE PRECISION,
    last_ping_at TIMESTAMPTZ, accuracy_m DOUBLE PRECISION,
    route_geom GEOMETRY, rank_source TEXT, zone_depth INTEGER)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
    v_incident GEOGRAPHY;
    v_routing  BOOLEAN := v2_config_bool('routing_enabled', TRUE);
BEGIN
    SELECT i.location INTO v_incident FROM incident i WHERE i.incident_id = p_incident_id;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF NOT v_routing THEN
        RETURN QUERY
        SELECT s.ambulance_id, s.reg_no, s.type_name, s.home_zone_id, s.distance_m,
               NULL::DOUBLE PRECISION, NULL::DOUBLE PRECISION, s.last_ping_at,
               s.accuracy_m, NULL::GEOMETRY, 'fallback'::TEXT, s.zone_depth
        FROM find_ambulance_shortlist(p_incident_id, p_limit, p_fresh_seconds) s
        ORDER BY s.zone_depth, s.distance_m;
        RETURN;
    END IF;

    RETURN QUERY
    WITH short AS (
        SELECT * FROM find_ambulance_shortlist(p_incident_id, p_limit, p_fresh_seconds)
    ),
    routed AS (
        SELECT s.*, r.travel_time_s, r.distance_m AS road_distance_m, r.route_geom
        FROM short s
        LEFT JOIN LATERAL fn_road_route(s.last_location, v_incident) r ON TRUE
    )
    SELECT r.ambulance_id, r.reg_no, r.type_name, r.home_zone_id, r.distance_m,
           r.travel_time_s, r.road_distance_m, r.last_ping_at, r.accuracy_m,
           r.route_geom,
           CASE WHEN r.travel_time_s IS NOT NULL THEN 'road'::TEXT ELSE 'fallback'::TEXT END,
           r.zone_depth
    FROM routed r
    ORDER BY r.travel_time_s NULLS LAST, r.zone_depth, r.distance_m;
END;
$$;

-- Stage 1 hospital shortlist is the 5 nearest by straight-line distance;
-- stage 2 orders by incident -> hospital road time with occupancy tie-break.
CREATE OR REPLACE FUNCTION find_hospitals_ranked(
    p_incident_id INTEGER, p_limit INTEGER DEFAULT 5,
    p_w_dist DOUBLE PRECISION DEFAULT 0.7, p_w_beds DOUBLE PRECISION DEFAULT 0.3)
RETURNS TABLE (
    hospital_id INTEGER, name VARCHAR, dept_id INTEGER,
    available_beds INTEGER, total_beds INTEGER,
    distance_m DOUBLE PRECISION, travel_time_s DOUBLE PRECISION,
    road_distance_m DOUBLE PRECISION, score DOUBLE PRECISION, rank_source TEXT)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
    v_incident GEOGRAPHY;
    v_routing  BOOLEAN := v2_config_bool('routing_enabled', TRUE);
BEGIN
    SELECT i.location INTO v_incident FROM incident i WHERE i.incident_id = p_incident_id;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF NOT v_routing THEN
        RETURN QUERY
        WITH inc AS (
            SELECT i.location, it.required_dept_id
            FROM incident i
            JOIN incident_type it ON it.incident_type_id = i.incident_type_id
            WHERE i.incident_id = p_incident_id
        ),
        cand AS (
            SELECT h.hospital_id, h.name, hd.dept_id, hd.available_beds, hd.total_beds,
                   h.location,
                   ST_Distance(h.location, i.location) AS distance_m
            FROM inc i
            JOIN hospital_department hd ON hd.dept_id = i.required_dept_id
                                        AND hd.available_beds > 0
            JOIN hospital h ON h.hospital_id = hd.hospital_id AND h.is_active
            ORDER BY ST_Distance(h.location, i.location)
            LIMIT GREATEST(COALESCE(p_limit, 5), 0)
        ),
        scored AS (
            SELECT c.*,
                   p_w_dist * COALESCE(c.distance_m / NULLIF(MAX(c.distance_m) OVER (), 0), 0)
                 + p_w_beds * (1 - c.available_beds::DOUBLE PRECISION / NULLIF(c.total_beds, 0)) AS score
            FROM cand c
        )
        SELECT s.hospital_id, s.name, s.dept_id, s.available_beds, s.total_beds,
               s.distance_m, NULL::DOUBLE PRECISION, NULL::DOUBLE PRECISION, s.score,
               'fallback'::TEXT
        FROM scored s
        ORDER BY s.score, s.distance_m;
        RETURN;
    END IF;

    RETURN QUERY
    WITH inc AS (
        SELECT i.location, it.required_dept_id
        FROM incident i
        JOIN incident_type it ON it.incident_type_id = i.incident_type_id
        WHERE i.incident_id = p_incident_id
    ),
    cand AS (
        SELECT h.hospital_id, h.name, hd.dept_id, hd.available_beds, hd.total_beds,
               h.location,
               ST_Distance(h.location, i.location) AS distance_m
        FROM inc i
        JOIN hospital_department hd ON hd.dept_id = i.required_dept_id
                                    AND hd.available_beds > 0
        JOIN hospital h ON h.hospital_id = hd.hospital_id AND h.is_active
        ORDER BY ST_Distance(h.location, i.location)
        LIMIT GREATEST(COALESCE(p_limit, 5), 0)
    ),
    scored AS (
        SELECT c.*,
               p_w_dist * COALESCE(c.distance_m / NULLIF(MAX(c.distance_m) OVER (), 0), 0)
             + p_w_beds * (1 - c.available_beds::DOUBLE PRECISION / NULLIF(c.total_beds, 0)) AS score
        FROM cand c
    ),
    routed AS (
        SELECT s.*, r.travel_time_s, r.distance_m AS road_distance_m
        FROM scored s
        LEFT JOIN LATERAL fn_road_route(v_incident, s.location) r ON TRUE
    )
    SELECT r.hospital_id, r.name, r.dept_id, r.available_beds, r.total_beds,
           r.distance_m, r.travel_time_s, r.road_distance_m, r.score,
           CASE WHEN r.travel_time_s IS NOT NULL THEN 'road'::TEXT ELSE 'fallback'::TEXT END
    FROM routed r
    ORDER BY r.travel_time_s NULLS LAST,
             (r.available_beds::DOUBLE PRECISION / NULLIF(r.total_beds, 0)) ASC,
             r.distance_m;
END;
$$;
