-- 015_v2_functions_dispatch.sql
-- V2 dispatch, GPS metadata, readiness and public tracking functions.

-- ---- Tracking helpers ------------------------------------------------------

CREATE OR REPLACE FUNCTION set_tracking_expiry(
    p_incident_id INTEGER, p_ttl_hours INTEGER DEFAULT 24)
RETURNS TABLE (incident_id INTEGER, tracking_expires_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_exists  BOOLEAN;
    v_token   TEXT;
    v_expires TIMESTAMPTZ;
BEGIN
    SELECT TRUE, i.tracking_token, i.tracking_expires_at
    INTO v_exists, v_token, v_expires
    FROM incident i WHERE i.incident_id = p_incident_id;
    IF v_exists IS NOT TRUE THEN
        RAISE EXCEPTION 'Incident % not found', p_incident_id USING ERRCODE = 'SR006';
    END IF;

    IF v_token IS NOT NULL AND v_expires IS NULL THEN
        UPDATE incident i
        SET tracking_expires_at = now()
            + make_interval(hours => GREATEST(COALESCE(p_ttl_hours, 24), 1))
        WHERE i.incident_id = p_incident_id
        RETURNING i.tracking_expires_at INTO v_expires;
    END IF;

    RETURN QUERY SELECT p_incident_id, v_expires;
END;
$$;

CREATE OR REPLACE FUNCTION ensure_tracking_token(
    p_incident_id INTEGER, p_ttl_hours INTEGER DEFAULT 24)
RETURNS TABLE (incident_id INTEGER, tracking_token TEXT,
               tracking_expires_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_incident incident%ROWTYPE;
BEGIN
    SELECT i.* INTO v_incident FROM incident i
    WHERE i.incident_id = p_incident_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Incident % not found', p_incident_id USING ERRCODE = 'SR006';
    END IF;

    IF v_incident.tracking_token IS NULL THEN
        UPDATE incident i
        SET tracking_token = encode(gen_random_bytes(24), 'hex')
        WHERE i.incident_id = p_incident_id
        RETURNING i.tracking_token INTO v_incident.tracking_token;
    END IF;

    IF v_incident.status IN ('closed', 'cancelled')
       AND v_incident.tracking_expires_at IS NULL THEN
        UPDATE incident i
        SET tracking_expires_at = now()
            + make_interval(hours => GREATEST(COALESCE(p_ttl_hours, 24), 1))
        WHERE i.incident_id = p_incident_id
        RETURNING i.tracking_expires_at INTO v_incident.tracking_expires_at;
    END IF;

    RETURN QUERY SELECT v_incident.incident_id, v_incident.tracking_token,
                        v_incident.tracking_expires_at;
END;
$$;

-- Minimal public projection. Never returns names, phones, crew ids, hospital
-- names or exact coordinates. Unknown/expired tokens return no row.
CREATE OR REPLACE FUNCTION get_public_tracking(p_token TEXT)
RETURNS TABLE (incident_status VARCHAR, ambulance_status VARCHAR,
               target TEXT, eta_seconds INTEGER,
               last_update TIMESTAMPTZ, degraded BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    WITH inc AS (
        SELECT i.*
        FROM incident i
        WHERE p_token IS NOT NULL
          AND i.tracking_token = p_token
          AND (i.tracking_expires_at IS NULL OR i.tracking_expires_at > now())
    ),
    active AS (
        SELECT a.*
        FROM assignment a
        JOIN inc i ON i.incident_id = a.incident_id
        WHERE a.status IN ('dispatched','on_scene','transporting','arrived')
        ORDER BY a.dispatched_at DESC
        LIMIT 1
    ),
    joined AS (
        SELECT i.status AS incident_status,
               a.status AS assignment_status,
               am.status AS ambulance_status,
               am.last_location,
               COALESCE(am.last_ping_at, a.dispatched_at, i.reported_at) AS last_update,
               CASE WHEN a.status IN ('dispatched','on_scene') THEN 'scene'
                    WHEN a.status IN ('transporting','arrived') THEN 'hospital'
                    ELSE NULL END AS target,
               CASE WHEN a.status IN ('dispatched','on_scene') THEN i.location
                    WHEN a.status IN ('transporting','arrived') THEN h.location
                    ELSE NULL END AS target_location
        FROM inc i
        LEFT JOIN active a ON TRUE
        LEFT JOIN ambulance am ON am.ambulance_id = a.ambulance_id
        LEFT JOIN hospital h ON h.hospital_id = a.hospital_id
    ),
    routed AS (
        SELECT j.*, r.travel_time_s
        FROM joined j
        LEFT JOIN LATERAL fn_road_route(j.last_location, j.target_location) r
          ON v2_config_bool('routing_enabled', TRUE)
    )
    SELECT incident_status::VARCHAR, ambulance_status::VARCHAR, target,
           CASE WHEN target IS NULL OR last_location IS NULL THEN NULL
                WHEN travel_time_s IS NOT NULL
                    THEN ROUND(travel_time_s)::INTEGER
                WHEN v2_config_bool('routing_fallback_enabled', TRUE)
                    THEN ROUND(ST_Distance(last_location, target_location) / 8.33)::INTEGER
                ELSE NULL
           END AS eta_seconds,
           last_update,
           (target IS NOT NULL AND (travel_time_s IS NULL OR last_location IS NULL)) AS degraded
    FROM routed;
$$;

-- ---- Incident registration (token-aware) ----------------------------------

DROP FUNCTION IF EXISTS register_incident(
    DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, INTEGER, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION register_incident(
    p_lon DOUBLE PRECISION, p_lat DOUBLE PRECISION,
    p_incident_type_id INTEGER, p_severity INTEGER,
    p_user_id INTEGER, p_zone_id INTEGER DEFAULT NULL,
    p_tracking_token TEXT DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_incident_id INTEGER;
    v_token       TEXT := p_tracking_token;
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

    IF v_token IS NULL THEN
        v_token := encode(gen_random_bytes(24), 'hex');
    ELSIF length(v_token) < 32 THEN
        RAISE EXCEPTION 'Tracking token must be at least 32 characters' USING ERRCODE = 'SR007';
    END IF;

    INSERT INTO incident AS i
        (location, zone_id, incident_type_id, severity, reported_by, status, tracking_token)
    VALUES (ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::GEOGRAPHY,
            p_zone_id, p_incident_type_id, p_severity, p_user_id, 'reported', v_token)
    RETURNING i.incident_id INTO v_incident_id;

    RETURN v_incident_id;
END;
$$;

-- ---- Dispatch --------------------------------------------------------------

DROP FUNCTION IF EXISTS dispatch_ambulance(INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION dispatch_ambulance(
    p_incident_id INTEGER, p_dispatcher_id INTEGER)
RETURNS TABLE (
    assignment_id INTEGER, incident_id INTEGER,
    ambulance_id INTEGER, reg_no VARCHAR, ambulance_type VARCHAR,
    distance_m DOUBLE PRECISION, travel_time_s DOUBLE PRECISION,
    road_distance_m DOUBLE PRECISION, rank_source TEXT,
    hospital_id INTEGER, hospital_name VARCHAR, dept_id INTEGER,
    available_beds INTEGER, hospital_distance_m DOUBLE PRECISION,
    hospital_travel_time_s DOUBLE PRECISION,
    hospital_road_distance_m DOUBLE PRECISION,
    status VARCHAR)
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
    v_amb_time        DOUBLE PRECISION;
    v_amb_road        DOUBLE PRECISION;
    v_amb_route       GEOMETRY;
    v_amb_source      TEXT;
    v_hosp_id         INTEGER;
    v_hosp_name       VARCHAR(150);
    v_dept_id         INTEGER;
    v_hosp_dist       DOUBLE PRECISION;
    v_hosp_time       DOUBLE PRECISION;
    v_hosp_road       DOUBLE PRECISION;
    v_free_beds       INTEGER;
    v_assignment_id   INTEGER;
    v_fresh           INTEGER;
    v_amb_limit       INTEGER;
    v_hosp_limit      INTEGER;
BEGIN
    PERFORM fn_set_actor(p_dispatcher_id, ARRAY['dispatcher']);

    IF NOT v2_config_bool('routing_enabled', TRUE)
       AND NOT v2_config_bool('routing_fallback_enabled', TRUE) THEN
        RAISE EXCEPTION 'Routing is disabled and fallback is not allowed'
            USING ERRCODE = 'SR008';
    END IF;

    v_fresh      := GREATEST(v2_config_int('gps_freshness_seconds', 60), 0);
    v_amb_limit  := GREATEST(v2_config_int('ambulance_shortlist_size', 10), 1);
    v_hosp_limit := GREATEST(v2_config_int('hospital_shortlist_size', 5), 1);

    -- 1. Lock the incident (AD10: at most one active assignment per incident).
    SELECT i.* INTO v_incident FROM incident i
    WHERE i.incident_id = p_incident_id FOR UPDATE;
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

    -- 2. Claim the first rank-ordered, fresh, lockable ambulance (BR1, BR6).
    FOR v_amb IN SELECT * FROM find_ambulances_ranked(p_incident_id, v_amb_limit, v_fresh) LOOP
        SELECT 1 INTO v_locked FROM ambulance a
        WHERE a.ambulance_id = v_amb.ambulance_id AND a.status = 'available'
        FOR UPDATE SKIP LOCKED;
        IF FOUND THEN
            IF v_amb.rank_source = 'fallback'
               AND NOT v2_config_bool('routing_fallback_enabled', TRUE) THEN
                RAISE EXCEPTION 'No road route is available for a suitable ambulance'
                    USING ERRCODE = 'SR009';
            END IF;
            v_amb_id     := v_amb.ambulance_id;
            v_amb_reg    := v_amb.reg_no;
            v_amb_type   := v_amb.type_name;
            v_amb_dist   := v_amb.distance_m;
            v_amb_time   := v_amb.travel_time_s;
            v_amb_road   := v_amb.road_distance_m;
            v_amb_route  := v_amb.route_geom;
            v_amb_source := v_amb.rank_source;
            EXIT;
        END IF;
    END LOOP;
    IF v_amb_id IS NULL THEN
        RAISE EXCEPTION 'No suitable ambulance available' USING ERRCODE = 'SR001';
    END IF;

    -- 3. Atomically claim a bed at the best ranked hospital (BR5, BR12).
    FOR v_hosp IN SELECT * FROM find_hospitals_ranked(p_incident_id, v_hosp_limit, 0.7, 0.3) LOOP
        UPDATE hospital_department hd
        SET available_beds = hd.available_beds - 1
        WHERE hd.hospital_id = v_hosp.hospital_id
          AND hd.dept_id = v_hosp.dept_id
          AND hd.available_beds > 0
        RETURNING hd.available_beds INTO v_free_beds;
        IF FOUND THEN
            IF v_hosp.rank_source = 'fallback'
               AND NOT v2_config_bool('routing_fallback_enabled', TRUE) THEN
                RAISE EXCEPTION 'No road route is available for a suitable hospital'
                    USING ERRCODE = 'SR009';
            END IF;
            v_hosp_id   := v_hosp.hospital_id;
            v_hosp_name := v_hosp.name;
            v_dept_id   := v_hosp.dept_id;
            v_hosp_dist := v_hosp.distance_m;
            v_hosp_time := v_hosp.travel_time_s;
            v_hosp_road := v_hosp.road_distance_m;
            EXIT;
        END IF;
    END LOOP;
    IF v_hosp_id IS NULL THEN
        RAISE EXCEPTION 'No hospital with the required department and a free bed'
            USING ERRCODE = 'SR002';
    END IF;

    -- 4. Create the assignment + reservation and move all three statuses.
    INSERT INTO assignment AS a
        (incident_id, ambulance_id, hospital_id, assigned_by, status,
         road_distance_m, dispatch_eta_seconds, dispatch_route_geom,
         hospital_road_distance_m, hospital_eta_seconds)
    VALUES (p_incident_id, v_amb_id, v_hosp_id, p_dispatcher_id, 'dispatched',
            v_amb_road,
            CASE WHEN v_amb_time IS NOT NULL THEN ROUND(v_amb_time)::INTEGER END,
            v_amb_route,
            v_hosp_road,
            CASE WHEN v_hosp_time IS NOT NULL THEN ROUND(v_hosp_time)::INTEGER END)
    RETURNING a.assignment_id INTO v_assignment_id;

    INSERT INTO bed_reservation AS br (assignment_id, hospital_id, dept_id, status)
    VALUES (v_assignment_id, v_hosp_id, v_dept_id, 'reserved');

    UPDATE ambulance a SET status = 'dispatched' WHERE a.ambulance_id = v_amb_id;
    UPDATE incident i SET status = 'dispatched' WHERE i.incident_id = p_incident_id;

    RETURN QUERY
    SELECT v_assignment_id, p_incident_id, v_amb_id, v_amb_reg, v_amb_type,
           v_amb_dist, v_amb_time, v_amb_road, v_amb_source,
           v_hosp_id, v_hosp_name, v_dept_id, v_free_beds, v_hosp_dist,
           v_hosp_time, v_hosp_road, 'dispatched'::VARCHAR;
END;
$$;

-- ---- GPS location (extended) ----------------------------------------------

DROP FUNCTION IF EXISTS update_ambulance_location(
    INTEGER, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER);

CREATE OR REPLACE FUNCTION update_ambulance_location(
    p_ambulance_id INTEGER, p_lon DOUBLE PRECISION, p_lat DOUBLE PRECISION,
    p_user_id INTEGER, p_accuracy_m DOUBLE PRECISION DEFAULT NULL,
    p_source VARCHAR DEFAULT 'gps', p_heading_deg DOUBLE PRECISION DEFAULT NULL,
    p_speed_mps DOUBLE PRECISION DEFAULT NULL)
RETURNS TABLE (ambulance_id INTEGER, last_ping_at TIMESTAMPTZ,
               location_source VARCHAR, location_accuracy_m DOUBLE PRECISION)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_crew_amb INTEGER;
BEGIN
    PERFORM fn_set_actor(p_user_id, ARRAY['crew']);

    IF p_lon IS NULL OR p_lat IS NULL OR p_lon < -180 OR p_lon > 180
       OR p_lat < -90 OR p_lat > 90 THEN
        RAISE EXCEPTION 'Invalid coordinates' USING ERRCODE = 'SR007';
    END IF;
    IF p_source IS NOT NULL AND p_source NOT IN ('gps','manual') THEN
        RAISE EXCEPTION 'Location source must be gps or manual' USING ERRCODE = 'SR007';
    END IF;
    IF p_accuracy_m IS NOT NULL AND p_accuracy_m < 0 THEN
        RAISE EXCEPTION 'Accuracy must be non-negative' USING ERRCODE = 'SR007';
    END IF;
    IF p_heading_deg IS NOT NULL AND (p_heading_deg < 0 OR p_heading_deg > 360) THEN
        RAISE EXCEPTION 'Heading must be between 0 and 360' USING ERRCODE = 'SR007';
    END IF;
    IF p_speed_mps IS NOT NULL AND p_speed_mps < 0 THEN
        RAISE EXCEPTION 'Speed must be non-negative' USING ERRCODE = 'SR007';
    END IF;

    SELECT u.ambulance_id INTO v_crew_amb FROM app_user u WHERE u.user_id = p_user_id;
    IF v_crew_amb IS DISTINCT FROM p_ambulance_id THEN
        RAISE EXCEPTION 'You are not the crew of this ambulance' USING ERRCODE = 'SR005';
    END IF;

    UPDATE ambulance a
    SET last_location = ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::GEOGRAPHY,
        last_ping_at = now(),
        location_accuracy_m = p_accuracy_m,
        location_source = COALESCE(p_source, 'gps'),
        heading_deg = p_heading_deg,
        speed_mps = p_speed_mps
    WHERE a.ambulance_id = p_ambulance_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ambulance % not found', p_ambulance_id USING ERRCODE = 'SR006';
    END IF;

    RETURN QUERY SELECT a.ambulance_id, a.last_ping_at, a.location_source,
                        a.location_accuracy_m
    FROM ambulance a WHERE a.ambulance_id = p_ambulance_id;
END;
$$;

-- ---- Hospital readiness ----------------------------------------------------

CREATE OR REPLACE FUNCTION mark_hospital_ready(
    p_assignment_id INTEGER, p_user_id INTEGER)
RETURNS TABLE (assignment_id INTEGER, status VARCHAR,
               hospital_prepared_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_assignment assignment%ROWTYPE;
    v_user_hosp  INTEGER;
BEGIN
    PERFORM fn_set_actor(p_user_id, ARRAY['hospital_staff']);

    SELECT a.* INTO v_assignment FROM assignment a
    WHERE a.assignment_id = p_assignment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Assignment % not found', p_assignment_id USING ERRCODE = 'SR006';
    END IF;

    SELECT u.hospital_id INTO v_user_hosp FROM app_user u WHERE u.user_id = p_user_id;
    IF v_user_hosp IS DISTINCT FROM v_assignment.hospital_id THEN
        RAISE EXCEPTION 'This ambulance is not en route to your hospital' USING ERRCODE = 'SR005';
    END IF;
    IF v_assignment.status NOT IN ('dispatched','on_scene','transporting','arrived') THEN
        RAISE EXCEPTION 'Assignment % is not active', p_assignment_id USING ERRCODE = 'SR003';
    END IF;

    IF v_assignment.hospital_prepared_at IS NULL THEN
        UPDATE assignment a
        SET hospital_prepared_at = now(), hospital_prepared_by = p_user_id
        WHERE a.assignment_id = p_assignment_id;
    END IF;

    RETURN QUERY
    SELECT a.assignment_id, a.status, a.hospital_prepared_at
    FROM assignment a WHERE a.assignment_id = p_assignment_id;
END;
$$;

-- ---- Terminal transitions set the tracking expiry -------------------------
-- Bodies are otherwise identical to V1; only the tracking expiry is added.

CREATE OR REPLACE FUNCTION confirm_patient_arrival(
    p_assignment_id INTEGER, p_user_id INTEGER)
RETURNS TABLE (assignment_id INTEGER, status VARCHAR, released_at TIMESTAMPTZ,
               incident_id INTEGER, ambulance_id INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_assignment assignment%ROWTYPE;
    v_user_hosp INTEGER;
BEGIN
    PERFORM fn_set_actor(p_user_id, ARRAY['hospital_staff']);

    SELECT a.* INTO v_assignment FROM assignment a
    WHERE a.assignment_id = p_assignment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Assignment % not found', p_assignment_id USING ERRCODE = 'SR006';
    END IF;

    SELECT u.hospital_id INTO v_user_hosp FROM app_user u WHERE u.user_id = p_user_id;
    IF v_user_hosp IS DISTINCT FROM v_assignment.hospital_id THEN
        RAISE EXCEPTION 'This ambulance is not en route to your hospital' USING ERRCODE = 'SR005';
    END IF;
    IF v_assignment.status <> 'arrived' THEN
        RAISE EXCEPTION 'Assignment % is not in arrived state', p_assignment_id
            USING ERRCODE = 'SR003';
    END IF;

    UPDATE assignment a SET status = 'completed' WHERE a.assignment_id = p_assignment_id;
    UPDATE bed_reservation br
    SET status = 'released', released_at = now()
    WHERE br.assignment_id = p_assignment_id AND br.status = 'reserved';
    UPDATE ambulance a SET status = 'available'
    WHERE a.ambulance_id = v_assignment.ambulance_id
      AND NOT EXISTS (SELECT 1 FROM assignment a2
                      WHERE a2.ambulance_id = v_assignment.ambulance_id
                        AND a2.status IN ('dispatched','on_scene','transporting','arrived'));
    UPDATE incident i SET status = 'closed', closed_at = now()
    WHERE i.incident_id = v_assignment.incident_id;

    PERFORM set_tracking_expiry(
        v_assignment.incident_id,
        v2_config_int('tracking_token_ttl_hours', 24));

    RETURN QUERY
    SELECT a.assignment_id, a.status, a.released_at, a.incident_id, a.ambulance_id
    FROM assignment a WHERE a.assignment_id = p_assignment_id;
END;
$$;

CREATE OR REPLACE FUNCTION cancel_incident(
    p_incident_id INTEGER, p_user_id INTEGER, p_reason TEXT DEFAULT NULL)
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

    SELECT i.* INTO v_incident FROM incident i
    WHERE i.incident_id = p_incident_id FOR UPDATE;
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

    PERFORM set_tracking_expiry(
        p_incident_id, v2_config_int('tracking_token_ttl_hours', 24));

    RETURN QUERY SELECT p_incident_id, 'cancelled'::VARCHAR, v_cancelled_id;
END;
$$;
