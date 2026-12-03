-- 005_functions_search.sql
-- Read-only, STABLE search/ranking functions. These are the "advanced SQL"
-- closest to the data: mutual aid via recursive CTE, type suitability, GiST
-- distance ordering and hospital scoring. They contain no side effects.

-- Nearest suitable available ambulance. Home zone ranks before neighbours
-- (BR10), and ambulance type level must meet the incident minimum (BR4).
-- ST_Distance on GEOGRAPHY returns metres.
CREATE FUNCTION find_nearest_ambulances(
    p_incident_id INTEGER, p_limit INTEGER DEFAULT 5, p_max_depth INTEGER DEFAULT 3)
RETURNS TABLE (ambulance_id INTEGER, reg_no VARCHAR, type_name VARCHAR,
               home_zone_id INTEGER, zone_depth INTEGER, distance_m DOUBLE PRECISION)
LANGUAGE sql STABLE AS $$
    WITH RECURSIVE inc AS (
        SELECT i.location, i.zone_id, amt.level AS min_level
        FROM incident i
        JOIN incident_type it   ON it.incident_type_id = i.incident_type_id
        JOIN ambulance_type amt ON amt.ambulance_type_id = it.min_ambulance_type_id
        WHERE i.incident_id = p_incident_id
    ),
    zone_search (zone_id, depth) AS (                      -- mutual aid (BR10)
        SELECT i.zone_id, 0 FROM inc i
        UNION
        SELECT zn.neighbour_zone_id, zs.depth + 1
        FROM zone_search zs
        JOIN zone_neighbour zn ON zn.zone_id = zs.zone_id
        WHERE zs.depth < p_max_depth
    ),
    zones AS (
        SELECT zs.zone_id, MIN(zs.depth) AS depth FROM zone_search zs GROUP BY zs.zone_id
    )
    SELECT a.ambulance_id, a.reg_no, t.name, a.home_zone_id, z.depth,
           ST_Distance(a.last_location, i.location) AS distance_m
    FROM inc i
    CROSS JOIN zones z
    JOIN ambulance a      ON a.home_zone_id = z.zone_id AND a.status = 'available'
    JOIN ambulance_type t ON t.ambulance_type_id = a.ambulance_type_id
                         AND t.level >= i.min_level      -- BR4
    ORDER BY z.depth, a.last_location <-> i.location
    LIMIT p_limit;
$$;

-- Ranked hospitals. A hospital is a candidate only if it has the incident
-- type's required department with at least one free bed (BR5). Lower score
-- is better: default 70% distance (normalised to the furthest candidate),
-- 30% occupancy.
CREATE FUNCTION recommend_hospitals(
    p_incident_id INTEGER, p_limit INTEGER DEFAULT 5,
    p_w_dist DOUBLE PRECISION DEFAULT 0.7, p_w_beds DOUBLE PRECISION DEFAULT 0.3)
RETURNS TABLE (hospital_id INTEGER, name VARCHAR, dept_id INTEGER,
               available_beds INTEGER, total_beds INTEGER,
               distance_m DOUBLE PRECISION, score DOUBLE PRECISION)
LANGUAGE sql STABLE AS $$
    WITH inc AS (
        SELECT i.location, it.required_dept_id
        FROM incident i
        JOIN incident_type it ON it.incident_type_id = i.incident_type_id
        WHERE i.incident_id = p_incident_id
    ),
    cand AS (
        SELECT h.hospital_id, h.name, hd.dept_id, hd.available_beds, hd.total_beds,
               ST_Distance(h.location, i.location) AS distance_m
        FROM inc i
        JOIN hospital_department hd ON hd.dept_id = i.required_dept_id
                                   AND hd.available_beds > 0          -- BR5
        JOIN hospital h ON h.hospital_id = hd.hospital_id AND h.is_active
    )
    SELECT c.hospital_id, c.name, c.dept_id, c.available_beds, c.total_beds, c.distance_m,
           p_w_dist * COALESCE(c.distance_m / NULLIF(MAX(c.distance_m) OVER (), 0), 0)
         + p_w_beds * (1 - c.available_beds::DOUBLE PRECISION / NULLIF(c.total_beds, 0)) AS score
    FROM cand c
    ORDER BY score
    LIMIT p_limit;
$$;
