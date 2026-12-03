-- 009_views_analytics.sql
-- AN1-AN5. All aggregation, percentiles, ranking and clustering happen in SQL.

-- AN1: response time (on_scene - reported) percentiles by zone and hour.
CREATE VIEW v_response_time_percentiles AS
SELECT z.name AS zone,
       EXTRACT(HOUR FROM i.reported_at)::INTEGER AS hour_of_day,
       COUNT(*)::BIGINT AS incidents,
       ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (
           ORDER BY EXTRACT(EPOCH FROM (a.on_scene_at - i.reported_at)))::NUMERIC, 1) AS p50_s,
       ROUND(PERCENTILE_CONT(0.9) WITHIN GROUP (
           ORDER BY EXTRACT(EPOCH FROM (a.on_scene_at - i.reported_at)))::NUMERIC, 1) AS p90_s,
       ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (
           ORDER BY EXTRACT(EPOCH FROM (a.on_scene_at - i.reported_at)))::NUMERIC, 1) AS p95_s
FROM assignment a
JOIN incident i ON i.incident_id = a.incident_id
JOIN zone z     ON z.zone_id = i.zone_id
WHERE a.on_scene_at IS NOT NULL
GROUP BY z.zone_id, z.name, EXTRACT(HOUR FROM i.reported_at);

-- AN2: hospital load ranking by occupancy.
CREATE VIEW v_hospital_load AS
SELECT h.hospital_id, h.name,
       SUM(hd.total_beds)::BIGINT AS total_beds,
       SUM(hd.available_beds)::BIGINT AS available_beds,
       ROUND(100.0 * (1 - SUM(hd.available_beds)::NUMERIC
             / NULLIF(SUM(hd.total_beds), 0)), 1) AS occupancy_pct,
       RANK() OVER (ORDER BY (1 - SUM(hd.available_beds)::NUMERIC
             / NULLIF(SUM(hd.total_beds), 0)) DESC) AS load_rank
FROM hospital h
JOIN hospital_department hd ON hd.hospital_id = h.hospital_id
GROUP BY h.hospital_id, h.name;

-- AN3: DBSCAN hotspots. Project geography to a metric SRID so eps is in metres.
CREATE FUNCTION incident_hotspots(
    p_days INTEGER DEFAULT 30, p_eps_m DOUBLE PRECISION DEFAULT 1000,
    p_min_points INTEGER DEFAULT 3, p_utm_srid INTEGER DEFAULT 32643)
RETURNS TABLE (cluster_id INTEGER, incidents BIGINT, centroid JSON)
LANGUAGE sql STABLE AS $$
    WITH pts AS (
        SELECT i.incident_id,
               ST_Transform(i.location::GEOMETRY, p_utm_srid) AS g
        FROM incident i
        WHERE i.reported_at >= now() - make_interval(days => p_days)
    ),
    clustered AS (
        SELECT p.incident_id, p.g,
               ST_ClusterDBSCAN(p.g, eps := p_eps_m, minpoints := p_min_points) OVER () AS cluster_id
        FROM pts p
    )
    SELECT c.cluster_id::INTEGER, COUNT(*)::BIGINT,
           ST_AsGeoJSON(ST_Transform(ST_Centroid(ST_Collect(c.g)), 4326))::JSON
    FROM clustered c
    WHERE c.cluster_id IS NOT NULL
    GROUP BY c.cluster_id
    ORDER BY COUNT(*) DESC;
$$;

-- AN5: ambulance utilisation from assignment time spans.
CREATE VIEW v_ambulance_utilisation AS
WITH spans AS (
    SELECT a.ambulance_id,
           MIN(a.dispatched_at) AS first_at,
           MAX(COALESCE(a.released_at, a.arrived_at, a.dispatched_at)) AS last_at,
           SUM(EXTRACT(EPOCH FROM (
               COALESCE(a.released_at, a.arrived_at, a.dispatched_at) - a.dispatched_at))) AS busy_s,
           COUNT(*)::BIGINT AS assignments
    FROM assignment a
    GROUP BY a.ambulance_id
)
SELECT am.ambulance_id, am.reg_no, t.name AS type_name,
       COALESCE(sp.assignments, 0)::BIGINT AS assignments,
       COALESCE(sp.busy_s, 0)::BIGINT AS busy_seconds,
       CASE WHEN sp.last_at > sp.first_at
            THEN ROUND((100.0 * sp.busy_s
                 / EXTRACT(EPOCH FROM (sp.last_at - sp.first_at)))::NUMERIC, 1)
            ELSE 0 END AS utilisation_pct
FROM ambulance am
JOIN ambulance_type t ON t.ambulance_type_id = am.ambulance_type_id
LEFT JOIN spans sp ON sp.ambulance_id = am.ambulance_id;

-- AN4: rebuild any incident's timeline from status_log alone.
CREATE FUNCTION incident_timeline(p_incident_id INTEGER)
RETURNS TABLE (log_id BIGINT, entity_type VARCHAR, entity_id INTEGER,
               old_status VARCHAR, new_status VARCHAR, changed_at TIMESTAMPTZ,
               changed_by INTEGER, changed_by_name VARCHAR)
LANGUAGE sql STABLE AS $$
    SELECT sl.log_id, sl.entity_type, sl.entity_id, sl.old_status, sl.new_status,
           sl.changed_at, sl.changed_by, u.name
    FROM status_log sl
    LEFT JOIN app_user u ON u.user_id = sl.changed_by
    WHERE (sl.entity_type = 'incident' AND sl.entity_id = p_incident_id)
       OR (sl.entity_type = 'assignment' AND sl.entity_id IN (
            SELECT a.assignment_id FROM assignment a WHERE a.incident_id = p_incident_id))
       OR (sl.entity_type = 'ambulance' AND sl.entity_id IN (
            SELECT a.ambulance_id FROM assignment a WHERE a.incident_id = p_incident_id))
    ORDER BY sl.changed_at, sl.log_id;
$$;
