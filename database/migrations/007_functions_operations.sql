-- 007_functions_operations.sql
-- Crew, hospital and admin write operations. All are SECURITY DEFINER and
-- re-check role + ownership from the acting user id (defence in depth).

-- F-C2/F-C3/BR14: crew progresses an assignment; trigger T7 stamps the
-- matching timestamp and validates the progression as well.
CREATE FUNCTION update_assignment_status(
    p_assignment_id INTEGER, p_new_status VARCHAR, p_user_id INTEGER)
RETURNS TABLE (assignment_id INTEGER, status VARCHAR,
               on_scene_at TIMESTAMPTZ, transporting_at TIMESTAMPTZ, arrived_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_assignment assignment%ROWTYPE;
    v_crew_amb  INTEGER;
BEGIN
    PERFORM fn_set_actor(p_user_id, ARRAY['crew']);

    IF p_new_status NOT IN ('on_scene','transporting','arrived') THEN
        RAISE EXCEPTION 'Invalid new assignment status %', p_new_status USING ERRCODE = 'SR007';
    END IF;

    SELECT a.* INTO v_assignment FROM assignment a
    WHERE a.assignment_id = p_assignment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Assignment % not found', p_assignment_id USING ERRCODE = 'SR006';
    END IF;

    SELECT u.ambulance_id INTO v_crew_amb FROM app_user u WHERE u.user_id = p_user_id;
    IF v_crew_amb IS DISTINCT FROM v_assignment.ambulance_id THEN
        RAISE EXCEPTION 'This assignment belongs to a different ambulance' USING ERRCODE = 'SR005';
    END IF;

    IF NOT ((v_assignment.status = 'dispatched' AND p_new_status = 'on_scene')
         OR (v_assignment.status = 'on_scene' AND p_new_status = 'transporting')
         OR (v_assignment.status = 'transporting' AND p_new_status = 'arrived')) THEN
        RAISE EXCEPTION 'Invalid status transition % -> %', v_assignment.status, p_new_status
            USING ERRCODE = 'SR003';
    END IF;

    UPDATE assignment a SET status = p_new_status WHERE a.assignment_id = p_assignment_id;
    -- arrived keeps the ambulance in transporting until hospital confirmation (§5.6).
    IF p_new_status IN ('on_scene','transporting') THEN
        UPDATE ambulance a SET status = p_new_status WHERE a.ambulance_id = v_assignment.ambulance_id;
    END IF;
    UPDATE incident i SET status = 'in_progress' WHERE i.incident_id = v_assignment.incident_id;

    RETURN QUERY
    SELECT a.assignment_id, a.status, a.on_scene_at, a.transporting_at, a.arrived_at
    FROM assignment a WHERE a.assignment_id = p_assignment_id;
END;
$$;

-- F-H3/AD6/AD9: hospital staff confirm arrival. The bed stays consumed;
-- the reservation becomes released and the whole response closes.
CREATE FUNCTION confirm_patient_arrival(p_assignment_id INTEGER, p_user_id INTEGER)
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

    RETURN QUERY
    SELECT a.assignment_id, a.status, a.released_at, a.incident_id, a.ambulance_id
    FROM assignment a WHERE a.assignment_id = p_assignment_id;
END;
$$;

-- F-C5/AD9: idle availability toggle only; requires no active assignment.
CREATE FUNCTION set_ambulance_availability(
    p_ambulance_id INTEGER, p_new_status VARCHAR, p_user_id INTEGER)
RETURNS TABLE (ambulance_id INTEGER, status VARCHAR)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_crew_amb INTEGER;
    v_active   INTEGER;
    v_has_pos  BOOLEAN;
BEGIN
    PERFORM fn_set_actor(p_user_id, ARRAY['crew']);

    IF p_new_status NOT IN ('available','out_of_service') THEN
        RAISE EXCEPTION 'Invalid ambulance status %', p_new_status USING ERRCODE = 'SR007';
    END IF;
    SELECT u.ambulance_id INTO v_crew_amb FROM app_user u WHERE u.user_id = p_user_id;
    IF v_crew_amb IS DISTINCT FROM p_ambulance_id THEN
        RAISE EXCEPTION 'You are not the crew of this ambulance' USING ERRCODE = 'SR005';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ambulance a WHERE a.ambulance_id = p_ambulance_id) THEN
        RAISE EXCEPTION 'Ambulance % not found', p_ambulance_id USING ERRCODE = 'SR006';
    END IF;
    SELECT 1 INTO v_active FROM assignment a
    WHERE a.ambulance_id = p_ambulance_id
      AND a.status IN ('dispatched','on_scene','transporting','arrived') LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'Ambulance has an active assignment' USING ERRCODE = 'SR003';
    END IF;
    IF p_new_status = 'available' THEN
        SELECT a.last_location IS NOT NULL INTO v_has_pos FROM ambulance a
        WHERE a.ambulance_id = p_ambulance_id;
        IF v_has_pos IS NOT TRUE THEN
            RAISE EXCEPTION 'Set a location before becoming available' USING ERRCODE = 'SR007';
        END IF;
    END IF;

    UPDATE ambulance a SET status = p_new_status WHERE a.ambulance_id = p_ambulance_id;
    RETURN QUERY SELECT a.ambulance_id, a.status FROM ambulance a
    WHERE a.ambulance_id = p_ambulance_id;
END;
$$;

-- F-C4: manual/simulated position update (no GPS hardware).
CREATE FUNCTION update_ambulance_location(
    p_ambulance_id INTEGER, p_lon DOUBLE PRECISION, p_lat DOUBLE PRECISION, p_user_id INTEGER)
RETURNS TABLE (ambulance_id INTEGER, last_ping_at TIMESTAMPTZ)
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
    SELECT u.ambulance_id INTO v_crew_amb FROM app_user u WHERE u.user_id = p_user_id;
    IF v_crew_amb IS DISTINCT FROM p_ambulance_id THEN
        RAISE EXCEPTION 'You are not the crew of this ambulance' USING ERRCODE = 'SR005';
    END IF;

    UPDATE ambulance a
    SET last_location = ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::GEOGRAPHY,
        last_ping_at = now()
    WHERE a.ambulance_id = p_ambulance_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ambulance % not found', p_ambulance_id USING ERRCODE = 'SR006';
    END IF;

    RETURN QUERY SELECT a.ambulance_id, a.last_ping_at FROM ambulance a
    WHERE a.ambulance_id = p_ambulance_id;
END;
$$;

-- F-H1: bed counts. Own hospital only for staff; admin may edit any.
CREATE FUNCTION update_bed_counts(
    p_hospital_id INTEGER, p_dept_id INTEGER,
    p_total_beds INTEGER, p_available_beds INTEGER, p_user_id INTEGER)
RETURNS TABLE (hospital_id INTEGER, dept_id INTEGER, total_beds INTEGER, available_beds INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_role      TEXT;
    v_user_hosp INTEGER;
BEGIN
    v_role := fn_set_actor(p_user_id, ARRAY['hospital_staff','admin']);

    IF v_role = 'hospital_staff' THEN
        SELECT u.hospital_id INTO v_user_hosp FROM app_user u WHERE u.user_id = p_user_id;
        IF v_user_hosp IS DISTINCT FROM p_hospital_id THEN
            RAISE EXCEPTION 'You may only edit your own hospital' USING ERRCODE = 'SR005';
        END IF;
    END IF;
    IF p_total_beds IS NULL OR p_available_beds IS NULL
       OR p_total_beds < 0 OR p_available_beds < 0 OR p_available_beds > p_total_beds THEN
        RAISE EXCEPTION 'Invalid bed counts' USING ERRCODE = 'SR007';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM hospital_department hd
                   WHERE hd.hospital_id = p_hospital_id AND hd.dept_id = p_dept_id) THEN
        RAISE EXCEPTION 'Hospital department not found' USING ERRCODE = 'SR006';
    END IF;

    UPDATE hospital_department hd
    SET total_beds = p_total_beds, available_beds = p_available_beds
    WHERE hd.hospital_id = p_hospital_id AND hd.dept_id = p_dept_id;

    RETURN QUERY SELECT hd.hospital_id, hd.dept_id, hd.total_beds, hd.available_beds
    FROM hospital_department hd
    WHERE hd.hospital_id = p_hospital_id AND hd.dept_id = p_dept_id;
END;
$$;

-- F-M4: zone neighbours. Trigger T6 keeps the relation symmetric.
-- The acting admin id is passed explicitly, like every mutating function.
CREATE FUNCTION add_zone_neighbour(p_zone_id INTEGER, p_neighbour_id INTEGER, p_user_id INTEGER)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM fn_set_actor(p_user_id, ARRAY['admin']);
    IF p_zone_id = p_neighbour_id THEN
        RAISE EXCEPTION 'A zone cannot neighbour itself' USING ERRCODE = 'SR007';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM zone z WHERE z.zone_id = p_zone_id)
       OR NOT EXISTS (SELECT 1 FROM zone z WHERE z.zone_id = p_neighbour_id) THEN
        RAISE EXCEPTION 'Zone not found' USING ERRCODE = 'SR006';
    END IF;
    INSERT INTO zone_neighbour AS zn (zone_id, neighbour_zone_id)
    VALUES (p_zone_id, p_neighbour_id) ON CONFLICT DO NOTHING;
END;
$$;

CREATE FUNCTION remove_zone_neighbour(p_zone_id INTEGER, p_neighbour_id INTEGER, p_user_id INTEGER)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM fn_set_actor(p_user_id, ARRAY['admin']);
    DELETE FROM zone_neighbour zn
    WHERE zn.zone_id = p_zone_id AND zn.neighbour_zone_id = p_neighbour_id;
END;
$$;
