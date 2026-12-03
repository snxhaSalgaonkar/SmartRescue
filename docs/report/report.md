# SmartRescue — Project Report

**Emergency Ambulance Dispatch and Hospital Coordination System**

> Status: complete. Design details come from the implemented repository; measured results are from local verification on PostgreSQL 14.24 + PostGIS 3.2.0 (the documented deployment target remains PostgreSQL 16 + PostGIS 3.4). Raw benchmark output is in `database/benchmark/results/`. The corrected, canonical V1 record is [`docs/v1/`](../v1/README.md).

## 1. Problem statement

Manual dispatching — phone calls, paper logs and disconnected spreadsheets — creates four recurring failures in EMS coordination (PRD §2):

| # | Problem | Consequence |
|---|---|---|
| P1 | No fast way to find the nearest available ambulance | Slower response, especially under time pressure |
| P2 | Ambulances sent to unsuitable hospitals | Patient routed to a hospital with no free beds or no relevant department, forcing a second transfer |
| P3 | Double-booking of ambulances | Two dispatchers assign the same ambulance to two incidents at once |
| P4 | No usable performance history | Response times, slow zones and station needs cannot be measured |

## 2. Goals

From PRD §3 (G1–G6) and the measurable targets M1–M7:

| Goal | Implementation | Verification target |
|---|---|---|
| G1 nearest suitable ambulance in one indexed query | `find_nearest_ambulances`, GiST index on `ambulance.last_location`, recursive zone expansion | M1: `EXPLAIN ANALYZE` shows an index scan; M2: speed-up tabulated |
| G2 hospital that can take the patient | `recommend_hospitals` (required department + free bed + distance/occupancy score) | Functional test on seeded data |
| G3 conflict-free allocation under concurrency | `dispatch_ambulance` with `FOR UPDATE SKIP LOCKED`, atomic bed `UPDATE`, partial unique index | M3: zero double-bookings across N parallel dispatches |
| G4 complete automatic audit trail | Triggers T1–T3 write `status_log`; T4 validates, T5 makes it append-only | M4: 100% of transitions logged; M5: timeline reconstructable |
| G5 advanced SQL analytics | Views/functions in `009_views_analytics.sql` | Sample dashboard queries |
| G6 normalised 3NF spatial schema | Migrations 001–004 | Schema review / FD analysis |

## 3. Architecture

```mermaid
flowchart LR
    UI["Next.js App Router<br/>(React, TS, Tailwind, Leaflet, SWR)"] -->|"/api/* same-origin, JWT cookie"| API["Flask 3 REST API<br/>auth + role check + one function call"]
    API -->|"Psycopg 3 pool"| DB["PostgreSQL 16 + PostGIS 3.4<br/>functions, triggers, constraints, indexes"]
```

- **Golden rule:** business logic lives in PostgreSQL; Flask authenticates, checks the role, calls one stored function and returns JSON; the frontend only displays and submits.
- **Auth:** JWT in an HttpOnly, SameSite=Lax cookie, double-submit CSRF token (`X-CSRF-TOKEN`) on mutations, argon2 password hashing. Next.js rewrites `/api/*` to Flask, so no CORS is needed.
- **Roles:** `admin`, `dispatcher`, `crew`, `hospital_staff`. API decorators enforce access; stored functions re-check role and record ownership (`app.current_user_id` set per call).
- **Runtime roles:** migrations/seed use `smartrescue_owner`; Flask uses `smartrescue_app`, which cannot directly modify operational tables (`incident`, `assignment`, `bed_reservation`, `status_log`) — those change only through `SECURITY DEFINER` functions.
- **Live map:** polls `/api/map/snapshot` every 5 seconds; no WebSockets.
- **Deployment:** development Docker Compose stack (`postgis/postgis:16-3.4`, `python:3.12-slim`, `node:22-alpine`); production images are future work.

Repository layout: `database/migrations/` (001–010), `database/seed/`, `backend/`, `frontend/`, `scripts/`, `documents/`, `docs/`.

## 4. Database design

### 4.1 Normalisation (3NF / BCNF)

Core tables: `app_user`, `zone`, `zone_neighbour`, `ambulance_type`, `ambulance`, `department`, `hospital`, `hospital_department`, `incident_type`, `incident`, `assignment`, `bed_reservation`, `status_log` (`app_user` avoids the reserved word `user`).

- Non-key attributes depend only on the key of their relation; reference data (types, departments, zones) is factored out rather than repeated.
- `bed_reservation` has candidate keys `reservation_id` and `assignment_id`; `(hospital_id, dept_id)` is a composite FK to `hospital_department`.
- `incident.zone_id` is stored (not derived per query) to satisfy the 3NF/design decision D9; trigger T8 fills it from the point-in-polygon check when omitted.
- BR1 (one active assignment per ambulance) is enforced structurally by the partial unique index `uq_assignment_one_active_per_ambulance`, not by a functional dependency.
- All timestamps are `TIMESTAMPTZ`; status values are lowercase snake_case strings.
- ER overview: [`docs/er-diagram.md`](../er-diagram.md), source export `documents/ERD.html`.

### 4.2 Spatial design

- All spatial columns are `GEOGRAPHY(..., 4326)`: `incident.location`, `ambulance.last_location`, `hospital.location`, `zone.boundary`. Distances are returned in metres, with no per-query casts.
- GiST indexes: `idx_incident_location`, `idx_ambulance_location`, `idx_hospital_location`, `idx_zone_boundary`. Nearest-neighbour ordering uses `<->` so the index can drive the scan.
- `find_nearest_ambulances` uses a recursive CTE over `zone_neighbour` (mutual aid up to `max_depth`, default 3), filters by minimum ambulance type level, and orders home-zone candidates before neighbouring ones, then by distance.
- Supporting B-tree/partial indexes cover active assignments, available ambulances by zone, open incidents and the audit log.

### 4.3 Stored functions and triggers

Functions (migrations 005–007): `register_incident`, `find_nearest_ambulances`, `recommend_hospitals`, `dispatch_ambulance`, `update_assignment_status`, `confirm_patient_arrival`, `cancel_incident`, `set_ambulance_availability`, `update_ambulance_location`, `update_bed_counts`, `add_zone_neighbour`, `remove_zone_neighbour`; analytics function `incident_hotspots` and `incident_timeline` (009). Mutating functions are `SECURITY DEFINER`, set `search_path = public`, validate the acting user and set `app.current_user_id` for the audit trigger.

Triggers (008):

| ID | Purpose |
|---|---|
| T1–T3 | Write `status_log` rows on incident/ambulance/assignment status changes (and on insert for incident/assignment) |
| T4 | Validate the polymorphic `status_log.entity_type`/`entity_id` reference |
| T5 | Make `status_log` append-only |
| T6 | Keep `zone_neighbour` symmetric |
| T7 | Enforce assignment progression and stamp the matching timestamp |
| T8 | Derive `incident.zone_id` from `ST_Covers(zone.boundary, location)` |
| T9 | Block leaving terminal incident states |

The bed lifecycle: dispatch decrements `available_beds` and creates a `reserved` reservation; hospital arrival confirmation marks it `released` but the bed stays consumed; cancellation marks it `cancelled` and returns the bed.

## 5. Concurrency design

| Mechanism | Design |
|---|---|
| Transaction boundary | One API request = one stored function call = one transaction; Flask never spans multiple calls |
| Isolation | PostgreSQL `READ COMMITTED`; every contended resource has an explicit lock or atomic conditional update |
| Ambulance claim | `SELECT … FOR UPDATE SKIP LOCKED` with the `available` status checked in the same statement |
| Bed claim | `UPDATE hospital_department SET available_beds = available_beds - 1 WHERE … AND available_beds > 0`; `CHECK (available_beds >= 0)` is the backstop |
| Structural guarantee | Partial unique index on active assignments per ambulance |
| Lock order | incident → ambulance → hospital_department (prevents deadlocks) |
| Retry | API retries once on `40001`/`40P01`, then returns `503 TRY_AGAIN` |
| Proof plan | Two-session `psql` test, N-thread dispatch test (assert assignments = min(N, M), zero double-bookings), and a direct duplicate-insert test that must fail with a unique violation |

Result: the deterministic two-thread proof produced exactly one winner and one `SR004` conflict; the incident ended with exactly one active assignment and zero double-bookings. The manual two-session `psql` scripts produced the same outcome (A `SUCCESS`, B `CONFLICT (SR004)`). Cleanup removes the test incident, assignment, reservation and audit rows created by the proof.

## 6. Analytics

Objects in `database/migrations/009_views_analytics.sql`:

| Object | Question | Technique |
|---|---|---|
| `v_response_time_percentiles` | p50/p90/p95 response time by zone and hour (response time = `on_scene_at − reported_at`) | `PERCENTILE_CONT ... WITHIN GROUP`, grouping |
| `v_hospital_load` | Occupancy and load rank per hospital | `SUM`, `RANK() OVER` |
| `incident_hotspots(days, eps_m, min_points, utm_srid)` | Incident clusters | `ST_ClusterDBSCAN`, `ST_Transform` to metric SRID (`UTM_SRID=32643` by default) so `eps` is metres |
| `v_ambulance_utilisation` | Share of time each ambulance is busy | Aggregated assignment time spans (`busy_seconds / observed_span`) |
| `incident_timeline(incident_id)` | Full status history of an incident | Ordered join across entity types |

Seed supports the analytics: 50,000 historical incidents with clustered points and realistic time-of-day distribution, 500 ambulances, 30 hospitals (`database/seed/seed_config.yaml`, deterministic `random_seed: 42`).

## 7. Testing strategy

| Layer | Method |
|---|---|
| Database | `psql` scripts for constraints, triggers and functions (`database/tests/`), concurrency sessions and parallel dispatch test, `EXPLAIN (ANALYZE, BUFFERS)` benchmarks Q1–Q4 (`database/benchmark/`) |
| Backend | pytest (`backend/tests/`, run with `PYTHONPATH=backend python -m pytest backend/tests -q`): auth/role matrix, response envelope, SQLSTATE→HTTP mapping, CSRF |
| Frontend | `npm run typecheck` and `npm run build` pass (19 pages generated); role routes are guarded by middleware and `RoleGuard`. No browser E2E was run. |
| API | Postman collection in `docs/postman/` for full login → dispatch → arrival → analytics smoke tests |
| Acceptance | M1–M7 from PRD §3.2; end-to-end scenario from PRD §8.1 |

## 8. Results

Measured on the local WSL verification database (PostgreSQL 14.24, PostGIS 3.2,
synthetic seed: 50,023 incidents, 500 ambulances, 30 hospitals, 12 zones).
These are single-run observations, not medians.

| Metric | Target | Measured | Evidence |
|---|---|---|---|
| M1 GiST index used for nearest-ambulance query | Index scan, no sequential scan | **PASS** — `Index Scan using idx_ambulance_location`, nested loop, `Order By: last_location <-> point` | `database/benchmark/results/q1_nearest_ambulance_raw.txt` |
| M2 speed-up vs no spatial index | Measurable reduction in ms | **PASS** — Q1 35.695 → 2.064 ms (~17×); Q2 331.983 → 7.262 ms (~46×). Q3 is inconclusive with only 12 zones. | `database/benchmark/results/README.md` and `q1`/`q2`/`q3` raw output |
| M3 double-bookings under N dispatches | 0 | **PASS** — 1 winner, 1 `SR004`, 1 active assignment; manual two-session test agrees | `database/tests/concurrency/parallel_dispatch_test.py`, `session_a.sql`, `session_b.sql` |
| M4 audit coverage | 100% of tested transitions logged | **PASS** — T1/T1b/T2/T3 assert one log row per changed status and none for unchanged status; T5 blocks UPDATE/DELETE; T4 rejects dangling entities | `database/tests/test_triggers.sql` (10 checks) |
| M5 timeline reconstruction | Full timeline from `status_log` | **PASS** — `incident_timeline()` returned rows for the test incident; F6 also checks response/hospital/utilisation views | `database/tests/test_functions.sql` F6 |
| M6 dataset size | ≥50k incidents, 500 ambulances, 30 hospitals | **PASS** — 50,023 incidents (50,000 historical + 20 reported + 3 active), 500 ambulances, 30 hospitals, 12 zones | `database/seed/seed_config.yaml` + seeder output |
| M7 role enforcement | All endpoints reject wrong roles | **PASS** — pytest asserts 403 for dispatcher→admin, staff→admin, dispatcher→audit and crew→hospital; Postman collection covers all four roles | `backend/tests/test_api.py`, `docs/postman/` |
| Dispatch latency (avg / p95 over 100 runs) | — | avg **1.326 ms**, p95 **2.324 ms** (min 0.660, max 10.448) | `database/benchmark/results/q4_dispatch_raw.txt` |

SQL/concurrency test logs are saved in `database/tests/results/`; the final seed counts are in `database/tests/results/final_counts.txt`.

## 9. Assumptions

- Single-tenant EMS organisation, one role per user, fictional city centred on configurable coordinates (default Bengaluru-like bounding box).
- No GPS hardware: crew location is entered/simulated. No road-network routing — distance is geodesic (`ST_Distance` on GEOGRAPHY).
- One active assignment per incident in v1; mutual aid search depth default 3; hospital score weights default 0.7 distance / 0.3 occupancy.
- Demo credentials in `seed_config.yaml` are for local demonstration only; secrets in `.env.example` must be changed for any deployment.
- Architecture.md v1.0 is authoritative over older synopsis/ER/FD documents when they conflict.

## 10. Limitations

- Development-only Compose setup (pip/npm at startup, Flask dev server, bind mounts); production Dockerfiles and deployment configuration are not yet provided.
- No WebSockets (5-second polling), no multi-ambulance incidents, no telephony/payments/patient medical records/native app.
- Seed data is synthetic; performance figures are single-run observations for the seeded distribution and this hardware, not medians.
- Q3 has only 12 zone rows, so the planner prefers a sequential scan; GiST is valuable for Q1/Q2 but not measurably better for Q3 at this scale.
- Frontend verification is TypeScript + production build only; no browser E2E run was performed.
- Local verification used PostgreSQL 14.24/PostGIS 3.2 while the documented target is PostgreSQL 16/PostGIS 3.4; all features used are supported locally.

## 11. Conclusion

SmartRescue demonstrates a database-centric design for emergency dispatch: a 3NF spatial schema with GiST indexes and stored functions answers the nearest-ambulance and suitable-hospital questions in one transaction; row locks, conditional updates and a partial unique index prevent double-booking; triggers provide a complete, immutable audit trail; and advanced SQL views turn operational history into actionable analytics. The Flask API and Next.js UI remain thin, role-aware clients. The recorded results in §8 provide quantitative evidence for the stated goals: indexed spatial queries are 17–46× faster on the seeded dataset, concurrent dispatch produces zero double-bookings, and 100 dispatch calls average 1.326 ms.
