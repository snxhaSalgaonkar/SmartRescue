-- Q3: zone lookup by point with ST_Covers (Architecture.md section 10.3).
--
-- The seed only has 12 zones, so the planner will usually prefer a sequential
-- scan even when the GiST index exists.  Variant C forces the index by
-- disabling sequential scans, which makes the index path visible for the
-- write-up.
--
--   psql "$OWNER_DATABASE_URL" -f database/benchmark/q3_zone_lookup.sql \
--        > database/benchmark/results/q3_raw.txt 2>&1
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

\echo '===== Q3 zone lookup by point (ST_Covers) ====='
\echo 'query point (lon, lat):' :lon :lat

ANALYZE zone;

\echo '--- Variant A: index disabled (enable_indexscan=off, enable_bitmapscan=off) ---'
SET enable_indexscan = off;
SET enable_bitmapscan = off;

EXPLAIN (ANALYZE, BUFFERS)
SELECT z.zone_id,
       z.name,
       z.parent_zone_id
  FROM zone z
 WHERE ST_Covers(z.boundary,
                 ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY);

\echo '--- Variant B: GiST enabled (default planner settings) ---'
RESET enable_indexscan;
RESET enable_bitmapscan;

EXPLAIN (ANALYZE, BUFFERS)
SELECT z.zone_id,
       z.name,
       z.parent_zone_id
  FROM zone z
 WHERE ST_Covers(z.boundary,
                 ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY);

\echo '--- Variant C: sequential scan disabled to force the GiST index path ---'
SET enable_seqscan = off;

EXPLAIN (ANALYZE, BUFFERS)
SELECT z.zone_id,
       z.name,
       z.parent_zone_id
  FROM zone z
 WHERE ST_Covers(z.boundary,
                 ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::GEOGRAPHY);

RESET enable_seqscan;
