-- 010_roles_grants.sql
-- Least-privilege runtime role (AD13). The migration runner sets
-- app.app_password from APP_DB_PASSWORD before applying this file.

DO $$
DECLARE v_pw TEXT := current_setting('app.app_password', true);
BEGIN
    IF v_pw IS NULL OR v_pw = '' THEN
        RAISE EXCEPTION 'app.app_password must be set when applying 010_roles_grants.sql';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smartrescue_app') THEN
        EXECUTE format('CREATE ROLE smartrescue_app LOGIN PASSWORD %L', v_pw);
    ELSE
        EXECUTE format('ALTER ROLE smartrescue_app WITH LOGIN PASSWORD %L', v_pw);
    END IF;
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO smartrescue_app', current_database());
END $$;

GRANT USAGE ON SCHEMA public TO smartrescue_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO smartrescue_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO smartrescue_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO smartrescue_app;

-- Operational tables are read-only to the app; writes go through SECURITY DEFINER functions.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON incident, assignment, bed_reservation, status_log
    FROM smartrescue_app;
-- zone_neighbour is written only through add/remove_zone_neighbour functions.
REVOKE INSERT, UPDATE, DELETE ON zone_neighbour FROM smartrescue_app;

-- Simple admin master-data CRUD (Architecture §5.2) uses parameterised SQL.
GRANT INSERT, UPDATE, DELETE ON
    app_user, ambulance, ambulance_type, hospital, hospital_department,
    department, incident_type, zone
    TO smartrescue_app;

-- Internal SECURITY DEFINER helpers are not part of the API surface.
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
