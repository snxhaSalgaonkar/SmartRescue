-- Q4: dispatch_ambulance end-to-end benchmark (Architecture.md section 10.3).
--
-- Creates n_runs fresh reported incidents inside a transaction, dispatches
-- each one, measures wall-clock time per call with clock_timestamp(), prints
-- average / p95 / min / max in milliseconds, and then ROLLS BACK everything.
-- The seed database is therefore unchanged.
--
--   psql "$OWNER_DATABASE_URL" -f database/benchmark/q4_dispatch.sql \
--        > database/benchmark/results/q4_raw.txt 2>&1
--
-- Optional overrides: -v n_runs=100 -v dispatcher_id=2

\set ON_ERROR_STOP on
\pset pager off

\if :{?n_runs}
\else
  \set n_runs 100
\endif
\if :{?dispatcher_id}
\else
  \set dispatcher_id 2
\endif

\echo '===== Q4 dispatch_ambulance end-to-end ====='
\echo 'runs:' :n_runs 'dispatcher_id:' :dispatcher_id

BEGIN;

-- psql cannot interpolate :variables inside dollar-quoted DO bodies.
CREATE TEMP TABLE sr_bench_vars (n_runs INTEGER, dispatcher_id INTEGER);
INSERT INTO sr_bench_vars VALUES (:n_runs, :dispatcher_id);

DO $$
DECLARE
    v_i           INTEGER;
    v_n_runs      INTEGER;
    v_dispatcher  INTEGER;
    v_zone        INTEGER;
    v_pt          GEOGRAPHY;
    v_type        INTEGER;
    v_inc         INTEGER;
    v_t0          TIMESTAMPTZ;
    v_ms          DOUBLE PRECISION;
    v_times       DOUBLE PRECISION[] := ARRAY[]::DOUBLE PRECISION[];
BEGIN
    SELECT n_runs, dispatcher_id INTO v_n_runs, v_dispatcher FROM sr_bench_vars;

    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone, v_pt
      FROM zone z ORDER BY z.zone_id LIMIT 1;

    -- 'Chest pain' needs BLS or better (309 available ambulances in the seed).
    -- A stricter ALS+ type would run out of candidates before 100 dispatches.
    SELECT it.incident_type_id INTO v_type
      FROM incident_type it WHERE it.name = 'Chest pain';
    IF v_type IS NULL THEN
        SELECT it.incident_type_id INTO v_type
          FROM incident_type it ORDER BY it.incident_type_id LIMIT 1;
    END IF;

    FOR v_i IN 1..v_n_runs LOOP
        INSERT INTO incident
                (location, zone_id, incident_type_id, severity, reported_at, status)
        VALUES (v_pt, v_zone, v_type, 3, now(), 'reported')
        RETURNING incident_id INTO v_inc;

        v_t0 := clock_timestamp();
        PERFORM * FROM dispatch_ambulance(v_inc, v_dispatcher);
        v_ms := EXTRACT(EPOCH FROM (clock_timestamp() - v_t0)) * 1000;
        v_times := array_append(v_times, v_ms);
    END LOOP;

    RAISE NOTICE 'Q4 dispatch: runs=%, avg=% ms, p95=% ms, min=% ms, max=% ms',
        coalesce(array_length(v_times, 1), 0),
        round((SELECT avg(x) FROM unnest(v_times) AS x)::NUMERIC, 3),
        round((SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY x)
                 FROM unnest(v_times) AS x)::NUMERIC, 3),
        round((SELECT min(x) FROM unnest(v_times) AS x)::NUMERIC, 3),
        round((SELECT max(x) FROM unnest(v_times) AS x)::NUMERIC, 3);
END $$;

ROLLBACK;

\echo 'Q4 benchmark rolled back (seed database unchanged)'
