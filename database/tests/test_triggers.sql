-- database/tests/test_triggers.sql
-- Behavioural verification of triggers T1-T9 from Architecture.md section 6.
--
-- Each assertion RAISEs an EXCEPTION on failure and prints a PASS notice on
-- success.  Everything is wrapped in one transaction which is ROLLED BACK.
--
-- Run with the owner role, e.g.:
--   psql "$OWNER_DATABASE_URL" -f database/tests/test_triggers.sql

\set ON_ERROR_STOP on
\pset pager off

BEGIN;

-- ---------------------------------------------------------------------------
-- T1: status_log row on incident INSERT and on real status UPDATE.
-- T1b: no log row when the status does not actually change.
-- T7/T3: assignment insert/update log + automatic timestamp stamping.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_zone   INTEGER;
    v_pt     GEOGRAPHY;
    v_type   INTEGER;
    v_hosp   INTEGER;
    v_amb    INTEGER;
    v_inc    INTEGER;
    v_ass    INTEGER;
    v_n      INTEGER;
    v_before INTEGER;
    v_after  INTEGER;
BEGIN
    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone, v_pt FROM zone z ORDER BY z.zone_id LIMIT 1;
    SELECT it.incident_type_id INTO v_type
      FROM incident_type it ORDER BY it.incident_type_id LIMIT 1;
    SELECT h.hospital_id INTO v_hosp FROM hospital h ORDER BY h.hospital_id LIMIT 1;
    SELECT a.ambulance_id INTO v_amb
      FROM ambulance a WHERE a.status = 'available' ORDER BY a.ambulance_id LIMIT 1;

    INSERT INTO incident (location, zone_id, incident_type_id, severity)
    VALUES (v_pt, v_zone, v_type, 3) RETURNING incident_id INTO v_inc;

    SELECT count(*) INTO v_n
      FROM status_log sl
     WHERE sl.entity_type = 'incident' AND sl.entity_id = v_inc
       AND sl.old_status IS NULL AND sl.new_status = 'reported';
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'FAIL T1: incident INSERT produced % initial log rows (expected 1)', v_n;
    END IF;

    UPDATE incident SET status = 'dispatched' WHERE incident_id = v_inc;
    SELECT count(*) INTO v_n
      FROM status_log sl
     WHERE sl.entity_type = 'incident' AND sl.entity_id = v_inc
       AND sl.old_status = 'reported' AND sl.new_status = 'dispatched';
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'FAIL T1: incident status UPDATE produced % log rows (expected 1)', v_n;
    END IF;
    RAISE NOTICE 'PASS T1: status_log written on incident INSERT and UPDATE';

    -- unchanged status: trigger fires but must not append a row
    SELECT count(*) INTO v_before
      FROM status_log sl WHERE sl.entity_type = 'incident' AND sl.entity_id = v_inc;
    UPDATE incident SET status = 'dispatched' WHERE incident_id = v_inc;
    UPDATE incident SET severity = 4 WHERE incident_id = v_inc;  -- UPDATE OF status not fired
    SELECT count(*) INTO v_after
      FROM status_log sl WHERE sl.entity_type = 'incident' AND sl.entity_id = v_inc;
    IF v_after <> v_before THEN
        RAISE EXCEPTION 'FAIL T1b: unchanged status produced % extra log row(s)', v_after - v_before;
    END IF;
    RAISE NOTICE 'PASS T1b: no audit row when status is unchanged';

    -- T3 + T7 (valid transition)
    INSERT INTO assignment (incident_id, ambulance_id, hospital_id, status)
    VALUES (v_inc, v_amb, v_hosp, 'dispatched') RETURNING assignment_id INTO v_ass;

    SELECT count(*) INTO v_n
      FROM status_log sl
     WHERE sl.entity_type = 'assignment' AND sl.entity_id = v_ass
       AND sl.old_status IS NULL AND sl.new_status = 'dispatched';
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'FAIL T3: assignment INSERT produced % initial log rows', v_n;
    END IF;

    UPDATE assignment SET status = 'on_scene' WHERE assignment_id = v_ass;
    SELECT count(*) INTO v_n
      FROM status_log sl
     WHERE sl.entity_type = 'assignment' AND sl.entity_id = v_ass
       AND sl.old_status = 'dispatched' AND sl.new_status = 'on_scene';
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'FAIL T3: assignment UPDATE produced % log rows', v_n;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM assignment a
                    WHERE a.assignment_id = v_ass AND a.on_scene_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL T7: on_scene_at was not stamped by the trigger';
    END IF;
    RAISE NOTICE 'PASS T3/T7: assignment audit log + on_scene_at stamping';

    BEGIN
        UPDATE assignment SET status = 'completed' WHERE assignment_id = v_ass;
        RAISE EXCEPTION 'FAIL T7: invalid transition on_scene -> completed was accepted';
    EXCEPTION WHEN SQLSTATE 'SR003' THEN NULL;
    END;
    RAISE NOTICE 'PASS T7: invalid assignment transition rejected (SR003)';
END $$;

-- ---------------------------------------------------------------------------
-- T2: ambulance status changes are audited.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_amb INTEGER;
    v_n   INTEGER;
BEGIN
    SELECT a.ambulance_id INTO v_amb
      FROM ambulance a WHERE a.status = 'available' ORDER BY a.ambulance_id OFFSET 1 LIMIT 1;
    IF v_amb IS NULL THEN
        RAISE EXCEPTION 'FAIL T2: need a second available ambulance in the seed';
    END IF;

    UPDATE ambulance SET status = 'out_of_service' WHERE ambulance_id = v_amb;
    SELECT count(*) INTO v_n
      FROM status_log sl
     WHERE sl.entity_type = 'ambulance' AND sl.entity_id = v_amb
       AND sl.old_status = 'available' AND sl.new_status = 'out_of_service';
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'FAIL T2: ambulance UPDATE produced % log rows (expected 1)', v_n;
    END IF;
    RAISE NOTICE 'PASS T2: status_log written on ambulance status UPDATE';
END $$;

-- ---------------------------------------------------------------------------
-- T4: polymorphic status_log entity must resolve to a real row.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    BEGIN
        INSERT INTO status_log (entity_type, entity_id, old_status, new_status)
        VALUES ('incident', 999999999, NULL, 'reported');
        RAISE EXCEPTION 'FAIL T4: status_log with a dangling entity was accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    RAISE NOTICE 'PASS T4: dangling status_log entity rejected (23503)';
END $$;

-- ---------------------------------------------------------------------------
-- T5: status_log is append-only.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_log BIGINT;
BEGIN
    SELECT sl.log_id INTO v_log FROM status_log sl ORDER BY sl.log_id LIMIT 1;
    IF v_log IS NULL THEN
        RAISE EXCEPTION 'FAIL T5: no seed audit rows to test';
    END IF;

    BEGIN
        UPDATE status_log SET new_status = 'tampered' WHERE log_id = v_log;
        RAISE EXCEPTION 'FAIL T5: UPDATE of status_log was accepted';
    EXCEPTION WHEN SQLSTATE 'SR005' THEN NULL;
    END;

    BEGIN
        DELETE FROM status_log WHERE log_id = v_log;
        RAISE EXCEPTION 'FAIL T5: DELETE of status_log was accepted';
    EXCEPTION WHEN SQLSTATE 'SR005' THEN NULL;
    END;
    RAISE NOTICE 'PASS T5: status_log is append-only';
END $$;

-- ---------------------------------------------------------------------------
-- T6: zone_neighbour symmetry (reverse edge inserted and removed).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_a INTEGER := 1;
    v_b INTEGER;
BEGIN
    SELECT max(z.zone_id) INTO v_b FROM zone z;

    IF v_b = v_a OR EXISTS (SELECT 1 FROM zone_neighbour zn
                             WHERE zn.zone_id = v_a AND zn.neighbour_zone_id = v_b) THEN
        RAISE EXCEPTION 'FAIL T6: test pair (%,%) is unsuitable', v_a, v_b;
    END IF;

    INSERT INTO zone_neighbour (zone_id, neighbour_zone_id) VALUES (v_a, v_b);
    IF NOT EXISTS (SELECT 1 FROM zone_neighbour zn
                    WHERE zn.zone_id = v_b AND zn.neighbour_zone_id = v_a) THEN
        RAISE EXCEPTION 'FAIL T6: reverse neighbour edge was not created';
    END IF;

    DELETE FROM zone_neighbour zn
     WHERE zn.zone_id = v_a AND zn.neighbour_zone_id = v_b;
    IF EXISTS (SELECT 1 FROM zone_neighbour zn
                WHERE zn.zone_id = v_b AND zn.neighbour_zone_id = v_a) THEN
        RAISE EXCEPTION 'FAIL T6: reverse neighbour edge was not removed';
    END IF;
    RAISE NOTICE 'PASS T6: zone neighbour relation is symmetric';
END $$;

-- ---------------------------------------------------------------------------
-- T8: incident zone is derived from the point when none is supplied.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_zone INTEGER;
    v_pt   GEOGRAPHY;
    v_type INTEGER;
    v_got  INTEGER;
BEGIN
    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone, v_pt FROM zone z ORDER BY z.zone_id LIMIT 1;
    SELECT it.incident_type_id INTO v_type
      FROM incident_type it ORDER BY it.incident_type_id LIMIT 1;

    INSERT INTO incident (location, incident_type_id, severity)
    VALUES (v_pt, v_type, 3) RETURNING zone_id INTO v_got;
    IF v_got IS DISTINCT FROM v_zone THEN
        RAISE EXCEPTION 'FAIL T8: expected zone %, derived zone %', v_zone, v_got;
    END IF;
    RAISE NOTICE 'PASS T8: incident zone derived from location (zone %)', v_zone;

    BEGIN
        INSERT INTO incident (location, incident_type_id, severity)
        VALUES (ST_SetSRID(ST_MakePoint(0, 0), 4326)::GEOGRAPHY, v_type, 3);
        RAISE EXCEPTION 'FAIL T8: incident outside every zone was accepted';
    EXCEPTION WHEN SQLSTATE 'SR007' THEN NULL;
    END;
    RAISE NOTICE 'PASS T8: incident outside all zones rejected (SR007)';
END $$;

-- ---------------------------------------------------------------------------
-- T9: terminal incident states (closed/cancelled) cannot be left.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_zone INTEGER;
    v_pt   GEOGRAPHY;
    v_type INTEGER;
    v_inc  INTEGER;
BEGIN
    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone, v_pt FROM zone z ORDER BY z.zone_id LIMIT 1;
    SELECT it.incident_type_id INTO v_type
      FROM incident_type it ORDER BY it.incident_type_id LIMIT 1;

    INSERT INTO incident (location, zone_id, incident_type_id, severity, status)
    VALUES (v_pt, v_zone, v_type, 3, 'reported') RETURNING incident_id INTO v_inc;
    UPDATE incident SET status = 'closed', closed_at = now() WHERE incident_id = v_inc;

    BEGIN
        UPDATE incident SET status = 'reported' WHERE incident_id = v_inc;
        RAISE EXCEPTION 'FAIL T9: a closed incident was reopened';
    EXCEPTION WHEN SQLSTATE 'SR003' THEN NULL;
    END;

    BEGIN
        UPDATE incident SET status = 'cancelled' WHERE incident_id = v_inc;
        RAISE EXCEPTION 'FAIL T9: a closed incident was moved to cancelled';
    EXCEPTION WHEN SQLSTATE 'SR003' THEN NULL;
    END;
    RAISE NOTICE 'PASS T9: terminal incident states are immutable';
END $$;

ROLLBACK;

\echo 'ALL TRIGGER TESTS PASSED (all test rows rolled back)'
