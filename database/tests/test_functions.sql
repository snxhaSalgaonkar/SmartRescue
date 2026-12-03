-- database/tests/test_functions.sql
-- Functional verification of the SQL API (search, dispatch, operations,
-- analytics).  Mutating calls are made inside one transaction which is
-- ROLLED BACK at the end; read-only objects are queried from the seed data.
--
-- Run with the owner role, e.g.:
--   psql "$OWNER_DATABASE_URL" -f database/tests/test_functions.sql

\set ON_ERROR_STOP on
\pset pager off

BEGIN;

-- V2 dispatching only considers positions fresh within 60 s. Keep this test
-- deterministic even when it runs long after a seed.
UPDATE ambulance
SET last_ping_at = now()
WHERE status = 'available' AND last_location IS NOT NULL;

-- ---------------------------------------------------------------------------
-- F1: find_nearest_ambulances returns suitable, ordered results.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_inc        INTEGER;
    v_zone       INTEGER;
    v_pt         GEOGRAPHY;
    v_type       INTEGER;
    v_min_level  INTEGER;
    v_n          INTEGER;
BEGIN
    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone, v_pt FROM zone z ORDER BY z.zone_id LIMIT 1;
    SELECT it.incident_type_id, amt.level
      INTO v_type, v_min_level
      FROM incident_type it
      JOIN ambulance_type amt ON amt.ambulance_type_id = it.min_ambulance_type_id
     WHERE it.name = 'Cardiac arrest';

    INSERT INTO incident (location, zone_id, incident_type_id, severity)
    VALUES (v_pt, v_zone, v_type, 4) RETURNING incident_id INTO v_inc;

    SELECT count(*) INTO v_n FROM find_nearest_ambulances(v_inc, 5, 3);
    IF v_n = 0 THEN
        RAISE EXCEPTION 'FAIL F1: find_nearest_ambulances returned no suitable ambulances';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM find_nearest_ambulances(v_inc, 5, 3) f
          JOIN ambulance a ON a.ambulance_id = f.ambulance_id
          JOIN ambulance_type amt ON amt.ambulance_type_id = a.ambulance_type_id
         WHERE a.status <> 'available'
            OR amt.level < v_min_level
            OR f.reg_no IS NULL
    ) THEN
        RAISE EXCEPTION 'FAIL F1: an unsuitable ambulance (wrong status/type) was returned';
    END IF;

    -- Home zone (depth 0) must rank before mutual-aid zones; depth must not
    -- decrease down the result set.
    IF EXISTS (
        WITH ranked AS (
            SELECT f.zone_depth,
                   lag(f.zone_depth) OVER (ORDER BY f.ordinality) AS prev_depth
              FROM find_nearest_ambulances(v_inc, 5, 3) WITH ORDINALITY AS f
        )
        SELECT 1 FROM ranked WHERE zone_depth < prev_depth
    ) THEN
        RAISE EXCEPTION 'FAIL F1: results are not ordered by zone depth';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM find_nearest_ambulances(v_inc, 5, 3)
                    WHERE zone_depth = 0) THEN
        RAISE EXCEPTION 'FAIL F1: no home-zone ambulance ranked first';
    END IF;
    RAISE NOTICE 'PASS F1: find_nearest_ambulances suitable + ordered (n=%, min_level=%)',
                 v_n, v_min_level;
END $$;

-- ---------------------------------------------------------------------------
-- F2: recommend_hospitals excludes hospitals with no beds / wrong dept.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_inc   INTEGER;
    v_zone  INTEGER;
    v_pt    GEOGRAPHY;
    v_type  INTEGER;
    v_dept  INTEGER;
    v_hid   INTEGER;
    v_n     INTEGER;
BEGIN
    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone, v_pt FROM zone z ORDER BY z.zone_id LIMIT 1;
    SELECT it.incident_type_id, it.required_dept_id
      INTO v_type, v_dept FROM incident_type it WHERE it.name = 'Cardiac arrest';

    INSERT INTO incident (location, zone_id, incident_type_id, severity)
    VALUES (v_pt, v_zone, v_type, 4) RETURNING incident_id INTO v_inc;

    SELECT h.hospital_id INTO v_hid FROM hospital h ORDER BY h.hospital_id LIMIT 1;
    -- guarantee at least one candidate
    UPDATE hospital_department hd
       SET available_beds = hd.total_beds
     WHERE hd.hospital_id = v_hid AND hd.dept_id = v_dept;

    SELECT count(*) INTO v_n FROM recommend_hospitals(v_inc, 5, 0.7, 0.3);
    IF v_n = 0 THEN
        RAISE EXCEPTION 'FAIL F2: recommend_hospitals returned no candidates';
    END IF;

    IF EXISTS (
        SELECT 1 FROM recommend_hospitals(v_inc, 5, 0.7, 0.3) r
         WHERE r.available_beds <= 0 OR r.dept_id <> v_dept
    ) THEN
        RAISE EXCEPTION 'FAIL F2: a zero-bed hospital or wrong department was recommended';
    END IF;

    -- zero out the hospital's beds: it must disappear from the ranking
    UPDATE hospital_department hd
       SET available_beds = 0
     WHERE hd.hospital_id = v_hid AND hd.dept_id = v_dept;
    IF EXISTS (SELECT 1 FROM recommend_hospitals(v_inc, 5, 0.7, 0.3) r
                WHERE r.hospital_id = v_hid) THEN
        RAISE EXCEPTION 'FAIL F2: a hospital with zero free beds is still recommended';
    END IF;
    RAISE NOTICE 'PASS F2: recommend_hospitals filters zero-bed / wrong-dept hospitals (n=%)', v_n;
END $$;

-- ---------------------------------------------------------------------------
-- F3 / F4: dispatch_ambulance and cancel_incident (bed returned).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_inc         INTEGER;
    v_zone        INTEGER;
    v_pt          GEOGRAPHY;
    v_type        INTEGER;
    v_dept        INTEGER;
    v_beds_before BIGINT;
    v_beds_after  BIGINT;
    v_rec         RECORD;
    v_ass         INTEGER;
BEGIN
    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone, v_pt FROM zone z ORDER BY z.zone_id LIMIT 1;
    SELECT it.incident_type_id, it.required_dept_id
      INTO v_type, v_dept FROM incident_type it WHERE it.name = 'Cardiac arrest';

    INSERT INTO incident (location, zone_id, incident_type_id, severity)
    VALUES (v_pt, v_zone, v_type, 4) RETURNING incident_id INTO v_inc;

    SELECT COALESCE(sum(hd.available_beds), 0) INTO v_beds_before
      FROM hospital_department hd WHERE hd.dept_id = v_dept;

    SELECT * INTO v_rec FROM dispatch_ambulance(v_inc, 2);
    v_ass := v_rec.assignment_id;

    IF v_rec.incident_id <> v_inc THEN
        RAISE EXCEPTION 'FAIL F3: dispatch result refers to incident %, expected %',
                        v_rec.incident_id, v_inc;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM assignment a
                    WHERE a.assignment_id = v_ass AND a.status = 'dispatched') THEN
        RAISE EXCEPTION 'FAIL F3: no dispatched assignment was created';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM bed_reservation br
                    WHERE br.assignment_id = v_ass AND br.status = 'reserved'
                      AND br.hospital_id = v_rec.hospital_id AND br.dept_id = v_rec.dept_id) THEN
        RAISE EXCEPTION 'FAIL F3: no matching bed_reservation was created';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ambulance a
                    WHERE a.ambulance_id = v_rec.ambulance_id AND a.status = 'dispatched') THEN
        RAISE EXCEPTION 'FAIL F3: ambulance was not set to dispatched';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM incident i
                    WHERE i.incident_id = v_inc AND i.status = 'dispatched') THEN
        RAISE EXCEPTION 'FAIL F3: incident was not set to dispatched';
    END IF;

    SELECT COALESCE(sum(hd.available_beds), 0) INTO v_beds_after
      FROM hospital_department hd WHERE hd.dept_id = v_dept;
    IF v_beds_after <> v_beds_before - 1 THEN
        RAISE EXCEPTION 'FAIL F3: bed count did not drop by 1 (% -> %)',
                        v_beds_before, v_beds_after;
    END IF;
    RAISE NOTICE 'PASS F3: dispatch created assignment + reservation and consumed one bed';

    -- F4: cancellation must release the bed and the ambulance.
    PERFORM * FROM cancel_incident(v_inc, 2, 'automated function test');

    IF NOT EXISTS (SELECT 1 FROM incident i
                    WHERE i.incident_id = v_inc AND i.status = 'cancelled'
                      AND i.closed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL F4: incident was not cancelled with closed_at';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM assignment a
                    WHERE a.assignment_id = v_ass AND a.status = 'cancelled') THEN
        RAISE EXCEPTION 'FAIL F4: assignment was not cancelled';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM bed_reservation br
                    WHERE br.assignment_id = v_ass AND br.status = 'cancelled'
                      AND br.released_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL F4: reservation was not cancelled/released';
    END IF;
    SELECT COALESCE(sum(hd.available_beds), 0) INTO v_beds_after
      FROM hospital_department hd WHERE hd.dept_id = v_dept;
    IF v_beds_after <> v_beds_before THEN
        RAISE EXCEPTION 'FAIL F4: bed was not returned (% != %)', v_beds_after, v_beds_before;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ambulance a
                    WHERE a.ambulance_id = v_rec.ambulance_id AND a.status = 'available') THEN
        RAISE EXCEPTION 'FAIL F4: ambulance was not released';
    END IF;
    RAISE NOTICE 'PASS F4: cancel released the bed and returned the ambulance to available';
END $$;

-- ---------------------------------------------------------------------------
-- F5: crew / hospital write flow (update_assignment_status,
--     confirm_patient_arrival) including guards and beds staying consumed.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_inc         INTEGER;
    v_zone        INTEGER;
    v_pt          GEOGRAPHY;
    v_type        INTEGER;
    v_dept        INTEGER;
    v_rec         RECORD;
    v_ass         INTEGER;
    v_amb         INTEGER;
    v_hosp        INTEGER;
    v_crew        INTEGER;
    v_staff       INTEGER;
    v_beds_mid    BIGINT;
    v_beds_after  BIGINT;
BEGIN
    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone, v_pt FROM zone z ORDER BY z.zone_id LIMIT 1;
    SELECT it.incident_type_id, it.required_dept_id
      INTO v_type, v_dept FROM incident_type it WHERE it.name = 'Cardiac arrest';

    INSERT INTO incident (location, zone_id, incident_type_id, severity)
    VALUES (v_pt, v_zone, v_type, 4) RETURNING incident_id INTO v_inc;

    SELECT * INTO v_rec FROM dispatch_ambulance(v_inc, 2);
    v_ass  := v_rec.assignment_id;
    v_amb  := v_rec.ambulance_id;
    v_hosp := v_rec.hospital_id;

    SELECT COALESCE(sum(hd.available_beds), 0) INTO v_beds_mid
      FROM hospital_department hd WHERE hd.dept_id = v_dept;

    -- The seed only has crew accounts for the first 60 ambulances, so create
    -- a dedicated crew and staff identity for whichever ambulance was chosen.
    INSERT INTO app_user (name, email, password_hash, role, ambulance_id)
    VALUES ('Function Test Crew', 'testcrew_functions@smartrescue.local', 'x', 'crew', v_amb)
    RETURNING user_id INTO v_crew;

    INSERT INTO app_user (name, email, password_hash, role, hospital_id)
    VALUES ('Function Test Staff', 'teststaff_functions@smartrescue.local', 'x',
            'hospital_staff', v_hosp)
    RETURNING user_id INTO v_staff;

    BEGIN
        PERFORM * FROM update_assignment_status(v_ass, 'arrived', v_crew);
        RAISE EXCEPTION 'FAIL F5: invalid dispatched -> arrived transition was accepted';
    EXCEPTION WHEN SQLSTATE 'SR003' THEN NULL;
    END;

    BEGIN
        PERFORM * FROM update_assignment_status(v_ass, 'on_scene', 2);
        RAISE EXCEPTION 'FAIL F5: a dispatcher was allowed to update an assignment';
    EXCEPTION WHEN SQLSTATE 'SR005' THEN NULL;
    END;

    PERFORM * FROM update_assignment_status(v_ass, 'on_scene', v_crew);
    IF NOT EXISTS (SELECT 1 FROM assignment a
                    WHERE a.assignment_id = v_ass AND a.status = 'on_scene'
                      AND a.on_scene_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL F5: on_scene_at not stamped';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ambulance a
                    WHERE a.ambulance_id = v_amb AND a.status = 'on_scene') THEN
        RAISE EXCEPTION 'FAIL F5: ambulance not moved to on_scene';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM incident i
                    WHERE i.incident_id = v_inc AND i.status = 'in_progress') THEN
        RAISE EXCEPTION 'FAIL F5: incident not moved to in_progress';
    END IF;

    PERFORM * FROM update_assignment_status(v_ass, 'transporting', v_crew);
    IF NOT EXISTS (SELECT 1 FROM assignment a
                    WHERE a.assignment_id = v_ass AND a.status = 'transporting'
                      AND a.transporting_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL F5: transporting_at not stamped';
    END IF;

    PERFORM * FROM update_assignment_status(v_ass, 'arrived', v_crew);
    IF NOT EXISTS (SELECT 1 FROM assignment a
                    WHERE a.assignment_id = v_ass AND a.status = 'arrived'
                      AND a.arrived_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL F5: arrived_at not stamped';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ambulance a
                    WHERE a.ambulance_id = v_amb AND a.status = 'transporting') THEN
        RAISE EXCEPTION 'FAIL F5: ambulance should stay transporting until confirmation';
    END IF;

    PERFORM * FROM confirm_patient_arrival(v_ass, v_staff);
    IF NOT EXISTS (SELECT 1 FROM assignment a
                    WHERE a.assignment_id = v_ass AND a.status = 'completed') THEN
        RAISE EXCEPTION 'FAIL F5: assignment not completed';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM bed_reservation br
                    WHERE br.assignment_id = v_ass AND br.status = 'released'
                      AND br.released_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL F5: reservation not released';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ambulance a
                    WHERE a.ambulance_id = v_amb AND a.status = 'available') THEN
        RAISE EXCEPTION 'FAIL F5: ambulance not released on arrival confirmation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM incident i
                    WHERE i.incident_id = v_inc AND i.status = 'closed'
                      AND i.closed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL F5: incident not closed on arrival confirmation';
    END IF;

    SELECT COALESCE(sum(hd.available_beds), 0) INTO v_beds_after
      FROM hospital_department hd WHERE hd.dept_id = v_dept;
    IF v_beds_after <> v_beds_mid THEN
        RAISE EXCEPTION 'FAIL F5: bed was (incorrectly) returned on patient arrival';
    END IF;
    RAISE NOTICE 'PASS F5: crew progression + hospital confirmation flow';
END $$;

-- ---------------------------------------------------------------------------
-- F6: analytics views / functions return rows from the seed dataset.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n   BIGINT;
    v_inc INTEGER;
BEGIN
    SELECT count(*) INTO v_n FROM v_response_time_percentiles;
    IF v_n = 0 THEN RAISE EXCEPTION 'FAIL F6: v_response_time_percentiles is empty'; END IF;

    SELECT count(*) INTO v_n FROM v_hospital_load;
    IF v_n = 0 THEN RAISE EXCEPTION 'FAIL F6: v_hospital_load is empty'; END IF;

    SELECT count(*) INTO v_n FROM v_ambulance_utilisation;
    IF v_n = 0 THEN RAISE EXCEPTION 'FAIL F6: v_ambulance_utilisation is empty'; END IF;

    SELECT count(*) INTO v_n FROM incident_hotspots(30, 1000, 3, 32643);
    RAISE NOTICE 'INFO F6: incident_hotspots returned % cluster(s)', v_n;

    SELECT i.incident_id INTO v_inc
      FROM incident i WHERE i.status = 'reported' ORDER BY i.incident_id LIMIT 1;
    SELECT count(*) INTO v_n FROM incident_timeline(v_inc);
    IF v_n = 0 THEN RAISE EXCEPTION 'FAIL F6: incident_timeline is empty for incident %', v_inc; END IF;

    RAISE NOTICE 'PASS F6: analytics views and functions return rows';
END $$;

ROLLBACK;

\echo 'ALL FUNCTION TESTS PASSED (all mutations rolled back)'
