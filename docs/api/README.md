# SmartRescue API reference

Concise reference generated from `documents/Architecture.md` §8 (especially §8.5). The architecture document remains the historical design contract; the corrected implemented record is [`docs/v1/05-api.md`](../v1/05-api.md). All paths below are relative to the `/api` prefix, for example `POST /api/auth/login`.

## Response envelope

| Result | Shape |
|---|---|
| Success | `{ "data": { ... } }` (or `{ "data": [ ... ] }` for lists) |
| Error | `{ "error": { "code": "CODE", "message": "Human-readable text", "details": {} } }` |

## Auth and CSRF flow

1. `POST /api/auth/login` with `{"email", "password"}`. On success Flask sets an **HttpOnly, SameSite=Lax JWT cookie** (Secure in production) and returns the profile plus a **`csrf_token`** in the JSON body.
2. The frontend stores the non-secret `csrf_token` in `localStorage` (`src/lib/api.ts`) and sends it on **every mutating request** as header `X-CSRF-TOKEN: <csrf_token>`, together with the cookie (`credentials: "include"` in the browser). If storage is empty, it falls back to the readable `csrf_access_token` cookie. The JWT itself stays HttpOnly.
3. Claims in the JWT: `sub` (user id), `role`, `hospital_id`, `ambulance_id`; lifetime `JWT_ACCESS_TOKEN_HOURS` (default 8 hours).
4. `GET /api/auth/me` returns the current profile/role. `POST /api/auth/logout` clears the cookie. The frontend proxies `/api/*` to Flask, so everything is same-origin and no CORS configuration is required.
5. The Flask role decorator returns `401` (no/expired session) or `403` (wrong role); stored functions re-check role and record ownership from the acting user id.

> Postman/browser manual testing: capture the `csrf_token` from the login response and the cookie jar automatically (see `../postman/README.md`).

## Endpoints by role

### Auth and reference (any role unless noted)

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login` | public; sets cookie, returns `csrf_token` |
| POST | `/auth/logout` | any authenticated user |
| GET | `/auth/me` | any authenticated user |
| GET | `/reference/incident-types` | any |
| GET | `/reference/zones` | any |
| GET | `/reference/ambulance-types` | any |
| GET | `/reference/departments` | any |

### Dispatcher

| Method | Path | Stored function / notes |
|---|---|---|
| POST | `/incidents` | `register_incident` |
| GET | `/incidents?status=active` | active incident list (also admin) |
| GET | `/incidents/<id>` | detail (also admin) |
| GET | `/incidents/<id>/ambulance-candidates` | `find_nearest_ambulances` |
| GET | `/incidents/<id>/hospital-recommendations` | `recommend_hospitals` |
| POST | `/incidents/<id>/dispatch` | `dispatch_ambulance` |
| POST | `/incidents/<id>/cancel` | `cancel_incident` |
| GET | `/incidents/<id>/timeline` | status-log timeline (also admin) |
| GET | `/map/snapshot` | ambulances, hospitals, active incidents (also admin) |

### Crew

| Method | Path | Stored function / notes |
|---|---|---|
| GET | `/crew/assignment` | own ambulance's active assignment |
| POST | `/assignments/<id>/status` | `update_assignment_status` |
| PATCH | `/crew/ambulance/location` | `update_ambulance_location` |
| PUT | `/crew/ambulance/availability` | `set_ambulance_availability` |
| GET | `/crew/history` | past assignments |

### Hospital staff

| Method | Path | Stored function / notes |
|---|---|---|
| GET | `/hospital/departments` | own hospital |
| PUT | `/hospital/departments/<dept_id>/beds` | `update_bed_counts` |
| GET | `/hospital/incoming` | open assignments to own hospital |
| POST | `/assignments/<id>/confirm-arrival` | `confirm_patient_arrival` |
| GET | `/hospital/reservations` | own hospital |

### Admin

| Method | Path | Notes |
|---|---|---|
| GET, POST | `/admin/users` | user management |
| PATCH | `/admin/users/<id>` | including deactivate |
| GET, POST, PATCH | `/admin/ambulances` | master data |
| GET, POST, PATCH | `/admin/hospitals` | master data |
| GET, POST, PUT | `/admin/departments`, `/admin/hospitals/<id>/departments` | departments |
| GET, POST, PATCH | `/admin/zones` | zones |
| POST | `/admin/zones/<id>/neighbours` | `add_zone_neighbour` (body: `zone_id`, `neighbour_id`) |
| DELETE | `/admin/zones/<id>/neighbours/<neighbour_id>` | `remove_zone_neighbour` |
| GET, POST, PATCH | `/admin/incident-types` | master data |
| GET | `/admin/analytics/response-times` | `v_response_time_percentiles` |
| GET | `/admin/analytics/hospital-load` | `v_hospital_load` |
| GET | `/admin/analytics/hotspots` | `incident_hotspots` |
| GET | `/admin/analytics/utilisation` | `v_ambulance_utilisation` |
| GET | `/admin/audit` | filtered `status_log` |

## Request / response examples

Values below are representative of the seeded dataset; ids and numbers vary.

### Login

```http
POST /api/auth/login
Content-Type: application/json

{ "email": "dispatcher1@smartrescue.local", "password": "SmartRescue@123" }
```

```http
200 OK
Set-Cookie: access_token_cookie=<jwt>; HttpOnly; SameSite=Lax; Path=/
Set-Cookie: csrf_access_token=<csrf>; SameSite=Lax; Path=/

{
  "data": {
    "user_id": 2,
    "name": "Demo Dispatcher",
    "email": "dispatcher1@smartrescue.local",
    "role": "dispatcher",
    "hospital_id": null,
    "ambulance_id": null,
    "csrf_token": "6c184772-6c17-44ff-9269-d12867a9c94c"
  }
}
```

For subsequent mutations send `X-CSRF-TOKEN: <the csrf_token value above>`.

### Register an incident (dispatcher)

```http
POST /api/incidents
Content-Type: application/json
X-CSRF-TOKEN: {{csrf_token}}

{
  "lon": 77.6120,
  "lat": 12.9400,
  "incident_type_id": 1,
  "severity": 4
}
```

```json
{
  "data": {
    "incident_id": 42
  }
}
```

`zone_id` is optional; trigger T8 derives it from the location when omitted. Severity is an integer 1–5.

### Dispatch (dispatcher)

```http
POST /api/incidents/42/dispatch
X-CSRF-TOKEN: {{csrf_token}}
```

```json
{
  "data": {
    "assignment_id": 1187,
    "incident_id": 42,
    "ambulance_id": 17,
    "reg_no": "KA-01-AB-0017",
    "ambulance_type": "ALS",
    "distance_m": 1840.5,
    "hospital_id": 6,
    "hospital_name": "City General",
    "dept_id": 2,
    "available_beds": 3,
    "hospital_distance_m": 3120.2,
    "status": "dispatched"
  }
}
```

Dispatch locks the incident and ambulance (`FOR UPDATE SKIP LOCKED`), atomically claims a bed, inserts the assignment and bed reservation, updates statuses, and lets triggers write the audit rows — all in one transaction.

### Crew status update

```http
POST /api/assignments/1187/status
Content-Type: application/json
X-CSRF-TOKEN: {{csrf_token}}

{ "status": "on_scene" }
```

```json
{
  "data": {
    "assignment_id": 1187,
    "status": "on_scene",
    "on_scene_at": "2026-11-17T08:19:02Z",
    "transporting_at": null,
    "arrived_at": null
  }
}
```

Allowed transitions: `dispatched → on_scene → transporting → arrived`. The crew member must belong to the assigned ambulance, otherwise `403 FORBIDDEN`.

### Hospital confirms arrival

```http
POST /api/assignments/1187/confirm-arrival
X-CSRF-TOKEN: {{csrf_token}}
```

```json
{
  "data": {
    "assignment_id": 1187,
    "status": "completed",
    "released_at": "2026-11-17T08:34:10Z",
    "incident_id": 42,
    "ambulance_id": 17
  }
}
```

Requires assignment status `arrived` and a staff user of the destination hospital. The bed stays consumed (the patient occupies it); staff raise `available_beds` on discharge.

### Analytics (admin)

```http
GET /api/admin/analytics/response-times?zone_id=5
GET /api/admin/analytics/hospital-load
GET /api/admin/analytics/hotspots?days=30&eps_m=1000&min_points=3&utm_srid=32643
GET /api/admin/analytics/utilisation
```

```json
{
  "data": [
    { "zone": "Zone-1-2", "hour_of_day": 8, "incidents": 412,
      "p50_s": "468.2", "p90_s": "1093.7", "p95_s": "1340.1" }
  ]
}
```

Response time is `assignment.on_scene_at − incident.reported_at`. Hotspot distances use `UTM_SRID` so `eps_m` is in metres.

## Error codes

From Architecture §5.1 (SQLSTATE `SRxxx` raised in stored functions) and §8.2 (SQL/driver errors mapped by Flask).

| `error.code` | HTTP | Meaning |
|---|---|---|
| `NO_AMBULANCE_AVAILABLE` | 409 | No suitable ambulance (SQLSTATE `SR001`) |
| `NO_SUITABLE_HOSPITAL` | 409 | No hospital with the required department and a free bed (`SR002`) |
| `INVALID_STATE_TRANSITION` | 409 | Illegal status change (`SR003`) |
| `INCIDENT_NOT_DISPATCHABLE` | 409 | Incident has an active assignment or is not `reported` (`SR004`) |
| `FORBIDDEN` | 403 | Wrong role/ambulance/hospital (`SR005`) |
| `NOT_FOUND` | 404 | Record not found (`SR006`) |
| `VALIDATION_ERROR` | 422 | Invalid input or check violation (`SR007`, `23514`) |
| `DUPLICATE` | 409 | Unique violation (`23505`) |
| `INVALID_REFERENCE` | 422 | Foreign key violation (`23503`) |
| `RESOURCE_BUSY` | 409 | Lock not available (`55P03`) |
| `TRY_AGAIN` | 503 | Serialization failure/deadlock after one retry (`40001`, `40P01`) |
| `INTERNAL_ERROR` | 500 | Unexpected error (real details logged server-side only) |
| — | 400 | Malformed request body |
| — | 401 | Not logged in / expired session |
| — | 403 | Role not allowed (also from the API decorator) |
