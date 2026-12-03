-- 006_functions_dispatch.sql
-- Mutating dispatch functions. Every one is SECURITY DEFINER, pins search_path,
-- validates the acting user and role, and stamps app.current_user_id (AD13/AD14).
--
-- Custom SQLSTATE codes (Architecture.md §5.1):
--   SR001 no suitable ambulance | SR002 no suitable hospital
--   SR003 invalid transition    | SR004 not dispatchable / invalid state
--   SR005 forbidden             | SR006 not found          | SR007 validation

-- Shared actor check used by every mutating function.
CREATE FUNCTION fn_set_actor(p_user_id INTEGER, p_allowed_roles TEXT[])
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_role   TEXT;
    v_active BOOLEAN;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = 'SR005';
    END IF;
    SELECT u.role, u.is_active INTO v_role, v_active
    FROM app_user u WHERE u.user_id = p_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'User % does not exist', p_user_id USING ERRCODE = 'SR006';
    END IF;
    IF v_active IS NOT TRUE OR NOT (v_role = ANY(p_allowed_roles)) THEN
        RAISE EXCEPTION 'User % is not allowed to perform this action', p_user_id
            USING ERRCODE = 'SR005';
    END IF;
    PERFORM set_config('app.current_user_id', p_user_id::TEXT, true);
    RETURN v_role;
END;
$$;

-- F-D1/F-D2: register an incident. zone_id is filled by trigger T8 when NULL.
CREATE FUNCTION register_incident(
    p_lon DOUBLE PRECISION, p_lat DOUBLE PRECISION,
    p_incident_type_id INTEGER, p_severity INTEGER,
    p_user_id INTEGER, p_zone_id INTEGER DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_incident_id INTEGER;
BEGIN
    PERFORM fn_set_actor(p_user_id, ARRAY['dispatcher']);

    IF p_lon IS NULL OR p_lat IS NULL OR p_lon < -180 OR p_lon > 180
       OR p_lat < -90 OR p_lat > 90 THEN
        RAISE EXCEPTION 'Invalid coordinates' USING ERRCODE = 'SR007';
    END IF;
    IF p_severity IS NULL OR p_severity < 1 OR p_severity > 5 THEN
        RAISE EXCEPTION 'Severity must be between 1 and 5' USING ERRCODE = 'SR007';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM incident_type it WHERE it.incident_type_id = p_incident_type_id) THEN
        RAISE EXCEPTION 'Incident type % does not exist', p_incident_type_id USING ERRCODE = 'SR006';
    END IF;
    IF p_zone_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM zone z WHERE z.zone_id = p_zone_id) THEN
        RAISE EXCEPTION 'Zone % does not exist', p_zone_id USING ERRCODE = 'SR006';
    END IF;

    INSERT INTO incident AS i (location, zone_id, incident_type_id, severity, reported_by, status)
    VALUES (ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::GEOGRAPHY,
            p_zone_id, p_incident_type_id, p_severity, p_user_id, 'reported')
    RETURNING i.incident_id INTO v_incident_id;

    RETURN v_incident_id;
END;
$$;

-- F-D4/BR1/BR4/BR6/BR12: the core dispatch transaction.
-- Locks incident -> ambulance (SKIP LOCKED) -> bed row, in that order.
CREATE FUNCTION dispatch_ambulance(p_incident_id INTEGER, p_dispatcher_id INTEGER)
RETURNS TABLE (
    assignment_id INTEGER, incident_id INTEGER,
    ambulance_id INTEGER, reg_no VARCHAR, ambulance_type VARCHAR, distance_m DOUBLE PRECISION,
    hospital_id INTEGER, hospital_name VARCHAR, dept_id INTEGER,
    available_beds INTEGER, hospital_distance_m DOUBLE PRECISION, status VARCHAR
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_incident        incident%ROWTYPE;
    v_active          INTEGER;
    v_amb             RECORD;
    v_hosp            RECORD;
    v_locked          INTEGER;
    v_amb_id          INTEGER;
    v_amb_reg         VARCHAR(20);
    v_amb_type        VARCHAR(20);
    v_amb_dist        DOUBLE PRECISION;
    v_hosp_id         INTEGER;
    v_hosp_name       VARCHAR(150);
    v_dept_id         INTEGER;
    v_hosp_dist       DOUBLE PRECISION;
    v_free_beds       INTEGER;
    v_assignment_id   INTEGER;
BEGIN
    PERFORM fn_set_actor(p_dispatcher_id, ARRAY['dispatcher']);

    -- 1. Lock the incident (AD10: at most one active assignment per incident).
    SELECT i.* INTO v_incident FROM incident i WHERE i.incident_id = p_incident_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Incident % not found', p_incident_id USING ERRCODE = 'SR006';
    END IF;
    IF v_incident.status <> 'reported' THEN
        RAISE EXCEPTION 'Incident % is not in reported state', p_incident_id USING ERRCODE = 'SR004';
    END IF;
    SELECT 1 INTO v_active FROM assignment a
    WHERE a.incident_id = p_incident_id
      AND a.status IN ('dispatched','on_scene','transporting','arrived') LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'Incident % already has an active assignment', p_incident_id
            USING ERRCODE = 'SR004';
    END IF;

    -- 2. Claim the first rank-ordered ambulance we can actually lock (BR1, BR6).
    FOR v_amb IN SELECT * FROM find_nearest_ambulances(p_incident_id, 20, 3) LOOP
        SELECT 1 INTO v_locked FROM ambulance a
        WHERE a.ambulance_id = v_amb.ambulance_id AND a.status = 'available'
        FOR UPDATE SKIP LOCKED;
        IF FOUND THEN
            v_amb_id   := v_amb.ambulance_id;
            v_amb_reg  := v_amb.reg_no;
            v_amb_type := v_amb.type_name;
            v_amb_dist := v_amb.distance_m;
            EXIT;
        END IF;
    END LOOP;
    IF v_amb_id IS NULL THEN
        RAISE EXCEPTION 'No suitable ambulance available' USING ERRCODE = 'SR001';
    END IF;

    -- 3. Atomically claim a bed at the best ranked hospital (BR5, BR12).
    FOR v_hosp IN SELECT * FROM recommend_hospitals(p_incident_id, 10, 0.7, 0.3) LOOP
        UPDATE hospital_department hd
        SET available_beds = hd.available_beds - 1
        WHERE hd.hospital_id = v_hosp.hospital_id
          AND hd.dept_id = v_hosp.dept_id
          AND hd.available_beds > 0
        RETURNING hd.available_beds INTO v_free_beds;
        IF FOUND THEN
            v_hosp_id   := v_hosp.hospital_id;
            v_hosp_name := v_hosp.name;
            v_dept_id   := v_hosp.dept_id;
            v_hosp_dist := v_hosp.distance_m;
            EXIT;
        END IF;
    END LOOP;
    IF v_hosp_id IS NULL THEN
        RAISE EXCEPTION 'No hospital with the required department and a free bed'
            USING ERRCODE = 'SR002';
    END IF;

    -- 4. Create the assignment + reservation and move all three statuses.
    INSERT INTO assignment AS a (incident_id, ambulance_id, hospital_id, assigned_by, status)
    VALUES (p_incident_id, v_amb_id, v_hosp_id, p_dispatcher_id, 'dispatched')
    RETURNING a.assignment_id INTO v_assignment_id;

    INSERT INTO bed_reservation AS br (assignment_id, hospital_id, dept_id, status)
    VALUES (v_assignment_id, v_hosp_id, v_dept_id, 'reserved');

    UPDATE ambulance a SET status = 'dispatched' WHERE a.ambulance_id = v_amb_id;
    UPDATE incident i SET status = 'dispatched' WHERE i.incident_id = p_incident_id;

    RETURN QUERY
    SELECT v_assignment_id, p_incident_id, v_amb_id, v_amb_reg, v_amb_type, v_amb_dist,
           v_hosp_id, v_hosp_name, v_dept_id, v_free_beds, v_hosp_dist, 'dispatched'::VARCHAR;
END;
$$;

-- F-D9: cancel an incident, releasing any active assignment and bed (AD6).
-- p_reason is accepted for API compatibility; status_log has no reason column
-- in the authoritative schema, so the transition itself is the audit record.
CREATE FUNCTION cancel_incident(p_incident_id INTEGER, p_user_id INTEGER,
                                p_reason TEXT DEFAULT NULL)
RETURNS TABLE (incident_id INTEGER, status VARCHAR, cancelled_assignment_id INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_incident      incident%ROWTYPE;
    v_assignment    assignment%ROWTYPE;
    v_res           bed_reservation%ROWTYPE;
    v_cancelled_id  INTEGER;
BEGIN
    PERFORM fn_set_actor(p_user_id, ARRAY['dispatcher']);

    SELECT i.* INTO v_incident FROM incident i WHERE i.incident_id = p_incident_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Incident % not found', p_incident_id USING ERRCODE = 'SR006';
    END IF;
    IF v_incident.status IN ('closed','cancelled') THEN
        RAISE EXCEPTION 'Incident % is already final', p_incident_id USING ERRCODE = 'SR004';
    END IF;

    SELECT a.* INTO v_assignment FROM assignment a
    WHERE a.incident_id = p_incident_id
      AND a.status IN ('dispatched','on_scene','transporting','arrived')
    FOR UPDATE;

    IF FOUND THEN
        v_cancelled_id := v_assignment.assignment_id;
        UPDATE assignment a SET status = 'cancelled' WHERE a.assignment_id = v_cancelled_id;

        SELECT br.* INTO v_res FROM bed_reservation br
        WHERE br.assignment_id = v_cancelled_id AND br.status = 'reserved' FOR UPDATE;
        IF FOUND THEN
            UPDATE bed_reservation br
            SET status = 'cancelled', released_at = now()
            WHERE br.reservation_id = v_res.reservation_id;
            -- AD6: cancellation returns the bed.
            UPDATE hospital_department hd
            SET available_beds = LEAST(hd.available_beds + 1, hd.total_beds)
            WHERE hd.hospital_id = v_res.hospital_id AND hd.dept_id = v_res.dept_id;
        END IF;

        UPDATE ambulance a SET status = 'available'
        WHERE a.ambulance_id = v_assignment.ambulance_id
          AND NOT EXISTS (SELECT 1 FROM assignment a2
                          WHERE a2.ambulance_id = v_assignment.ambulance_id
                            AND a2.status IN ('dispatched','on_scene','transporting','arrived'));
    END IF;

    UPDATE incident i SET status = 'cancelled', closed_at = now()
    WHERE i.incident_id = p_incident_id;

    RETURN QUERY SELECT p_incident_id, 'cancelled'::VARCHAR, v_cancelled_id;
END;
$$;
