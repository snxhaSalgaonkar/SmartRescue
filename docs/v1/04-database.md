# 04 — Database Design

> Part of the [Version 1 documentation set](README.md). Describes the implemented V1 schema and behaviour.

The database is the core of SmartRescue. It owns the business rules, the concurrency guarantees, the audit trail, and the analytics. This document describes the implemented schema in `database/migrations/001–010`.

## 1. Entity-relationship model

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

`STATUS_LOG` references an incident, ambulance, or assignment through `entity_type` + `entity_id`. That is a polymorphic reference, so it has no declarative foreign key; trigger T4 validates it.

## 2. Tables

| Table | Purpose | Key rules |
|---|---|---|
| `ambulance_type` | BLS / ALS / ICU classes | `name` unique; `level` unique and > 0 |
| `department` | Hospital departments (Trauma, Cardiology, ICU, …) | `name` unique |
| `zone` | Geographic service zones | `boundary GEOGRAPHY(Polygon,4326)`; optional `parent_zone_id`; no self-parent |
| `zone_neighbour` | Symmetric zone adjacency for mutual aid | Composite PK; no self-neighbour; T6 keeps it symmetric |
| `hospital` | Partner hospitals | `location GEOGRAPHY(Point,4326)`; `is_active` |
| `hospital_department` | Beds per hospital department | `available_beds <= total_beds`; both ≥ 0 |
| `incident_type` | Incident classification | Required department + minimum ambulance type |
| `ambulance` | Fleet vehicles | Unique `reg_no`; `home_zone_id`; status check; available requires `last_location` |
| `app_user` | Login and role identity | Unique lower-case `email`; role check; hospital/ambulance link checks |
| `incident` | Emergency report | `location`, `zone_id`, type, severity 1–5, status check |
| `assignment` | One response by one ambulance | FK incident/ambulance/hospital; status check; timestamp ordering checks |
| `bed_reservation` | Bed claimed at dispatch | One per assignment; status `reserved/released/cancelled` |
| `status_log` | Append-only audit trail | Polymorphic entity reference; T4 validates; T5 blocks UPDATE/DELETE |

### 2.1 Status vocabularies

| Entity | Allowed values |
|---|---|
| `ambulance.status` | `available`, `dispatched`, `on_scene`, `transporting`, `out_of_service` |
| `incident.status` | `reported`, `dispatched`, `in_progress`, `closed`, `cancelled` |
| `assignment.status` | `dispatched`, `on_scene`, `transporting`, `arrived`, `completed`, `cancelled` |
| `bed_reservation.status` | `reserved`, `released`, `cancelled` |
| `app_user.role` | `admin`, `dispatcher`, `crew`, `hospital_staff` |
| `status_log.entity_type` | `incident`, `ambulance`, `assignment` |

### 2.2 Important constraints

- `ambulance.status = 'available'` requires `last_location IS NOT NULL`.
- `app_user`: `(role = 'hospital_staff') = (hospital_id IS NOT NULL)` and `(role = 'crew') = (ambulance_id IS NOT NULL)`.
- `app_user.email = lower(app_user.email)`.
- `assignment` timestamp checks enforce `dispatched_at <= on_scene_at <= transporting_at <= arrived_at` when present.
- `bed_reservation` has a **unique** `assignment_id` and a composite FK `(hospital_id, dept_id)` to `hospital_department`.

## 3. Spatial design

All spatial columns use `GEOGRAPHY(..., 4326)`:

- `incident.location`
- `ambulance.last_location`
- `hospital.location`
- `zone.boundary`

Distances returned by `ST_Distance` on `GEOGRAPHY` are in metres, with no per-query casts.

Spatial indexes (GiST):

```sql
CREATE INDEX idx_incident_location  ON incident  USING GIST (location);
CREATE INDEX idx_ambulance_location ON ambulance USING GIST (last_location);
CREATE INDEX idx_hospital_location  ON hospital  USING GIST (location);
CREATE INDEX idx_zone_boundary      ON zone      USING GIST (boundary);
```

Nearest-neighbour ordering uses the `<->` operator so the GiST index can drive the scan. `ST_Covers` is used for point-in-zone lookup.

## 4. Indexes

| Index | Type | Purpose |
|---|---|---|
| `idx_incident_location` | GiST | Spatial incident queries |
| `idx_ambulance_location` | GiST | Nearest-ambulance query |
| `idx_hospital_location` | GiST | Spatial hospital queries |
| `idx_zone_boundary` | GiST | Point-in-zone lookup |
| `uq_assignment_one_active_per_ambulance` | Partial unique | BR1: at most one active assignment per ambulance |
| `uq_assignment_one_active_per_incident` | Partial unique | AD10: at most one active assignment per incident |
| `idx_ambulance_available_zone` | Partial B-tree | Available ambulances by home zone |
| `idx_assignment_incident` | B-tree | Assignment lookups by incident |
| `idx_assignment_hospital_open` | Partial B-tree | Open incoming assignments by hospital |
| `idx_incident_status` | Partial B-tree | Non-final incidents |
| `idx_incident_zone_time` | B-tree | Analytics by zone and time |
| `idx_status_log_entity` | B-tree | Timeline/audit by entity |
| `idx_status_log_time` | B-tree | Audit by time |
| `idx_bed_reservation_status` | B-tree | Reservation filtering |
| `idx_user_role` | Partial B-tree | Active users by role |

The partial unique indexes define "active assignment" as:

```sql
status IN ('dispatched','on_scene','transporting','arrived')
```

`arrived` is still active because the hospital has not confirmed completion yet.

## 5. Stored functions

### 5.1 Read-only ranking functions (migration 005)

| Function | Purpose |
|---|---|
| `find_nearest_ambulances(p_incident_id, p_limit=5, p_max_depth=3)` | Recursive zone expansion; filter available + type level; order by zone depth, then `<->` distance |
| `recommend_hospitals(p_incident_id, p_limit=5, p_w_dist=0.7, p_w_beds=0.3)` | Filter required department with a free bed; score by distance and occupancy |

`find_nearest_ambulances` effectively ranks home zone first. It does **not** use road travel time.

### 5.2 Dispatch functions (migration 006)

| Function | Purpose |
|---|---|
| `fn_set_actor(p_user_id, p_allowed_roles)` | Internal shared check: user exists, is active, has an allowed role; sets `app.current_user_id` |
| `register_incident(lon, lat, incident_type_id, severity, user_id, zone_id=NULL)` | Insert a `reported` incident; trigger T8 derives the zone when omitted |
| `dispatch_ambulance(incident_id, dispatcher_id)` | Lock incident, claim first lockable ambulance, claim first available bed, insert assignment + reservation, update statuses |
| `cancel_incident(incident_id, user_id, reason=NULL)` | Cancel an active assignment, cancel its reservation, return the bed, free the ambulance, cancel the incident |

### 5.3 Operational functions (migration 007)

| Function | Purpose |
|---|---|
| `update_assignment_status(assignment_id, new_status, user_id)` | Crew-only; enforce `dispatched → on_scene → transporting → arrived` |
| `confirm_patient_arrival(assignment_id, user_id)` | Hospital-only; require `arrived`; complete assignment, release reservation, free ambulance, close incident |
| `set_ambulance_availability(ambulance_id, new_status, user_id)` | Crew-only idle toggle `available ↔ out_of_service`; requires no active assignment and a position to become available |
| `update_ambulance_location(ambulance_id, lon, lat, user_id)` | Crew-only; update `last_location` and `last_ping_at` |
| `update_bed_counts(hospital_id, dept_id, total, available, user_id)` | Hospital staff own hospital, or admin; validate bounds |
| `add_zone_neighbour(zone_id, neighbour_id, user_id)` | Admin; insert; T6 adds the reverse pair |
| `remove_zone_neighbour(zone_id, neighbour_id, user_id)` | Admin; delete; T6 deletes the reverse pair |

### 5.4 Analytics objects (migration 009)

| Object | Type | Purpose |
|---|---|---|
| `v_response_time_percentiles` | View | p50/p90/p95 response time by zone and hour |
| `v_hospital_load` | View | Occupancy percentage and load rank per hospital |
| `incident_hotspots(days, eps_m, min_points, utm_srid)` | Function | `ST_ClusterDBSCAN` hotspot clusters |
| `v_ambulance_utilisation` | View | Busy seconds and utilisation percentage per ambulance |
| `incident_timeline(incident_id)` | Function | Ordered timeline across incident, assignment, and ambulance log rows |

## 6. Triggers

| ID | Trigger | Purpose |
|---|---|---|
| T1 | `trg_log_incident` | Log incident status on insert and status update |
| T2 | `trg_log_ambulance` | Log ambulance status changes |
| T3 | `trg_log_assignment` | Log assignment status on insert and status update |
| T4 | `trg_validate_log_entity` | Validate the polymorphic `status_log` reference |
| T5 | `trg_status_log_immutable` | Block UPDATE/DELETE on `status_log` (append-only) |
| T6 | `trg_zone_neighbour_symmetry` | Keep `zone_neighbour` symmetric on insert/delete |
| T7 | `trg_assignment_guard` | Enforce allowed assignment transitions and stamp timestamps |
| T8 | `trg_incident_set_zone` | Derive `incident.zone_id` with `ST_Covers` when omitted |
| T9 | `trg_incident_status_guard` | Block leaving `closed` or `cancelled` incident states |

Trigger T7 stamps:

| New status | Stamped column |
|---|---|
| `on_scene` | `on_scene_at = now()` |
| `transporting` | `transporting_at = now()` |
| `arrived` | `arrived_at = now()` |
| `completed` | `released_at = now()` |
| `cancelled` | `released_at = now()` |

The assignment audit row records the status change; the timestamp is stamped by T7.

## 7. Concurrency design

| Mechanism | V1 implementation |
|---|---|
| Transaction boundary | One API request = one function call = one transaction |
| Isolation | PostgreSQL `READ COMMITTED` |
| Incident lock | `SELECT ... FOR UPDATE` on the incident |
| Ambulance claim | Iterate ranked candidates; `SELECT ... FOR UPDATE SKIP LOCKED` with `status = 'available'` |
| Bed claim | `UPDATE hospital_department SET available_beds = available_beds - 1 WHERE ... AND available_beds > 0` |
| Structural guarantee | Partial unique index on active assignments per ambulance |
| Second guarantee | Partial unique index on active assignments per incident |
| Lock order | incident → ambulance → hospital_department |
| Retry | Flask retries once on `40001`/`40P01`, then returns `503 TRY_AGAIN` |

The two-session and N-thread tests both produced exactly one winner and one `SR004` conflict, with one active assignment and zero double-bookings.

## 8. Bed lifecycle

| Event | `hospital_department.available_beds` | `bed_reservation.status` |
|---|---|---|
| Dispatch | −1 (atomic, only if > 0) | `reserved` |
| Cancellation | +1 (capped at `total_beds`) | `cancelled` |
| Hospital arrival confirmation | unchanged (patient occupies the bed) | `released` |
| Staff discharge / manual bed update | staff raise `available_beds` | unchanged |

Important distinction:

- "Released" means the **reservation record** is closed; it does **not** return the bed.
- Only **cancellation** returns the bed automatically.
- After arrival, the bed stays consumed until hospital staff manually increase `available_beds`.

This corrects the original PRD wording that said a bed is "released on arrival confirmation or cancellation"; the implemented behaviour is above.

## 9. Normalisation notes

- Reference data (types, departments, zones, hospitals) is factored into separate tables.
- `bed_reservation` has candidate keys `reservation_id` and `assignment_id`; `(hospital_id, dept_id)` is a composite FK.
- `incident.zone_id` is stored, not derived per query, to satisfy decision D9 and to handle boundary cases; T8 fills it when omitted.
- BR1 is enforced by a partial unique index, not by a functional dependency; the FD list does not contain `(ambulance_id, status) → assignment_id`.
- All timestamps are `TIMESTAMPTZ`.
- Status values are lowercase snake_case; the UI maps them to display labels.

## 10. Seed data

Driven by `database/seed/seed_config.yaml` (deterministic `random_seed: 42`):

| Item | Count / value |
|---|---|
| Zones | 12 (3 × 4 grid) |
| Hospitals | 30 |
| Ambulances | 500 (~60% available) |
| Historical incidents | 50,000 |
| Reported demo incidents | 20 |
| Active demo incidents | 3 |
| Historical assignment fraction | 0.90 |
| Crew accounts | ~60 (one per sampled ambulance) |
| `status_log` rows after seed | 597,164 |
| Total incidents | 50,023 |
| Area | Bengaluru-like bbox `77.38–77.78 E`, `12.80–13.12 N` |
| Metric SRID | `32643` |
| Demo password | `SmartRescue@123` |

The seed truncates operational tables first. Historical points are generated inside zone polygons with clustered areas so hotspot analytics are meaningful. Triggers are disabled while historical `status_log` rows are inserted directly.

## 11. Reference rules

- Ambulance types: BLS (level 1), ALS (level 2), ICU (level 3). A higher level can serve a lower-level need.
- Severity: 1 (minor) to 5 (critical). It is stored and displayed, but does not change dispatch selection in V1.
- One active assignment per incident (AD10).
- One active assignment per ambulance (BR1).
- Hospital candidates must have the incident type's required department **and** at least one free bed.
- Mutual aid expands through `zone_neighbour` up to depth 3 by default.
