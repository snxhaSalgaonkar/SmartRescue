-- database/tests/test_constraints.sql
-- Declarative constraint verification for the authoritative schema.
--
-- Every check RAISEs an EXCEPTION on failure and prints a PASS notice on
-- success.  Everything runs inside one transaction that is ROLLED BACK at the
-- end, so the seeded database is left byte-for-byte where it started.
--
-- Run with the owner role, e.g.:
--   psql "$OWNER_DATABASE_URL" -f database/tests/test_constraints.sql

\set ON_ERROR_STOP on
\pset pager off

BEGIN;

-- ---------------------------------------------------------------------------
-- C1 / C2: partial unique indexes guaranteeing a single ACTIVE assignment.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_zone_id INTEGER;
    v_pt      GEOGRAPHY;
    v_type_id INTEGER;
    v_inc1    INTEGER;
    v_inc2    INTEGER;
    v_amb1    INTEGER;
    v_amb2    INTEGER;
    v_hosp    INTEGER;
BEGIN
    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone_id, v_pt
      FROM zone z ORDER BY z.zone_id LIMIT 1;
    SELECT it.incident_type_id INTO v_type_id
      FROM incident_type it ORDER BY it.incident_type_id LIMIT 1;
    SELECT a.ambulance_id INTO v_amb1
      FROM ambulance a WHERE a.status = 'available' ORDER BY a.ambulance_id LIMIT 1;
    SELECT a.ambulance_id INTO v_amb2
      FROM ambulance a WHERE a.status = 'available' ORDER BY a.ambulance_id OFFSET 1 LIMIT 1;
    SELECT h.hospital_id INTO v_hosp
      FROM hospital h ORDER BY h.hospital_id LIMIT 1;

    IF v_amb1 IS NULL OR v_amb2 IS NULL OR v_hosp IS NULL THEN
        RAISE EXCEPTION 'FAIL C1/C2: seed data missing (need 2 available ambulances and a hospital)';
    END IF;

    INSERT INTO incident (location, zone_id, incident_type_id, severity, status)
    VALUES (v_pt, v_zone_id, v_type_id, 3, 'reported') RETURNING incident_id INTO v_inc1;

    INSERT INTO incident (location, zone_id, incident_type_id, severity, status)
    VALUES (v_pt, v_zone_id, v_type_id, 3, 'reported') RETURNING incident_id INTO v_inc2;

    -- first active assignment for incident 1 / ambulance 1 is legal
    INSERT INTO assignment (incident_id, ambulance_id, hospital_id, status)
    VALUES (v_inc1, v_amb1, v_hosp, 'dispatched');

    BEGIN
        INSERT INTO assignment (incident_id, ambulance_id, hospital_id, status)
        VALUES (v_inc1, v_amb2, v_hosp, 'dispatched');
        RAISE EXCEPTION 'FAIL C1: a second active assignment for one incident was accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    RAISE NOTICE 'PASS C1: one active assignment per incident (uq_assignment_one_active_per_incident)';

    BEGIN
        INSERT INTO assignment (incident_id, ambulance_id, hospital_id, status)
        VALUES (v_inc2, v_amb1, v_hosp, 'dispatched');
        RAISE EXCEPTION 'FAIL C2: a second active assignment for one ambulance was accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    RAISE NOTICE 'PASS C2: one active assignment per ambulance (uq_assignment_one_active_per_ambulance)';
END $$;

-- ---------------------------------------------------------------------------
-- C3: bed counts (0 <= available_beds <= total_beds).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_hid   INTEGER;
    v_did   INTEGER;
    v_total INTEGER;
BEGIN
    SELECT hd.hospital_id, hd.dept_id, hd.total_beds
      INTO v_hid, v_did, v_total
      FROM hospital_department hd ORDER BY hd.hospital_id, hd.dept_id LIMIT 1;

    BEGIN
        UPDATE hospital_department hd
           SET available_beds = v_total + 1
         WHERE hd.hospital_id = v_hid AND hd.dept_id = v_did;
        RAISE EXCEPTION 'FAIL C3: available_beds > total_beds was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        UPDATE hospital_department hd
           SET available_beds = -1
         WHERE hd.hospital_id = v_hid AND hd.dept_id = v_did;
        RAISE EXCEPTION 'FAIL C3: negative available_beds was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    RAISE NOTICE 'PASS C3: hospital_department bed-count CHECK constraints';
END $$;

-- ---------------------------------------------------------------------------
-- C4: app_user role <-> linked entity must agree.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    BEGIN
        INSERT INTO app_user (name, email, password_hash, role, ambulance_id)
        VALUES ('Bad Crew', 'constraint_badcrew@smartrescue.local', 'x', 'crew', NULL);
        RAISE EXCEPTION 'FAIL C4: crew user without an ambulance was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO app_user (name, email, password_hash, role, hospital_id)
        VALUES ('Bad Staff', 'constraint_badstaff@smartrescue.local', 'x', 'hospital_staff', NULL);
        RAISE EXCEPTION 'FAIL C4: hospital_staff without a hospital was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO app_user (name, email, password_hash, role, hospital_id)
        VALUES ('Bad Dispatcher', 'constraint_baddisp@smartrescue.local', 'x', 'dispatcher', 1);
        RAISE EXCEPTION 'FAIL C4: dispatcher with a hospital_id was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO app_user (name, email, password_hash, role, ambulance_id)
        VALUES ('Bad Admin', 'constraint_badadmin@smartrescue.local', 'x', 'admin', 1);
        RAISE EXCEPTION 'FAIL C4: admin with an ambulance_id was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    RAISE NOTICE 'PASS C4: app_user role/link CHECK constraints';
END $$;

-- ---------------------------------------------------------------------------
-- C5: uniqueness of reg_no / email and lowercase email.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_reg   VARCHAR(20);
    v_email VARCHAR(150);
BEGIN
    SELECT a.reg_no INTO v_reg FROM ambulance a ORDER BY a.ambulance_id LIMIT 1;
    SELECT u.email INTO v_email FROM app_user u ORDER BY u.user_id LIMIT 1;

    BEGIN
        INSERT INTO ambulance (reg_no, ambulance_type_id, home_zone_id, status)
        VALUES (v_reg, 1, 1, 'out_of_service');
        RAISE EXCEPTION 'FAIL C5: duplicate ambulance reg_no was accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO app_user (name, email, password_hash, role)
        VALUES ('Duplicate Email', v_email, 'x', 'admin');
        RAISE EXCEPTION 'FAIL C5: duplicate app_user email was accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO app_user (name, email, password_hash, role)
        VALUES ('Upper Email', 'CONSTRAINT_UPPER@SMARTRESCUE.LOCAL', 'x', 'admin');
        RAISE EXCEPTION 'FAIL C5: non-lowercase email was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    RAISE NOTICE 'PASS C5: unique reg_no / email and lowercase-email CHECK';
END $$;

-- ---------------------------------------------------------------------------
-- C6: status / role enumerations and the available-needs-location rule.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_zone   INTEGER;
    v_pt     GEOGRAPHY;
    v_type   INTEGER;
BEGIN
    SELECT z.zone_id, ST_PointOnSurface(z.boundary::geometry)::GEOGRAPHY
      INTO v_zone, v_pt FROM zone z ORDER BY z.zone_id LIMIT 1;
    SELECT it.incident_type_id INTO v_type
      FROM incident_type it ORDER BY it.incident_type_id LIMIT 1;

    BEGIN
        INSERT INTO ambulance (reg_no, ambulance_type_id, home_zone_id, status)
        VALUES ('TEST-BAD-STATUS', 1, v_zone, 'bogus');
        RAISE EXCEPTION 'FAIL C6: invalid ambulance status was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO incident (location, zone_id, incident_type_id, severity, status)
        VALUES (v_pt, v_zone, v_type, 3, 'bogus');
        RAISE EXCEPTION 'FAIL C6: invalid incident status was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO assignment (incident_id, ambulance_id, hospital_id, status)
        VALUES (1, 1, 1, 'bogus');
        RAISE EXCEPTION 'FAIL C6: invalid assignment status was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO ambulance (reg_no, ambulance_type_id, home_zone_id, status, last_location)
        VALUES ('TEST-AVAIL-NOLOC', 1, v_zone, 'available', NULL);
        RAISE EXCEPTION 'FAIL C6: available ambulance without a location was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    BEGIN
        INSERT INTO app_user (name, email, password_hash, role)
        VALUES ('Bad Role', 'constraint_badrole@smartrescue.local', 'x', 'superuser');
        RAISE EXCEPTION 'FAIL C6: invalid app_user role was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    RAISE NOTICE 'PASS C6: status / role enum CHECK constraints';
END $$;

-- ---------------------------------------------------------------------------
-- C7: audit log is append-only (trigger T5, enforced as a constraint here).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_log BIGINT;
BEGIN
    SELECT sl.log_id INTO v_log FROM status_log sl ORDER BY sl.log_id LIMIT 1;
    IF v_log IS NULL THEN
        RAISE EXCEPTION 'FAIL C7: no seed audit rows to test';
    END IF;

    BEGIN
        UPDATE status_log SET new_status = 'tampered' WHERE log_id = v_log;
        RAISE EXCEPTION 'FAIL C7: UPDATE of status_log was accepted';
    EXCEPTION WHEN SQLSTATE 'SR005' THEN NULL;
    END;

    BEGIN
        DELETE FROM status_log WHERE log_id = v_log;
        RAISE EXCEPTION 'FAIL C7: DELETE of status_log was accepted';
    EXCEPTION WHEN SQLSTATE 'SR005' THEN NULL;
    END;
    RAISE NOTICE 'PASS C7: status_log is append-only (SR005 on UPDATE/DELETE)';
END $$;

ROLLBACK;

\echo 'ALL CONSTRAINT TESTS PASSED (all test rows rolled back)'
