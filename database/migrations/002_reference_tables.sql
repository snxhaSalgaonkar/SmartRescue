-- 002_reference_tables.sql
-- Reference / master data. All spatial columns are GEOGRAPHY(...,4326) (AD4).

CREATE TABLE ambulance_type (
    ambulance_type_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name              VARCHAR(20) NOT NULL UNIQUE,          -- BLS / ALS / ICU
    level             INTEGER     NOT NULL UNIQUE CHECK (level > 0)
);

CREATE TABLE department (
    dept_id  INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name     VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE zone (
    zone_id        INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name           VARCHAR(100) NOT NULL UNIQUE,
    boundary       GEOGRAPHY(Polygon, 4326) NOT NULL,
    parent_zone_id INTEGER REFERENCES zone(zone_id) ON DELETE RESTRICT,
    CHECK (parent_zone_id IS NULL OR parent_zone_id <> zone_id)
);

CREATE TABLE zone_neighbour (
    zone_id           INTEGER NOT NULL REFERENCES zone(zone_id) ON DELETE CASCADE,
    neighbour_zone_id INTEGER NOT NULL REFERENCES zone(zone_id) ON DELETE CASCADE,
    PRIMARY KEY (zone_id, neighbour_zone_id),
    CHECK (zone_id <> neighbour_zone_id)
);

CREATE TABLE hospital (
    hospital_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name        VARCHAR(150) NOT NULL,
    location    GEOGRAPHY(Point, 4326) NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE hospital_department (
    hospital_id    INTEGER NOT NULL REFERENCES hospital(hospital_id) ON DELETE RESTRICT,
    dept_id        INTEGER NOT NULL REFERENCES department(dept_id)   ON DELETE RESTRICT,
    total_beds     INTEGER NOT NULL CHECK (total_beds >= 0),
    available_beds INTEGER NOT NULL CHECK (available_beds >= 0),
    PRIMARY KEY (hospital_id, dept_id),
    CHECK (available_beds <= total_beds)                     -- BR3
);

CREATE TABLE incident_type (
    incident_type_id      INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name                  VARCHAR(100) NOT NULL UNIQUE,
    required_dept_id      INTEGER NOT NULL REFERENCES department(dept_id),
    min_ambulance_type_id INTEGER NOT NULL REFERENCES ambulance_type(ambulance_type_id)
);
