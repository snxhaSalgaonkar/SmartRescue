# Architecture: SmartRescue

**Emergency Ambulance Dispatch and Hospital Coordination System**

| | |
|---|---|
| **Document** | Architecture and technical design |
| **Version** | 1.0 |
| **Depends on** | PRD.md (requirements F-*, BR*, AN*, decisions D1 to D9) |
| **Read with** | rules.md (how to write the code), phases.md (build order), design.md (UI), memory.md (progress) |

> **Golden rule:** business logic lives in PostgreSQL (constraints, stored functions, triggers). Flask only authenticates, checks the role, calls one stored function, and returns JSON. The frontend only displays and submits.

> **Version 1 record:** this is the original technical design. The corrected description of what V1 actually implements is in [`docs/v1/`](../docs/v1/README.md). Where this document and the implementation differ, the implementation and the V1 set win. Known stale references are annotated in §11.

---

## 1. Architecture Decisions

Decisions made in this document. They complete or refine PRD.md Section 9.2.

| # | Decision | Reason |
|---|---|---|
| AD1 | **Naming:** snake_case for tables, columns, functions. The table `User` is named `app_user` because `user` is a reserved word in PostgreSQL | Avoids quoting everywhere |
| AD2 | **Status values** are lowercase snake_case strings (for example `on_scene`). The UI maps them to display labels | Easy to compare in code and SQL |
| AD3 | **Timestamps** use `TIMESTAMPTZ`, not `TIMESTAMP` | Correct across time zones; safe for percentile maths |
| AD4 | **All spatial columns use GEOGRAPHY(…, 4326)**, including `zone.boundary` (Polygon). Distances come back in metres | Resolves D4 fully; no per-query casts |
| AD5 | **Crew link:** `app_user.ambulance_id` (nullable FK), set only for crew. Several crew can point to one ambulance | Resolves D6; mirrors `app_user.hospital_id` (D7) and avoids an extra table |
| AD6 | **Bed lifecycle:** dispatch decrements `available_beds` and creates a `bed_reservation` (`reserved`). On arrival confirmation the reservation becomes `released` and the bed **stays consumed** (the patient occupies it); staff raise `available_beds` when they discharge. On cancellation the reservation becomes `cancelled` and the bed is **returned** (+1) | Resolves the open question from PRD Section 8.1 |
| AD7 | **Added status values:** incident and assignment each get `cancelled` (needed for F-D9) | Cancelling must be distinguishable from completing |
| AD8 | **Active assignment** means status in `dispatched`, `on_scene`, `transporting`, `arrived` | Defines the predicate of the partial unique index |
| AD9 | **Completion:** the hospital's arrival confirmation completes the assignment, closes the incident and frees the ambulance automatically. The crew's availability toggle is only for moving an idle ambulance between `available` and `out_of_service` | Keeps F-C5 and F-H3 from overlapping |
| AD10 | **One active assignment per incident** in v1, checked inside `dispatch_ambulance` | Keeps the model simple; multi-ambulance incidents are a future extension |
| AD11 | **Live map uses polling** (every 5 seconds), not WebSockets | Simplest approach that satisfies F-D7 |
| AD12 | **Auth:** JWT in an HttpOnly cookie, with Next.js proxying `/api/*` to Flask so everything is same-origin | No token in `localStorage`; no CORS configuration |
| AD13 | **DB roles:** the app connects as `smartrescue_app`, which can read tables and call functions, but cannot directly modify operational tables (incident, assignment, bed_reservation, status_log). Those change only via `SECURITY DEFINER` functions | The database stays the source of truth even if the API has a bug |
| AD14 | **Responsible user for audit:** each stored function receives the acting user id and sets `app.current_user_id` for the transaction; the log trigger reads it into `status_log.changed_by` (nullable for system/seed actions) | Audit shows who did what without trusting the app layer to log it |

---

## 2. System Overview

```mermaid
flowchart LR
    subgraph Browser
        UI["Next.js app<br/>(React + Leaflet)"]
    end
    subgraph Server
        API["Flask REST API<br/>(auth + role check + 1 function call)"]
    end
    subgraph Database["PostgreSQL + PostGIS"]
        FN["Stored functions<br/>(dispatch, search, status)"]
        TR["Triggers<br/>(audit, guards)"]
        TB[("Tables, constraints,<br/>GiST + partial indexes")]
    end
    UI -- "/api/* (same origin, cookie JWT)" --> API
    API -- "Psycopg 3, parameterised" --> FN
    FN --> TB
    TB --> TR
    TR --> TB
```

**Layer responsibilities**

| Layer | Does | Does not |
|---|---|---|
| Next.js frontend | Screens, forms, map rendering, polling, role-based routing | Business rules, direct DB access |
| Flask API | Login, JWT, role decorator, input validation, call one stored function per request, map DB errors to HTTP errors | SQL business logic, multi-step transactions, ranking or scoring |
| PostgreSQL | Schema, constraints, ranking, dispatch, locking, status transitions, audit, analytics | Authentication tokens, HTTP concerns |

---

## 3. Tech Stack

Pin exact versions in `requirements.txt` and `package.json` during Phase 1 and record them in memory.md.

| Component | Choice | Minimum | Why |
|---|---|---|---|
| Database | PostgreSQL | 16 | ACID, triggers, window functions, recursive CTEs, row locks |
| Spatial | PostGIS | 3.4 | GEOGRAPHY, GiST, `ST_Distance`, `ST_DWithin`, `ST_ClusterDBSCAN` |
| Backend | Python + Flask | 3.12 / Flask 3 | Thin REST layer |
| DB driver | Psycopg 3 + `psycopg_pool` | 3.x | Parameterised queries, pooling, calls stored functions |
| Auth | Flask-JWT-Extended + argon2-cffi | latest stable | HttpOnly cookie JWT with CSRF protection; password hashing |
| Validation | Pydantic (or marshmallow) | latest stable | Request body validation at the API edge |
| Frontend | Next.js (App Router) + React + TypeScript | latest stable | Pages per role, route protection via middleware |
| Styling | Tailwind CSS | latest stable | Consistent, fast UI work (see design.md) |
| Map | Leaflet 1.9 + react-leaflet | 1.9.x | Markers, popups, click-to-place incident |
| Data fetching | SWR (or TanStack Query) | latest stable | Polling and caching |
| Testing | pytest (backend), psql scripts (DB), Playwright (optional E2E) | | |
| API testing | Postman | | Collection kept in `docs/postman/` |
| Local environment | Docker Compose (`postgis/postgis` image) | | One-command setup |
| Version control | Git and GitHub | | Branch per area |

---

## 4. Database Design

### 4.1 ER diagram (final)

```mermaid
erDiagram
    ZONE ||--o{ ZONE : "parent_of"
    ZONE ||--o{ ZONE_NEIGHBOUR : "neighbour_of"
    ZONE ||--o{ INCIDENT : "occurs_in"
    ZONE ||--o{ AMBULANCE : "home_zone"
    AMBULANCE_TYPE ||--o{ AMBULANCE : "is_of_type"
    AMBULANCE_TYPE ||--o{ INCIDENT_TYPE : "min_ambulance_type"
    DEPARTMENT ||--o{ INCIDENT_TYPE : "requires"
    INCIDENT_TYPE ||--o{ INCIDENT : "classified_as"
    HOSPITAL ||--o{ HOSPITAL_DEPARTMENT : "has_dept"
    DEPARTMENT ||--o{ HOSPITAL_DEPARTMENT : "has_dept"
    INCIDENT ||--o{ ASSIGNMENT : "has"
    AMBULANCE ||--o{ ASSIGNMENT : "performs"
    HOSPITAL ||--o{ ASSIGNMENT : "delivers_to"
    ASSIGNMENT ||--o| BED_RESERVATION : "reserves"
    HOSPITAL_DEPARTMENT ||--o{ BED_RESERVATION : "from"
    APP_USER ||--o{ INCIDENT : "reported_by"
    APP_USER ||--o{ ASSIGNMENT : "assigned_by"
    APP_USER ||--o{ STATUS_LOG : "changed_by"
    HOSPITAL ||--o{ APP_USER : "works_at"
    AMBULANCE ||--o{ APP_USER : "crewed_by"
```

`STATUS_LOG` refers to an incident, ambulance or assignment through `entity_type` plus `entity_id`. That is a polymorphic reference, so it has no declarative foreign key. A trigger validates it (Section 6).

### 4.2 Schema definition (DDL)

Files are applied in numeric order. This is the authoritative schema; if code and this section disagree, fix one of them and log it in memory.md.

**`001_extensions.sql`**

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
```

**`002_reference_tables.sql`**

```sql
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
```

**`003_core_tables.sql`**

```sql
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
```

**`004_indexes.sql`**

```sql
-- Spatial (GiST) indexes: the core of the nearest-ambulance performance claim
CREATE INDEX idx_incident_location   ON incident  USING GIST (location);
CREATE INDEX idx_ambulance_location  ON ambulance USING GIST (last_location);
CREATE INDEX idx_hospital_location   ON hospital  USING GIST (location);
CREATE INDEX idx_zone_boundary       ON zone      USING GIST (boundary);

-- Structural guarantee against double-booking (BR1)
CREATE UNIQUE INDEX uq_assignment_one_active_per_ambulance
    ON assignment (ambulance_id)
    WHERE status IN ('dispatched','on_scene','transporting','arrived');

-- Supporting B-tree indexes
CREATE INDEX idx_ambulance_available_zone ON ambulance (home_zone_id) WHERE status = 'available';
CREATE INDEX idx_assignment_incident      ON assignment (incident_id);
CREATE INDEX idx_assignment_hospital_open ON assignment (hospital_id)
    WHERE status IN ('dispatched','on_scene','transporting','arrived');
CREATE INDEX idx_incident_status          ON incident (status) WHERE status NOT IN ('closed','cancelled');
CREATE INDEX idx_incident_zone_time       ON incident (zone_id, reported_at);
CREATE INDEX idx_status_log_entity        ON status_log (entity_type, entity_id, changed_at);
CREATE INDEX idx_status_log_time          ON status_log (changed_at);
```

### 4.3 Normalisation notes

- All relations stay in 3NF (and BCNF), as in the PRD. `bed_reservation` has candidate keys `reservation_id` and `assignment_id`; every other attribute depends on those only. `hospital_id` and `dept_id` in it are the composite foreign key to `hospital_department`.
- The earlier incorrect dependency `(AmbulanceID, Status) → AssignmentID` is **not** part of the FD list; BR1 is enforced by the partial unique index (D5).
- `incident.zone_id` is stored, not derived (D9). A trigger fills it from the location when the caller passes none.

---

## 5. Stored Functions

All functions live in `database/migrations/005` to `007`. Every function that changes data is `SECURITY DEFINER`, sets `search_path = public`, validates the acting user and role, and sets `app.current_user_id` first (AD14).

### 5.1 Error codes

Custom SQLSTATE codes, raised with `RAISE EXCEPTION ... USING ERRCODE = 'SR001'`.

| SQLSTATE | Meaning | HTTP | API error code |
|---|---|---|---|
| `SR001` | No suitable ambulance available | 409 | `NO_AMBULANCE_AVAILABLE` |
| `SR002` | No hospital with the required department and a free bed | 409 | `NO_SUITABLE_HOSPITAL` |
| `SR003` | Invalid status transition | 409 | `INVALID_STATE_TRANSITION` |
| `SR004` | Incident already has an active assignment or is not in `reported` | 409 | `INCIDENT_NOT_DISPATCHABLE` |
| `SR005` | User not allowed to act on this record (wrong role, ambulance or hospital) | 403 | `FORBIDDEN` |
| `SR006` | Record not found | 404 | `NOT_FOUND` |
| `SR007` | Invalid input (for example bad bed counts) | 422 | `VALIDATION_ERROR` |

### 5.2 Function catalogue

| Function | Inputs | Output | Used by | Summary |
|---|---|---|---|---|
| `register_incident` | `lon`, `lat`, `incident_type_id`, `severity`, `user_id`, optional `zone_id` | `incident_id` | F-D1, F-D2 | Inserts incident with status `reported`; zone auto-filled by trigger if omitted |
| `find_nearest_ambulances` | `incident_id`, `limit` (5), `max_depth` (3) | ranked rows: ambulance, type, home zone, zone depth, `distance_m` | F-D3, F-D6 | Recursive zone expansion plus type filter plus distance ranking (5.3) |
| `recommend_hospitals` | `incident_id`, `limit` (5), weights | ranked rows: hospital, dept, beds, `distance_m`, `score` | F-D5 | Scores hospitals (5.4) |
| `dispatch_ambulance` | `incident_id`, `dispatcher_id` | assignment, ambulance, hospital summary | F-D4 | Locks and assigns in one transaction (5.5) |
| `update_assignment_status` | `assignment_id`, `new_status` (`on_scene`, `transporting`, `arrived`), `user_id` | updated assignment | F-C2, F-C3 | Validates the user is the crew of that ambulance; changes assignment, ambulance and incident statuses together (5.6) |
| `confirm_patient_arrival` | `assignment_id`, `user_id` | updated assignment | F-H3 | Hospital staff of the destination hospital only; requires status `arrived`; completes everything (5.6) |
| `cancel_incident` | `incident_id`, `user_id`, `reason` | void | F-D9 | Cancels the active assignment if any, returns the bed, frees the ambulance, sets incident `cancelled` |
| `set_ambulance_availability` | `ambulance_id`, `new_status` (`available`, `out_of_service`), `user_id` | void | F-C5 | Only when the ambulance has no active assignment |
| `update_ambulance_location` | `ambulance_id`, `lon`, `lat`, `user_id` | void | F-C4 | Updates `last_location` and `last_ping_at` |
| `update_bed_counts` | `hospital_id`, `dept_id`, `total_beds`, `available_beds`, `user_id` | row | F-H1 | Hospital staff of that hospital or admin; rejects `available > total` |
| `add_zone_neighbour` / `remove_zone_neighbour` | `zone_id`, `neighbour_id` | void | F-M4 | Keeps the relation symmetric (see trigger T6) |

Simple admin CRUD (users, ambulances, hospitals, departments, incident types, zones) uses plain `INSERT` and `UPDATE` through the API with parameterised queries, since it carries no business logic. The exception is password hashing, which happens in Flask before the insert.

### 5.3 `find_nearest_ambulances` (reference implementation)

```sql
CREATE FUNCTION find_nearest_ambulances(
    p_incident_id INTEGER, p_limit INTEGER DEFAULT 5, p_max_depth INTEGER DEFAULT 3)
RETURNS TABLE (ambulance_id INTEGER, reg_no VARCHAR, type_name VARCHAR,
               home_zone_id INTEGER, zone_depth INTEGER, distance_m DOUBLE PRECISION)
LANGUAGE sql STABLE AS $$
WITH RECURSIVE inc AS (
    SELECT i.location, i.zone_id, amt.level AS min_level
    FROM incident i
    JOIN incident_type it   ON it.incident_type_id = i.incident_type_id
    JOIN ambulance_type amt ON amt.ambulance_type_id = it.min_ambulance_type_id
    WHERE i.incident_id = p_incident_id
),
zone_search (zone_id, depth) AS (                      -- mutual aid (BR10)
    SELECT zone_id, 0 FROM inc
    UNION
    SELECT zn.neighbour_zone_id, zs.depth + 1
    FROM zone_search zs
    JOIN zone_neighbour zn ON zn.zone_id = zs.zone_id
    WHERE zs.depth < p_max_depth
),
zones AS (SELECT zone_id, MIN(depth) AS depth FROM zone_search GROUP BY zone_id)
SELECT a.ambulance_id, a.reg_no, t.name, a.home_zone_id, z.depth,
       ST_Distance(a.last_location, inc.location) AS distance_m
FROM inc
CROSS JOIN zones z
JOIN ambulance a      ON a.home_zone_id = z.zone_id AND a.status = 'available'
JOIN ambulance_type t ON t.ambulance_type_id = a.ambulance_type_id
                     AND t.level >= inc.min_level      -- BR4
ORDER BY z.depth, a.last_location <-> inc.location     -- home zone first, then nearest
LIMIT p_limit;
$$;
```

Notes:

- Home-zone ambulances rank before neighbouring-zone ones, so mutual aid only appears when needed.
- The `<->` operator lets the GiST index drive nearest-neighbour ordering. For the **benchmark** (Section 10), also test the plain global form: `ORDER BY last_location <-> :point LIMIT k` with the status filter, and compare with and without `idx_ambulance_location`.
- Inside PL/pgSQL functions, never name an output column the same as a table column (ambiguity error). Use the `p_` prefix for parameters and `v_` for variables.

### 5.4 `recommend_hospitals`

```sql
-- Lower score = better. Default weights: 70% distance, 30% occupancy.
WITH inc AS (
    SELECT i.location, it.required_dept_id
    FROM incident i JOIN incident_type it ON it.incident_type_id = i.incident_type_id
    WHERE i.incident_id = p_incident_id
),
cand AS (
    SELECT h.hospital_id, h.name, hd.dept_id, hd.available_beds, hd.total_beds,
           ST_Distance(h.location, inc.location) AS distance_m
    FROM inc
    JOIN hospital_department hd ON hd.dept_id = inc.required_dept_id
                               AND hd.available_beds > 0          -- BR5
    JOIN hospital h ON h.hospital_id = hd.hospital_id AND h.is_active
)
SELECT c.*,
       p_w_dist * COALESCE(c.distance_m / NULLIF(MAX(c.distance_m) OVER (), 0), 0)
     + p_w_beds * (1 - c.available_beds::float / c.total_beds) AS score
FROM cand c
ORDER BY score
LIMIT p_limit;
```

A hospital appears only if it has the required department and at least one free bed, so a recommendation can always take the patient.

### 5.5 `dispatch_ambulance` (the core transaction)

Steps, all inside the single transaction of the function call:

1. Set `app.current_user_id`; confirm the user is an active dispatcher.
2. `SELECT ... FROM incident WHERE incident_id = ? FOR UPDATE`. Raise `SR006` if missing. Raise `SR004` if status is not `reported` or an active assignment exists (AD10).
3. Loop over `find_nearest_ambulances(incident, 20)` in rank order. For each candidate run
   `SELECT ... FROM ambulance WHERE ambulance_id = ? AND status = 'available' FOR UPDATE SKIP LOCKED`.
   The first candidate that returns a row is the chosen ambulance (locked by this transaction). If none, raise `SR001`.
4. Loop over `recommend_hospitals(incident, 10)` in rank order. For each run the atomic claim
   `UPDATE hospital_department SET available_beds = available_beds - 1 WHERE hospital_id = ? AND dept_id = ? AND available_beds > 0`.
   The first one that updates a row is the chosen hospital. If none, raise `SR002` (the whole transaction rolls back, releasing the ambulance lock).
5. `INSERT` the `assignment` (`assigned_by` = dispatcher) and the `bed_reservation` (`reserved`).
6. `UPDATE ambulance SET status = 'dispatched'`; `UPDATE incident SET status = 'dispatched'`.
7. Triggers write `status_log` rows for the ambulance, incident and assignment.
8. Return the assignment, ambulance and hospital details.

Each loop iteration is a separate statement, so under `READ COMMITTED` every lock attempt sees the latest committed data. If two transactions race for the same ambulance, one gets the lock, the other skips it and takes the next-nearest. The partial unique index is the second, structural guarantee.

### 5.6 Status functions

**`update_assignment_status`** (crew)

| From | To | Assignment timestamp set | Ambulance becomes | Incident becomes |
|---|---|---|---|---|
| `dispatched` | `on_scene` | `on_scene_at` | `on_scene` | `in_progress` |
| `on_scene` | `transporting` | `transporting_at` | `transporting` | `in_progress` |
| `transporting` | `arrived` | `arrived_at` | `transporting` (unchanged) | `in_progress` |

Any other transition raises `SR003`. The function checks that the user's `ambulance_id` equals the assignment's ambulance (`SR005` otherwise).

**`confirm_patient_arrival`** (hospital staff)

Requires assignment status `arrived` and the user's `hospital_id` equal to the assignment's hospital. In one transaction it:

- sets assignment `completed` and `released_at = now()`
- sets `bed_reservation` to `released` (the bed stays consumed, AD6)
- sets the ambulance to `available`
- sets the incident to `closed` and `closed_at = now()`

**`cancel_incident`**

If an active assignment exists: assignment `cancelled`, reservation `cancelled`, `available_beds + 1` on the reserved department, ambulance `available`. Then incident `cancelled`.

---

## 6. Triggers

All trigger functions are in `008_triggers.sql`.

| ID | Trigger | Table, event | Purpose |
|---|---|---|---|
| T1 | `trg_log_incident` | `incident`, AFTER INSERT, and AFTER UPDATE OF status when the value changed | Writes a `status_log` row (`entity_type = 'incident'`) |
| T2 | `trg_log_ambulance` | `ambulance`, AFTER UPDATE OF status when the value changed | Same, for `'ambulance'` |
| T3 | `trg_log_assignment` | `assignment`, AFTER INSERT, and AFTER UPDATE OF status when the value changed | Same, for `'assignment'` |
| T4 | `trg_validate_log_entity` | `status_log`, BEFORE INSERT | Checks that `entity_id` exists in the table named by `entity_type` (BR8); raises an exception otherwise |
| T5 | `trg_status_log_immutable` | `status_log`, BEFORE UPDATE or DELETE | Always raises an exception, so the log is append-only |
| T6 | `trg_zone_neighbour_symmetry` | `zone_neighbour`, AFTER INSERT or DELETE | Inserts or deletes the reverse pair. Using `ON CONFLICT DO NOTHING` ends the recursion cleanly |
| T7 | `trg_assignment_guard` | `assignment`, BEFORE UPDATE OF status | Enforces the allowed progression (BR14): `dispatched → on_scene → transporting → arrived → completed`, plus `cancelled` from any active state. Stamps the matching timestamp so it cannot be forgotten |
| T8 | `trg_incident_set_zone` | `incident`, BEFORE INSERT | If `zone_id` is NULL, sets it from `ST_Covers(zone.boundary, location)`; raises an error if no zone contains the point |
| T9 | `trg_incident_status_guard` | `incident`, BEFORE UPDATE OF status | Blocks leaving `closed` or `cancelled` |

**Shared logging function:** one function `fn_log_status_change()` serves T1 to T3, receiving the entity type through `TG_ARGV[0]` and the id column name from `TG_ARGV[1]`. It reads the acting user with `current_setting('app.current_user_id', true)` and stores `NULLIF(..., '')::int` into `changed_by`.

**Insert logging:** T1 and T3 also log on INSERT (old status NULL), so each timeline starts with its creation event.

**Seeding:** historical seed data is bulk-loaded with these triggers disabled (`ALTER TABLE ... DISABLE TRIGGER`) and `status_log` rows are generated directly in the seed script, then triggers are re-enabled.

---

## 7. Concurrency Design

| Topic | Design |
|---|---|
| Transaction boundary | One API request = one stored function call = one transaction. Flask never holds a transaction open across several calls |
| Isolation level | `READ COMMITTED` (PostgreSQL default). It is enough because every contended resource is guarded by an explicit row lock or an atomic conditional `UPDATE` |
| Ambulance claim | `FOR UPDATE SKIP LOCKED` on the `ambulance` row, with the status checked in the same statement |
| Bed claim | `UPDATE ... SET available_beds = available_beds - 1 WHERE available_beds > 0` is atomic; two dispatches cannot both take the last bed. `CHECK (available_beds >= 0)` is the backstop |
| Structural backstop | Partial unique index `uq_assignment_one_active_per_ambulance` |
| Lock order | incident → ambulance → hospital_department. Always the same order, so no deadlocks |
| Retry | If PostgreSQL returns `40001` (serialization failure) or `40P01` (deadlock), the API retries the function call once, then returns 503 |
| Proof (Phase 6) | Test A, two `psql` sessions: both `BEGIN`, both call `dispatch_ambulance` for different incidents with exactly one available ambulance; the second must get `SR001` or the next ambulance, never the same one. Test B, a scripted test with N threads dispatching against M ambulances; assert that no ambulance has two active assignments and that assignments equal min(N, M). Test C, direct `INSERT` of a second active assignment for one ambulance must fail with a unique violation |

---

## 8. Backend (Flask)

### 8.1 Request lifecycle

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Next.js (proxy)
    participant F as Flask
    participant D as PostgreSQL
    B->>N: POST /api/incidents/42/dispatch (cookie JWT)
    N->>F: forward
    F->>F: verify JWT, check role = dispatcher
    F->>D: SELECT * FROM dispatch_ambulance(42, :user_id)
    D->>D: lock incident, lock ambulance (SKIP LOCKED), claim bed,<br/>insert assignment and reservation, update statuses
    D->>D: triggers write status_log rows
    D-->>F: assignment + hospital (or SQLSTATE SR001 / SR002)
    F-->>N: 200 {data} or 409 {error}
    N-->>B: JSON
```

### 8.2 Response and error format

Success: `{ "data": { ... } }`

Error: `{ "error": { "code": "NO_AMBULANCE_AVAILABLE", "message": "No suitable ambulance is available.", "details": {} } }`

| Database signal | HTTP | `error.code` |
|---|---|---|
| `SR001` to `SR007` | per Section 5.1 | per Section 5.1 |
| `23505` unique violation | 409 | `DUPLICATE` |
| `23503` foreign key violation | 422 | `INVALID_REFERENCE` |
| `23514` check violation | 422 | `VALIDATION_ERROR` |
| `55P03` lock not available | 409 | `RESOURCE_BUSY` |
| `40001`, `40P01` (after one retry) | 503 | `TRY_AGAIN` |
| Anything else | 500 | `INTERNAL_ERROR` (log the real error server side, never expose it) |

Other statuses: 400 malformed body, 401 not logged in, 403 role not allowed.

### 8.3 Authentication flow

1. `POST /api/auth/login` with email and password. Flask loads the user, verifies the argon2 hash, rejects inactive users.
2. Flask issues a JWT (claims: `sub` = user id, `role`, `hospital_id`, `ambulance_id`; lifetime 8 hours, about one shift) in an **HttpOnly, SameSite=Lax cookie** (Secure in production), with the CSRF double-submit token from Flask-JWT-Extended.
3. Every protected route uses `@role_required("dispatcher")` (or a list of roles). The decorator reads the claims and returns 401 or 403.
4. The stored functions re-check the role and ownership from the user id they receive (defence in depth).
5. `POST /api/auth/logout` clears the cookie. `GET /api/auth/me` returns the profile and role, which the frontend uses to route.

### 8.4 Connection handling

`backend/app/db.py` creates one `psycopg_pool.ConnectionPool` at startup. Each request borrows a connection, runs one `SELECT * FROM function(...)` inside `with conn.transaction():`, returns rows as dicts, and releases the connection.

### 8.5 API endpoints

All paths are prefixed `/api`. "Function" is the stored function called; "SQL" means a parameterised read or simple admin write.

**Auth and reference**

| Method | Path | Roles | Calls |
|---|---|---|---|
| POST | `/auth/login` | public | SQL |
| POST | `/auth/logout` | any | none |
| GET | `/auth/me` | any | SQL |
| GET | `/reference/incident-types` | any | SQL |
| GET | `/reference/zones` | any | SQL |
| GET | `/reference/ambulance-types` | any | SQL |
| GET | `/reference/departments` | any | SQL |

**Dispatcher**

| Method | Path | Roles | Calls |
|---|---|---|---|
| POST | `/incidents` | dispatcher | `register_incident` |
| GET | `/incidents?status=active` | dispatcher, admin | SQL |
| GET | `/incidents/<id>` | dispatcher, admin | SQL |
| GET | `/incidents/<id>/ambulance-candidates` | dispatcher | `find_nearest_ambulances` |
| GET | `/incidents/<id>/hospital-recommendations` | dispatcher | `recommend_hospitals` |
| POST | `/incidents/<id>/dispatch` | dispatcher | `dispatch_ambulance` |
| POST | `/incidents/<id>/cancel` | dispatcher | `cancel_incident` |
| GET | `/incidents/<id>/timeline` | dispatcher, admin | SQL over `status_log` |
| GET | `/map/snapshot` | dispatcher, admin | SQL (ambulances, hospitals, active incidents as GeoJSON-ready rows) |

**Crew**

| Method | Path | Roles | Calls |
|---|---|---|---|
| GET | `/crew/assignment` | crew | SQL (own ambulance's active assignment) |
| POST | `/assignments/<id>/status` | crew | `update_assignment_status` |
| PATCH | `/crew/ambulance/location` | crew | `update_ambulance_location` |
| PUT | `/crew/ambulance/availability` | crew | `set_ambulance_availability` |
| GET | `/crew/history` | crew | SQL |

**Hospital staff**

| Method | Path | Roles | Calls |
|---|---|---|---|
| GET | `/hospital/departments` | hospital_staff | SQL (own hospital) |
| PUT | `/hospital/departments/<dept_id>/beds` | hospital_staff | `update_bed_counts` |
| GET | `/hospital/incoming` | hospital_staff | SQL (open assignments to own hospital) |
| POST | `/assignments/<id>/confirm-arrival` | hospital_staff | `confirm_patient_arrival` |
| GET | `/hospital/reservations` | hospital_staff | SQL |

**Admin**

| Method | Path | Roles | Calls |
|---|---|---|---|
| GET, POST | `/admin/users` | admin | SQL |
| PATCH | `/admin/users/<id>` | admin | SQL (including deactivate) |
| GET, POST, PATCH | `/admin/ambulances` | admin | SQL |
| GET, POST, PATCH | `/admin/hospitals` | admin | SQL |
| GET, POST | `/admin/departments` | admin | SQL |
| GET, PUT | `/admin/hospitals/<id>/departments` | admin | SQL (set bed counts for a department) |
| GET, POST, PATCH | `/admin/zones` | admin | SQL |
| POST, DELETE | `/admin/zones/<id>/neighbours` | admin | `add_zone_neighbour`, `remove_zone_neighbour` |
| GET, POST, PATCH | `/admin/incident-types` | admin | SQL |
| GET | `/admin/analytics/response-times` | admin | view `v_response_time_percentiles` |
| GET | `/admin/analytics/hospital-load` | admin | view `v_hospital_load` |
| GET | `/admin/analytics/hotspots` | admin | function `incident_hotspots` |
| GET | `/admin/analytics/utilisation` | admin | view `v_ambulance_utilisation` |
| GET | `/admin/audit` | admin | SQL over `status_log` with filters |

**Sample: dispatch**

```
POST /api/incidents/42/dispatch          (no body)

200 OK
{
  "data": {
    "assignment_id": 1187,
    "incident_id": 42,
    "ambulance": { "ambulance_id": 17, "reg_no": "XX-00-AB-1234", "type": "ALS", "distance_m": 1840.5 },
    "hospital":  { "hospital_id": 6, "name": "City General", "dept_id": 2, "available_beds": 3, "distance_m": 3120.2 },
    "status": "dispatched"
  }
}

409 Conflict
{ "error": { "code": "NO_AMBULANCE_AVAILABLE", "message": "No suitable ambulance is available.", "details": {} } }
```

### 8.6 Backend layout rules

Routes are Flask blueprints, one per role area. A route function should be about 10 lines: decorate, validate, call a helper in `db.py`, return. No SQL strings in route files except simple reads; put function calls and queries in `backend/app/queries/` modules.

---

## 9. Frontend (Next.js)

### 9.1 Routes per role

`middleware.ts` calls `/api/auth/me` (or reads a role cookie) and redirects users away from areas their role cannot use (the API still enforces access).

| Role | Route | Screen |
|---|---|---|
| public | `/login` | Login |
| dispatcher | `/dispatcher` | Live map and active-incident list |
| dispatcher | `/dispatcher/incidents/new` | Register incident (map click for location) |
| dispatcher | `/dispatcher/incidents/[id]` | Incident detail: ranked ambulances, hospital recommendation, dispatch and cancel, timeline |
| crew | `/crew` | Current assignment, status buttons, location update, availability toggle |
| crew | `/crew/history` | Past assignments |
| hospital_staff | `/hospital` | Department bed counts (editable) |
| hospital_staff | `/hospital/incoming` | Incoming ambulances, confirm arrival |
| admin | `/admin` | Overview and analytics dashboards |
| admin | `/admin/users`, `/admin/ambulances`, `/admin/hospitals`, `/admin/zones`, `/admin/incident-types` | Master-data management |
| admin | `/admin/analytics` | Response times, hospital load, hotspots, utilisation |
| admin | `/admin/audit` | Audit log viewer |

### 9.2 Frontend rules of structure

- All HTTP goes through one module, `src/lib/api.ts`, which unwraps `{data}` or throws a typed `ApiError` with the `error.code`.
- The live map polls `/api/map/snapshot` every 5 seconds with SWR.
- Every page shows loading, empty, error and success states (details in design.md).
- Error codes map to friendly messages in `src/lib/errorMessages.ts` (for example `NO_AMBULANCE_AVAILABLE` → "No ambulance is free right now. Try again or widen the search.").

---

## 10. Analytics and Benchmarks

### 10.1 Analytics objects (`009_views_analytics.sql`)

| Object | Question | Key technique |
|---|---|---|
| `v_response_time_percentiles` | Response time (p50, p90, p95) by zone and hour of day | `PERCENTILE_CONT … WITHIN GROUP`, `GROUP BY` |
| `v_hospital_load` | Occupancy per hospital and rank | Aggregation, `RANK() OVER` |
| `incident_hotspots(p_days, p_eps_m, p_min_points, p_utm_srid)` | Where do incidents cluster? | `ST_ClusterDBSCAN` |
| `v_ambulance_utilisation` | Share of time each ambulance spends busy | Window functions with `LEAD` over `status_log` |
| `incident_timeline(p_incident_id)` | Full timeline of an incident (AN4) | Ordered `status_log` join across the three entity types |

**Response time** is defined as `on_scene_at − incident.reported_at`.

```sql
-- AN1: response-time percentiles by zone and hour
SELECT z.name AS zone, EXTRACT(HOUR FROM i.reported_at)::int AS hour_of_day, COUNT(*) AS n,
       PERCENTILE_CONT(0.5)  WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM a.on_scene_at - i.reported_at)) AS p50_s,
       PERCENTILE_CONT(0.9)  WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM a.on_scene_at - i.reported_at)) AS p90_s
FROM assignment a
JOIN incident i ON i.incident_id = a.incident_id
JOIN zone z     ON z.zone_id = i.zone_id
WHERE a.on_scene_at IS NOT NULL
GROUP BY z.zone_id, z.name, hour_of_day;

-- AN2: hospital load ranking
SELECT h.hospital_id, h.name,
       SUM(hd.total_beds) AS total_beds, SUM(hd.available_beds) AS available_beds,
       ROUND(100.0 * (1 - SUM(hd.available_beds)::numeric / NULLIF(SUM(hd.total_beds), 0)), 1) AS occupancy_pct,
       RANK() OVER (ORDER BY 1 - SUM(hd.available_beds)::numeric / NULLIF(SUM(hd.total_beds), 0) DESC) AS load_rank
FROM hospital h JOIN hospital_department hd USING (hospital_id)
GROUP BY h.hospital_id, h.name;

-- AN3: hotspots (project to a metric SRID so eps is in metres; the SRID is a config value)
WITH pts AS (
    SELECT incident_id, ST_Transform(location::geometry, :utm_srid) AS g
    FROM incident WHERE reported_at >= now() - make_interval(days => :days)
),
clustered AS (
    SELECT incident_id, g,
           ST_ClusterDBSCAN(g, eps := :eps_m, minpoints := :min_points) OVER () AS cluster_id
    FROM pts
)
SELECT cluster_id, COUNT(*) AS incidents,
       ST_AsGeoJSON(ST_Transform(ST_Centroid(ST_Collect(g)), 4326)) AS centroid
FROM clustered WHERE cluster_id IS NOT NULL
GROUP BY cluster_id ORDER BY incidents DESC;
```

### 10.2 Seed data plan (Phase 3)

| Table | Rows | Notes |
|---|---|---|
| zone | 8 to 12 | Polygons covering a configurable bounding box; parent zones plus neighbours |
| ambulance_type | 3 | BLS 1, ALS 2, ICU 3 |
| department | 8 to 10 | Trauma, Cardiology, ICU, Neurology and others |
| hospital, hospital_department | 30 hospitals, about 150 rows | Random but plausible bed counts |
| incident_type | 10 to 12 | Each with a required department and minimum ambulance type |
| ambulance | 500 | About 60% available, rest in other statuses; spread over zones |
| app_user | about 60 | 1 admin, a few dispatchers, crew per ambulance (sample), staff per hospital |
| incident and assignment (historical) | 50,000+ | Points via `ST_GeneratePoints` inside zone polygons, with clustered areas so hotspots are meaningful; realistic time-of-day distribution; complete timestamps |
| status_log | generated for the history | Inserted directly while triggers are disabled |

The seed script is `database/seed/generate_seed.py` driven by `seed_config.yaml` (bounding box, UTM SRID, row counts, random seed for reproducibility).

### 10.3 Benchmark plan (`database/benchmark/`)

| Query | Variant A (no index) | Variant B (GiST) | Record |
|---|---|---|---|
| Q1 nearest available ambulances to a point | `DROP INDEX idx_ambulance_location` or `SET enable_indexscan = off` | with `idx_ambulance_location` | Plan node type, execution time (ms), rows removed, buffers |
| Q2 incidents within 2 km of a point (`ST_DWithin`) | no `idx_incident_location` | with it | Same |
| Q3 zone lookup by point (`ST_Covers`) | no `idx_zone_boundary` | with it | Same |
| Q4 `dispatch_ambulance` end to end | n/a | n/a | Average and p95 over 100 runs |

Run each variant several times after `ANALYZE`, `EXPLAIN (ANALYZE, BUFFERS)`, and put the results in a table in the report. Keep raw output in `database/benchmark/results/`.

---

## 11. Repository Structure

```
smartrescue/
├── README.md                    # Setup and run guide
├── design.md                    # UI/UX design system
├── memory.md                    # Historical build memory
├── docker-compose.yml           # db (postgis), backend, frontend
├── .env.example
├── .gitignore
├── scripts/
│   ├── migrate.sh               # Applies database/migrations in order
│   ├── reset_db.sh              # Drop, migrate, seed
│   └── seed.sh
├── database/
│   ├── migrations/
│   │   ├── 001_extensions.sql
│   │   ├── 002_reference_tables.sql
│   │   ├── 003_core_tables.sql
│   │   ├── 004_indexes.sql
│   │   ├── 005_functions_search.sql        # find_nearest_ambulances, recommend_hospitals
│   │   ├── 006_functions_dispatch.sql      # register_incident, dispatch_ambulance, cancel_incident
│   │   ├── 007_functions_operations.sql    # status, beds, location, availability, zone neighbours
│   │   ├── 008_triggers.sql
│   │   ├── 009_views_analytics.sql
│   │   └── 010_roles_grants.sql
│   ├── seed/
│   │   ├── seed_config.yaml
│   │   ├── 01_reference_data.sql
│   │   └── generate_seed.py
│   ├── tests/
│   │   ├── test_constraints.sql
│   │   ├── test_triggers.sql
│   │   ├── test_functions.sql
│   │   └── concurrency/
│   │       ├── session_a.sql
│   │       ├── session_b.sql
│   │       └── parallel_dispatch_test.py
│   └── benchmark/
│       ├── q1_nearest_ambulance.sql
│       ├── q2_incidents_within.sql
│       ├── q3_zone_lookup.sql
│       └── results/
├── backend/
│   ├── requirements.txt
│   ├── wsgi.py
│   ├── app/
│   │   ├── __init__.py          # create_app()
│   │   ├── config.py
│   │   ├── db.py                # connection pool, call_function helper
│   │   ├── auth.py              # JWT setup, role_required, password hashing
│   │   ├── errors.py            # SQLSTATE → HTTP mapping, error handlers
│   │   ├── schemas.py           # request validation models
│   │   ├── queries/             # parameterised SQL grouped by area
│   │   └── routes/
│   │       ├── auth.py
│   │       ├── reference.py
│   │       ├── incidents.py       # incident routes + timeline
│   │       ├── crew.py
│   │       ├── hospital.py
│   │       ├── map.py
│   │       └── admin.py
│   └── tests/
├── frontend/
│   ├── package.json
│   ├── next.config.ts           # /api/* rewrite to Flask
│   ├── middleware.ts            # role-based redirects
│   └── src/
│       ├── app/
│       │   ├── login/page.tsx
│       │   └── (authenticated)/
│       │       ├── dispatcher/{page.tsx, incidents/new/page.tsx, incidents/[id]/page.tsx}
│       │       ├── crew/{page.tsx, history/page.tsx}
│       │       ├── hospital/{page.tsx, incoming/page.tsx}
│       │       └── admin/{page.tsx, users/, ambulances/, hospitals/, zones/, incident-types/, analytics/, audit/}
│       ├── components/
│       │   ├── ui/              # Button, Input, Table, Badge, Modal, Toast
│       │   ├── map/             # LiveMap, markers, LocationPicker
│       │   └── layout/          # Sidebar, Topbar
│       ├── lib/
│       │   ├── api.ts           # the only module that calls fetch
│       │   ├── errorMessages.ts
│       │   └── statusLabels.ts  # status value → label and colour
│       └── types/               # TypeScript types matching API responses
├── documents/
│   ├── PRD.md
│   ├── Architecture.md
│   ├── ERD.html
│   └── source documents (.docx/.pdf)
└── docs/
    ├── api/README.md
    ├── postman/
    ├── report/
    ├── er-diagram.md
    └── v1/                        # canonical corrected V1 set
```

> **Actual V1 layout notes:** `PRD.md` and `Architecture.md` live under `documents/`, not at the repository root; `rules.md` and `phases.md` were never supplied; there is no `routes/assignments.py` (assignment status is in `crew.py`, arrival confirmation in `hospital.py`); `docs/er-diagram.png` is optional and absent, while `documents/ERD.html` is the canonical ER diagram.

---

## 12. Environment and Configuration

`.env.example` (never commit the real `.env`):

| Variable | Used by | Example |
|---|---|---|
| `POSTGRES_DB` | db, backend | `smartrescue` |
| `POSTGRES_USER` | db (owner, used for migrations) | `smartrescue_owner` |
| `POSTGRES_PASSWORD` | db | `change-me` |
| `APP_DB_USER` / `APP_DB_PASSWORD` | backend runtime role | `smartrescue_app` / `change-me` |
| `DATABASE_URL` | backend | `postgresql://smartrescue_app:…@db:5432/smartrescue` |
| `JWT_SECRET_KEY` | backend | long random string |
| `JWT_ACCESS_TOKEN_HOURS` | backend | `8` |
| `COOKIE_SECURE` | backend | `false` in dev, `true` in production |
| `BACKEND_URL` | frontend rewrite target | `http://backend:5000` |
| `NEXT_PUBLIC_MAP_CENTER` | frontend | `lat,lon` of the seeded area |
| `UTM_SRID` | analytics, seed | metric SRID for the seeded area |

| Service | Port |
|---|---|
| PostgreSQL | 5432 |
| Flask | 5000 |
| Next.js | 3000 |

**Setup order:** copy `.env.example` to `.env` → `docker compose up -d db` → `scripts/migrate.sh` → `scripts/seed.sh` → start backend → start frontend.

**Migrations:** files are applied in order and recorded in a `schema_migrations` table. Never edit an applied migration; add a new numbered file. During early development, `reset_db.sh` can rebuild from scratch.

---

## 13. Traceability (PRD to architecture)

| PRD item | Where it is realised |
|---|---|
| F-D3, F-D6, G1 | `find_nearest_ambulances`, GiST indexes, benchmark Q1 |
| F-D5, G2, BR5 | `recommend_hospitals` |
| F-D4, G3, BR1, BR6, BR12 | `dispatch_ambulance`, `uq_assignment_one_active_per_ambulance`, bed `UPDATE` claim |
| F-C2, F-C3, BR14 | `update_assignment_status`, T7 |
| F-H1, F-H3, F-H4, D2 | `update_bed_counts`, `confirm_patient_arrival`, `bed_reservation` |
| G4, BR7, BR8, M4, M5 | Triggers T1 to T5, `incident_timeline` |
| G5, AN1 to AN5 | Section 10 views and functions |
| F-A1 to F-A4, M7 | Section 8.3, role decorator, middleware |
| D1 to D9 | Section 1 and the DDL in Section 4.2 |
