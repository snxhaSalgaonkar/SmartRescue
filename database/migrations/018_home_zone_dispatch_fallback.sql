-- Use each available ambulance's home-zone centre when its latest GPS position
-- is missing or stale. This preserves type and availability checks while
-- allowing dispatch over the full service area when GPS is unavailable.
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
    ),
    eligible AS (
        SELECT a.ambulance_id, a.reg_no, t.name AS type_name, a.home_zone_id,
               a.last_ping_at, a.location_accuracy_m AS accuracy_m,
               COALESCE(
                   CASE WHEN a.last_location IS NOT NULL
                              AND a.last_ping_at >= now() - make_interval(secs => p.fresh_seconds)
                        THEN a.last_location END,
                   ST_PointOnSurface(z.boundary::geometry)::geography
               ) AS effective_location
        FROM ambulance a
        JOIN ambulance_type t ON t.ambulance_type_id = a.ambulance_type_id
        JOIN zone z ON z.zone_id = a.home_zone_id
        JOIN inc i ON t.level >= i.min_level
        CROSS JOIN params p
        WHERE a.status = 'available'
    )
    SELECT e.ambulance_id, e.reg_no, e.type_name, e.home_zone_id,
           ST_Distance(e.effective_location, i.location) AS distance_m,
           e.last_ping_at, e.accuracy_m, e.effective_location AS last_location,
           COALESCE(z.depth, 99) AS zone_depth
    FROM inc i
    CROSS JOIN eligible e
    LEFT JOIN zones z ON z.zone_id = e.home_zone_id
    ORDER BY e.effective_location <-> i.location
    LIMIT GREATEST(COALESCE(p_limit, 10), 0);
$$;
