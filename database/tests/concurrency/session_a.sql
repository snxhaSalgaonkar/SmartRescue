-- database/tests/concurrency/session_a.sql
-- One half of the manual two-session concurrency proof.  Run this file in a
-- separate psql session AT THE SAME TIME as session_b.sql.  Both sessions try
-- to dispatch the very same reported incident; exactly one must win.
--
-- Usage (terminal 1):
--   psql "$OWNER_DATABASE_URL" -v incident_id=50001 -v dispatcher_id=2 \
--        -f database/tests/concurrency/session_a.sql
-- Usage (terminal 2, started immediately afterwards):
--   psql "$OWNER_DATABASE_URL" -v incident_id=50001 -v dispatcher_id=3 \
--        -f database/tests/concurrency/session_b.sql
--
-- Both variables are optional: incident_id defaults to 50001 (a seeded
-- 'reported' incident) and dispatcher_id defaults to 2.  To make a fresh
-- reported incident first, run once from any psql session:
--   SELECT register_incident(77.58, 12.96, 1, 3, 2);  -- returns the new id
-- (incident type 1 = 'Cardiac arrest'; use its id from incident_type if your
-- seed differs.)
--
-- Expected output: one session prints SUCCESS, the other prints CONFLICT
-- (SR004), and the final SELECT shows exactly one active assignment.

\set ON_ERROR_STOP on
\pset pager off

\if :{?incident_id}
\else
  \set incident_id 50001
\endif
\if :{?dispatcher_id}
\else
  \set dispatcher_id 2
\endif

\echo 'SESSION A: dispatching incident' :incident_id 'as dispatcher' :dispatcher_id

-- psql does not interpolate :variables inside dollar-quoted DO bodies, so
-- hand the values over through a session-local temp table.
CREATE TEMP TABLE sr_dispatch_vars (incident_id INTEGER, dispatcher_id INTEGER);
INSERT INTO sr_dispatch_vars VALUES (:incident_id, :dispatcher_id);

DO $$
DECLARE
    v_inc  INTEGER;
    v_disp INTEGER;
BEGIN
    SELECT incident_id, dispatcher_id INTO v_inc, v_disp FROM sr_dispatch_vars;
    PERFORM * FROM dispatch_ambulance(v_inc, v_disp);
    RAISE NOTICE 'SESSION A: SUCCESS - dispatch committed for incident %', v_inc;
EXCEPTION
    WHEN SQLSTATE 'SR004' THEN
        RAISE NOTICE 'SESSION A: CONFLICT (SR004) - another dispatcher already won';
    WHEN SQLSTATE 'SR001' THEN
        RAISE NOTICE 'SESSION A: NO AMBULANCE (SR001) - no suitable free ambulance';
    WHEN SQLSTATE 'SR002' THEN
        RAISE NOTICE 'SESSION A: NO HOSPITAL (SR002) - no free bed in required department';
END $$;

SELECT i.incident_id,
       i.status,
       (SELECT count(*) FROM assignment a
         WHERE a.incident_id = i.incident_id
           AND a.status IN ('dispatched','on_scene','transporting','arrived'))
           AS active_assignments
  FROM incident i
 WHERE i.incident_id = (SELECT incident_id FROM sr_dispatch_vars);
