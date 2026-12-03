# 02 — Features and Access

> Part of the [Version 1 documentation set](README.md). Lists only features that exist in V1.

## 1. Feature catalogue by role

Status legend: **Implemented** = present and working in V1; **Partially implemented** = the capability exists through a documented workaround, without a dedicated feature; **Not in V1** = intentionally absent.

### 1.1 Authentication and access (all roles)

| ID | Feature | Status | Notes |
|---|---|---|---|
| F-A1 | Log in with email and password | Implemented | argon2 password hashes; inactive users rejected |
| F-A2 | Session/token authentication with logout | Implemented | JWT in HttpOnly, SameSite=Lax cookie; logout clears cookie |
| F-A3 | Role-based access control on every API endpoint and frontend route | Implemented | Flask `role_required`; Next.js middleware + `RoleGuard`; API is the enforcement point |
| F-A4 | Redirect each user to the role home screen after login | Implemented | `/admin`, `/dispatcher`, `/crew`, `/hospital` |

### 1.2 Dispatcher

| ID | Feature | Status | Notes |
|---|---|---|---|
| F-D1 | Register an incident with location, type, severity 1–5 | Implemented | Map click or coordinates; `register_incident` |
| F-D2 | Auto-assign the incident zone; allow override | Implemented | Trigger T8 uses `ST_Covers`; optional `zone_id` parameter |
| F-D3 | Rank nearest available ambulances whose type meets the minimum | Implemented | `find_nearest_ambulances` |
| F-D4 | Dispatch: lock and assign an ambulance and reserve a hospital bed | Implemented | `dispatch_ambulance`, one transaction |
| F-D5 | Ranked hospital recommendation with score breakdown | Implemented | `recommend_hospitals`; 0.7 distance / 0.3 occupancy |
| F-D6 | Mutual aid across neighbouring zones | Implemented | Recursive CTE over `zone_neighbour`, default depth 3 |
| F-D7 | Live map of active incidents, ambulances, hospitals | Implemented | Dispatcher/admin only; polls `/api/map/snapshot` every 5 s |
| F-D8 | List active incidents with current status | Implemented | `GET /api/incidents?status=active` |
| F-D9 | Cancel an incident, release assignment and bed | Implemented | `cancel_incident`; writes audit rows |
| F-D10 | Re-dispatch when an ambulance becomes unavailable | Partially implemented | Cancel the incident, then dispatch again; no dedicated re-dispatch endpoint |

### 1.3 Ambulance crew

| ID | Feature | Status | Notes |
|---|---|---|---|
| F-C1 | View current assignment: incident details and hospital recommendation | Implemented | `GET /api/crew/assignment`; text details, no crew map |
| F-C2 | Update status: On Scene, Transporting, Arrived | Implemented | `update_assignment_status`; server enforces the sequence |
| F-C3 | Stamp the matching timestamp and log the change automatically | Implemented | Trigger T7 stamps `on_scene_at`, `transporting_at`, `arrived_at`; T3 logs |
| F-C4 | Update own ambulance's last known location | Implemented | Manual latitude/longitude input; no GPS |
| F-C5 | Mark ambulance Available again after completion | Implemented | Idle toggle `available ↔ out_of_service`; completion also frees it |
| F-C6 | View history of own past assignments | Implemented | `GET /api/crew/history` |

### 1.4 Hospital staff

| ID | Feature | Status | Notes |
|---|---|---|---|
| F-H1 | View and update department-level bed counts for own hospital | Implemented | `update_bed_counts`; own-hospital check |
| F-H2 | View ambulances en route to own hospital | Implemented | `GET /api/hospital/incoming` |
| F-H3 | Confirm patient arrival | Implemented | `confirm_patient_arrival`; requires assignment `arrived` |
| F-H4 | Atomic bed reservation at dispatch | Implemented | Conditional `UPDATE ... WHERE available_beds > 0` |
| F-H5 | View reservations (active and released) | Implemented | `GET /api/hospital/reservations` |

### 1.5 Admin

| ID | Feature | Status | Notes |
|---|---|---|---|
| F-M1 | Create, edit, deactivate users | Implemented | `POST/PATCH /api/admin/users` |
| F-M2 | Create and edit ambulances | Implemented | Type, registration, home zone, status; optional initial position on create. Crew are linked through `app_user.ambulance_id`, not an ambulance field. |
| F-M3 | Manage hospitals and departments | Implemented | Hospital master data and department assignment |
| F-M4 | Manage zones, parents, neighbours | Implemented | Neighbour add/remove via functions; see UI caveat below |
| F-M5 | Response-time percentiles by zone and hour | Implemented | `v_response_time_percentiles` |
| F-M6 | Hospital load ranking | Implemented | `v_hospital_load` |
| F-M7 | Incident hotspot detection | Implemented | `incident_hotspots` with `ST_ClusterDBSCAN` |
| F-M8 | Audit log viewer with filters | Implemented | `GET /api/admin/audit` |
| F-M9 | Manage incident types | Implemented | Required department and minimum ambulance type |

## 2. Role-access matrix

`C` = create, `R` = read/view, `U` = update, `D` = delete/deactivate, `own` = only records tied to the user, `–` = no access.

| Resource / action | Admin | Dispatcher | Crew | Hospital staff |
|---|---|---|---|---|
| Users | C R U D | – | R own | R own |
| Zones | C R U D | R | R | R |
| Ambulance types | C R U D | R | R | R |
| Ambulances | C R U D | R | R own, U own status/location | R |
| Hospitals | C R U D | R | R | R own, U own |
| Departments and bed counts | C R U D | R | R | R, U own hospital |
| Incident types | C R U D | R | R | R |
| Incidents | R | C R U | R own assignment's incident | R incoming only |
| Dispatch (create assignment) | – | C | – | – |
| Assignments | R | R | R own, U own status | R incoming only |
| Bed reservations | – | – | – | R own hospital, U own hospital |
| Status log (audit) | R | R own incidents (via incident timeline) | – | – |
| Analytics dashboards | R | – | – | – |

The API is the real enforcement point. The frontend hides or redirects routes by role, but a direct API call is still checked.

## 3. Screens by role

| Role | Route | Screen |
|---|---|---|
| Public | `/login` | Login |
| Dispatcher | `/dispatcher` | Live map + active incident list |
| Dispatcher | `/dispatcher/incidents/new` | Register incident with map click or coordinates |
| Dispatcher | `/dispatcher/incidents/[id]` | Incident detail, ranked ambulances, hospital recommendation, dispatch, cancel, timeline |
| Crew | `/crew` | Current assignment, status buttons, manual location update, availability toggle |
| Crew | `/crew/history` | Past assignments |
| Hospital staff | `/hospital` | Department bed counts (editable) |
| Hospital staff | `/hospital/incoming` | Incoming ambulances, confirm arrival |
| Admin | `/admin` | Overview and analytics entry |
| Admin | `/admin/users`, `/admin/ambulances`, `/admin/hospitals`, `/admin/zones`, `/admin/incident-types` | Master data |
| Admin | `/admin/analytics` | Response times, hospital load, hotspots, utilisation |
| Admin | `/admin/audit` | Audit log viewer |

Admin can open the dispatcher map and incident detail read-only; only a dispatcher can dispatch or cancel (API enforced).

## 4. Important implemented behaviour

These details are easy to get wrong when reading the original design documents.

### 4.1 Nearest-ambulance ranking

`find_nearest_ambulances` orders candidates by:

1. **Zone depth first** — home zone (`depth = 0`) before neighbours (`depth = 1`), then their neighbours, up to `max_depth` (default 3).
2. **Straight-line distance second** — `ORDER BY z.depth, a.last_location <-> i.location`.

It filters:

- `ambulance.status = 'available'`;
- `ambulance_type.level >= incident_type.min_ambulance_type_id` level.

It does **not** rank by road travel time, and severity does not affect ambulance selection.

### 4.2 Zone mutual aid

The recursive CTE walks `zone_neighbour` from the incident's zone. Because `zone_neighbour` is kept symmetric by trigger T6, a neighbour relation works in both directions. If no suitable ambulance is found within the depth limit, the dispatcher gets `NO_AMBULANCE_AVAILABLE`.

### 4.3 Hospital selection is independent

Hospital selection does not depend on the ambulance's home zone or a "home hospital". `recommend_hospitals` filters hospitals that:

- are active;
- have the incident type's `required_dept_id`;
- have `available_beds > 0`.

It scores each candidate:

```text
score = 0.7 × (distance_m / max_candidate_distance)
      + 0.3 × (1 − available_beds / total_beds)
```

Lower score is better. The two weights are function parameters (defaults 0.7 / 0.3).

### 4.4 Dispatch is automatic

The dispatcher does not hand-pick the ambulance or hospital in the API call. `dispatch_ambulance` re-runs the ranking, locks the first candidate it can claim, and claims the first hospital bed it can take. The UI shows the ranked lists for transparency, but the stored function makes the final atomic choice.

### 4.5 Returning ambulances

In V1 an ambulance has no "returning" state. When an assignment is completed or cancelled:

- the ambulance becomes `available` if it has no other active assignment;
- its `last_location` stays where it last pinged;
- it does not move to a hospital or back to its home zone.

So a completed ambulance is immediately dispatchable from its last reported position. Position updates are manual/simulated; there is no automatic movement.

### 4.6 Severity

Severity 1–5 is stored and displayed, and it feeds analytics/filtering, but it does **not** change ambulance ranking, hospital ranking, or dispatch priority in V1.

### 4.7 Crew location and availability

- Crew send `lat`/`lon` with `PATCH /api/crew/ambulance/location`.
- The function updates `last_location` and `last_ping_at`.
- A crew user can only update their own ambulance.
- The availability toggle is only `available ↔ out_of_service` and requires no active assignment.
- Becoming `available` requires a non-null `last_location`.

### 4.8 Admin zone-neighbour UI caveat

The API supports adding and removing neighbours, but **no endpoint returns the current neighbour list**. The admin UI keeps a per-browser cache in `localStorage` so an admin can see and remove neighbours added in that browser. Neighbours added from another session are not listed until the API exposes them. This is a V1 frontend limitation, not a database limitation.

### 4.9 Notifications

There are no notifications. The crew page finds its assignment by polling `GET /api/crew/assignment`; the hospital page polls its incoming list. Each role must refresh or poll the screen.

## 5. Feature-to-document map

| Topic | Where documented |
|---|---|
| Feature IDs and access | This document |
| Technical architecture | [03-architecture.md](03-architecture.md) |
| Tables, functions, triggers | [04-database.md](04-database.md) |
| Endpoints and payloads | [05-api.md](05-api.md) |
| Lifecycle and status rules | [06-workflows.md](06-workflows.md) |
| Setup and testing | [07-operations.md](07-operations.md), [08-testing-results.md](08-testing-results.md) |
| V1 boundaries | [09-limitations.md](09-limitations.md) |
