-- 017_v2_grants.sql
-- New V2 objects are created after 010_roles_grants.sql, so their privileges
-- must be granted explicitly. Operational writes still go through functions.

GRANT SELECT ON ways, ways_vertices_pgr, routing_graph_meta TO smartrescue_app;

-- Per-session settings helpers used inside invoker-rights routing functions.
GRANT EXECUTE ON FUNCTION v2_config_bool(TEXT, BOOLEAN) TO smartrescue_app;
GRANT EXECUTE ON FUNCTION v2_config_int(TEXT, INTEGER) TO smartrescue_app;

-- Read-only ranking and tracking helpers used by the API.
GRANT EXECUTE ON FUNCTION find_ambulance_shortlist(INTEGER, INTEGER, INTEGER)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION find_ambulances_ranked(INTEGER, INTEGER, INTEGER)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION find_hospitals_ranked(INTEGER, INTEGER, DOUBLE PRECISION, DOUBLE PRECISION)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION fn_road_route(GEOGRAPHY, GEOGRAPHY)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION fn_snap_vertex(GEOGRAPHY)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION get_public_tracking(TEXT)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION ensure_tracking_token(INTEGER, INTEGER)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION set_tracking_expiry(INTEGER, INTEGER)
    TO smartrescue_app;

-- DROP + CREATE loses the ACL that 010 granted, so re-grant the recreated
-- public API functions explicitly.
GRANT EXECUTE ON FUNCTION register_incident(
    DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, INTEGER, INTEGER, INTEGER, TEXT)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION update_ambulance_location(
    INTEGER, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, DOUBLE PRECISION, VARCHAR,
    DOUBLE PRECISION, DOUBLE PRECISION)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION dispatch_ambulance(INTEGER, INTEGER)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION confirm_patient_arrival(INTEGER, INTEGER)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION cancel_incident(INTEGER, INTEGER, TEXT)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION mark_hospital_ready(INTEGER, INTEGER)
    TO smartrescue_app;

-- pgr_dijkstra is called by the invoker-rights routing function.
GRANT EXECUTE ON FUNCTION pgr_dijkstra(TEXT, BIGINT, BIGINT, BOOLEAN)
    TO smartrescue_app;

-- Internal helpers stay private to the definer functions.
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT p.oid::REGPROCEDURE AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname LIKE 'fn\_%' ESCAPE '\'
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM smartrescue_app', r.sig);
    END LOOP;
END $$;

-- Re-grant the two routing helpers that intentionally remain callable by the API.
GRANT EXECUTE ON FUNCTION fn_road_route(GEOGRAPHY, GEOGRAPHY)
    TO smartrescue_app;
GRANT EXECUTE ON FUNCTION fn_snap_vertex(GEOGRAPHY)
    TO smartrescue_app;
