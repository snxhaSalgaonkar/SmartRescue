-- Q1: nearest AVAILABLE ambulances to a point (Architecture.md section 10.3).
--
-- Variant A disables index scans/bitmap scans to force a sequential scan;
-- Variant B restores the default planner settings so GiST KNN ordering can be
-- used.  Run with psql and capture the output into results/q1_raw.txt.
--
--   psql "$OWNER_DATABASE_URL" -f database/benchmark/q1_nearest_ambulance.sql \
--        > database/benchmark/results/q1_raw.txt 2>&1
--
-- Optional overrides: -v lon=77.58 -v lat=12.96
-- Repeat each variant several times after ANALYZE and record the median.

\set ON_ERROR_STOP on
\pset pager off
\timing on

\if :{?lon}
\else
  \set lon 77.58
\endif
\if :{?lat}
\else
  \set lat 12.96
\endif

\echo '===== Q1 nearest available ambulances ====='
\echo 'query point (lon, lat):' :lon :lat

ANALYZE ambulance;
ANALYZE ambulance_type;

\echo '--- Variant A: index disabled (enable_indexscan=off, enable_bitmapscan=off) ---'
SET enable_indexscan = off;
SET enable_bitmapscan = off;

EXPLAIN (ANALYZE, BUFFERS)
SELECT a.ambulance_id,
       a.reg_no,
       t.name AS type_name,
       a.home_zone_id,
       ST_Distance(a.last_location,
                   ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY) AS distance_m
  FROM ambulance a
  JOIN ambulance_type t
    ON t.ambulance_type_id = a.ambulance_type_id
 WHERE a.status = 'available'
   AND t.level >= 2
 ORDER BY a.last_location <-> ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY
 LIMIT 10;

\echo '--- Variant B: GiST enabled (default planner settings) ---'
RESET enable_indexscan;
RESET enable_bitmapscan;

EXPLAIN (ANALYZE, BUFFERS)
SELECT a.ambulance_id,
       a.reg_no,
       t.name AS type_name,
       a.home_zone_id,
       ST_Distance(a.last_location,
                   ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY) AS distance_m
  FROM ambulance a
  JOIN ambulance_type t
    ON t.ambulance_type_id = a.ambulance_type_id
 WHERE a.status = 'available'
   AND t.level >= 2
 ORDER BY a.last_location <-> ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY
 LIMIT 10;

\echo '--- API-level check: find_nearest_ambulances() for a seeded reported incident ---'
\echo 'NOTE: EXPLAIN shows a Function Scan; use auto_explain to see the inner plan.'
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM find_nearest_ambulances(50001, 5, 3);
