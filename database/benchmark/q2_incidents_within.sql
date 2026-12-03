-- Q2: incidents within 2 km of a point using ST_DWithin (Architecture.md 10.3).
--
-- Variant A disables index scans/bitmap scans; Variant B allows the GiST index
-- on incident.location to serve the KNN / DWithin predicate.
--
--   psql "$OWNER_DATABASE_URL" -f database/benchmark/q2_incidents_within.sql \
--        > database/benchmark/results/q2_raw.txt 2>&1
--
-- Optional overrides: -v lon=77.58 -v lat=12.96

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

\echo '===== Q2 incidents within 2 km ====='
\echo 'query point (lon, lat):' :lon :lat
\echo 'radius: 2000 metres'

ANALYZE incident;

\echo '--- Variant A: index disabled (enable_indexscan=off, enable_bitmapscan=off) ---'
SET enable_indexscan = off;
SET enable_bitmapscan = off;

EXPLAIN (ANALYZE, BUFFERS)
SELECT i.incident_id,
       i.reported_at,
       i.status,
       i.severity,
       ST_Distance(i.location,
                   ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY) AS distance_m
  FROM incident i
 WHERE ST_DWithin(i.location,
                  ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY, 2000)
 ORDER BY i.location <-> ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY
 LIMIT 50;

\echo '--- Variant B: GiST enabled (default planner settings) ---'
RESET enable_indexscan;
RESET enable_bitmapscan;

EXPLAIN (ANALYZE, BUFFERS)
SELECT i.incident_id,
       i.reported_at,
       i.status,
       i.severity,
       ST_Distance(i.location,
                   ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY) AS distance_m
  FROM incident i
 WHERE ST_DWithin(i.location,
                  ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY, 2000)
 ORDER BY i.location <-> ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY
 LIMIT 50;
