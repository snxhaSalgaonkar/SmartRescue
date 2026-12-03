-- 003_core_tables.sql
-- Operational tables. Application role may read these; writes go through
-- SECURITY DEFINER functions (AD13).

CREATE TABLE ambulance (
    ambulance_id      INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reg_no            VARCHAR(20) NOT NULL UNIQUE,                           -- BR13
    ambulance_type_id INTEGER NOT NULL REFERENCES ambulance_type(ambulance_type_id),
    home_zone_id      INTEGER NOT NULL REFERENCES zone(zone_id),             -- D3
    status            VARCHAR(20) NOT NULL DEFAULT 'out_of_service'
        CHECK (status IN ('available','dispatched','on_scene','transporting','out_of_service')),
    last_location     GEOGRAPHY(Point, 4326),
    last_ping_at      TIMESTAMPTZ,
    CHECK (status <> 'available' OR last_location IS NOT NULL)               -- cannot be dispatched without a position
);

CREATE TABLE app_user (
    user_id       INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name          VARCHAR(100) NOT NULL,
    email         VARCHAR(150) NOT NULL UNIQUE CHECK (email = lower(email)), -- BR13
    phone         VARCHAR(15),
    role          VARCHAR(20)  NOT NULL
        CHECK (role IN ('admin','dispatcher','crew','hospital_staff')),
    password_hash TEXT         NOT NULL,                                     -- D1
    is_active     BOOLEAN      NOT NULL DEFAULT TRUE,                        -- D1
    hospital_id   INTEGER REFERENCES hospital(hospital_id),                  -- D7
    ambulance_id  INTEGER REFERENCES ambulance(ambulance_id),                -- D6 / AD5
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CHECK ((role = 'hospital_staff') = (hospital_id  IS NOT NULL)),
    CHECK ((role = 'crew')           = (ambulance_id IS NOT NULL))
);

CREATE TABLE incident (
    incident_id      INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reported_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    location         GEOGRAPHY(Point, 4326) NOT NULL,
    zone_id          INTEGER NOT NULL REFERENCES zone(zone_id),
    incident_type_id INTEGER NOT NULL REFERENCES incident_type(incident_type_id),
    severity         INTEGER NOT NULL CHECK (severity BETWEEN 1 AND 5),
    status           VARCHAR(20) NOT NULL DEFAULT 'reported'
        CHECK (status IN ('reported','dispatched','in_progress','closed','cancelled')),
    reported_by      INTEGER REFERENCES app_user(user_id),                   -- D8
    closed_at        TIMESTAMPTZ
);

CREATE TABLE assignment (
    assignment_id   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    incident_id     INTEGER NOT NULL REFERENCES incident(incident_id),
    ambulance_id    INTEGER NOT NULL REFERENCES ambulance(ambulance_id),
    hospital_id     INTEGER NOT NULL REFERENCES hospital(hospital_id),
    assigned_by     INTEGER REFERENCES app_user(user_id),                    -- D8
    dispatched_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    on_scene_at     TIMESTAMPTZ,
    transporting_at TIMESTAMPTZ,
    arrived_at      TIMESTAMPTZ,
    released_at     TIMESTAMPTZ,
    status          VARCHAR(20) NOT NULL DEFAULT 'dispatched'
        CHECK (status IN ('dispatched','on_scene','transporting','arrived','completed','cancelled')),
    CHECK (on_scene_at     IS NULL OR on_scene_at     >= dispatched_at),
    CHECK (transporting_at IS NULL OR on_scene_at     IS NOT NULL AND transporting_at >= on_scene_at),
    CHECK (arrived_at      IS NULL OR transporting_at IS NOT NULL AND arrived_at      >= transporting_at)
);

CREATE TABLE bed_reservation (                                               -- D2
    reservation_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    assignment_id  INTEGER NOT NULL UNIQUE REFERENCES assignment(assignment_id),
    hospital_id    INTEGER NOT NULL,
    dept_id        INTEGER NOT NULL,
    status         VARCHAR(20) NOT NULL DEFAULT 'reserved'
        CHECK (status IN ('reserved','released','cancelled')),
    reserved_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    released_at    TIMESTAMPTZ,
    FOREIGN KEY (hospital_id, dept_id) REFERENCES hospital_department(hospital_id, dept_id)
);

CREATE TABLE status_log (
    log_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity_type VARCHAR(20) NOT NULL CHECK (entity_type IN ('incident','ambulance','assignment')),
    entity_id   INTEGER     NOT NULL,
    old_status  VARCHAR(20),                                   -- NULL on the first (insert) entry
    new_status  VARCHAR(20) NOT NULL,
    changed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    changed_by  INTEGER REFERENCES app_user(user_id)           -- NULL for system or seed actions (AD14)
);
