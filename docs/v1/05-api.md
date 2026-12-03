# 05 — API Reference

> Part of the [Version 1 documentation set](README.md). Describes the implemented V1 HTTP API.

All endpoints are prefixed `/api`. In local development the browser calls the Next.js origin (`http://localhost:3000/api/...`), and Next.js rewrites `/api/*` to `BACKEND_URL` (`http://localhost:5000`). There is no CORS configuration because everything is same-origin from the browser's point of view.

## 1. Response envelope

| Result | Shape |
|---|---|
| Success | `{ "data": { ... } }` or `{ "data": [ ... ] }` |
| Error | `{ "error": { "code": "CODE", "message": "Human-readable text", "details": {} } }` |

## 2. Authentication and CSRF

1. `POST /api/auth/login` with `{ "email", "password" }`.
2. Flask sets an **HttpOnly, SameSite=Lax JWT cookie** (Secure when `COOKIE_SECURE=true`) and a readable CSRF cookie.
3. The response body includes the profile and a `csrf_token`.
4. The frontend stores that non-secret token in `localStorage` (`smartrescue.csrf_token`) and falls back to the readable `csrf_access_token` cookie.
5. Every mutating request (`POST`, `PUT`, `PATCH`, `DELETE`) must send `X-CSRF-TOKEN: <csrf_token>` and include cookies.
6. `GET /api/auth/me` returns the current profile/role.
7. `POST /api/auth/logout` clears the access cookie.

JWT claims: `sub` (user id), `role`, `hospital_id`, `ambulance_id`. Lifetime: `JWT_ACCESS_TOKEN_HOURS`, default 8 hours.

A missing or expired session returns `401`. A wrong role returns `403`. Stored functions also re-check role and ownership.

## 3. Endpoints

### 3.1 Auth and reference

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/auth/login` | public | Sets cookie; returns profile + `csrf_token` |
| POST | `/auth/logout` | any authenticated | Clears cookie |
| GET | `/auth/me` | any authenticated | Profile/role |
| GET | `/reference/incident-types` | any authenticated | Incident types |
| GET | `/reference/zones` | any authenticated | Zones |
| GET | `/reference/ambulance-types` | any authenticated | Ambulance types |
| GET | `/reference/departments` | any authenticated | Departments |

### 3.2 Dispatcher

| Method | Path | Roles | Stored function / notes |
|---|---|---|---|
| POST | `/incidents` | dispatcher | `register_incident` |
| GET | `/incidents?status=active` | dispatcher, admin | Active incident list |
| GET | `/incidents/<id>` | dispatcher, admin | Incident detail |
| GET | `/incidents/<id>/ambulance-candidates` | dispatcher | `find_nearest_ambulances` |
| GET | `/incidents/<id>/hospital-recommendations` | dispatcher | `recommend_hospitals` |
| POST | `/incidents/<id>/dispatch` | dispatcher | `dispatch_ambulance` |
| POST | `/incidents/<id>/cancel` | dispatcher | `cancel_incident` |
| GET | `/incidents/<id>/timeline` | dispatcher, admin | `incident_timeline` / status log |
| GET | `/map/snapshot` | dispatcher, admin | Ambulances, hospitals, active incidents, server time |

### 3.3 Crew

| Method | Path | Roles | Stored function / notes |
|---|---|---|---|
| GET | `/crew/assignment` | crew | Own ambulance's active assignment |
| POST | `/assignments/<id>/status` | crew | `update_assignment_status` |
| PATCH | `/crew/ambulance/location` | crew | `update_ambulance_location` |
| PUT | `/crew/ambulance/availability` | crew | `set_ambulance_availability` |
| GET | `/crew/history` | crew | Past assignments |

### 3.4 Hospital staff

| Method | Path | Roles | Stored function / notes |
|---|---|---|---|
| GET | `/hospital/departments` | hospital_staff | Own hospital |
| PUT | `/hospital/departments/<dept_id>/beds` | hospital_staff | `update_bed_counts` |
| GET | `/hospital/incoming` | hospital_staff | Open assignments to own hospital |
| POST | `/assignments/<id>/confirm-arrival` | hospital_staff | `confirm_patient_arrival` |
| GET | `/hospital/reservations` | hospital_staff | Own hospital reservations |

### 3.5 Admin

| Method | Path | Notes |
|---|---|---|
| GET, POST | `/admin/users` | List / create users |
| PATCH | `/admin/users/<id>` | Update, including deactivate and password reset |
| GET, POST | `/admin/ambulances` | List / create ambulances |
| PATCH | `/admin/ambulances/<id>` | Update ambulance |
| GET, POST | `/admin/hospitals` | List / create hospitals |
| PATCH | `/admin/hospitals/<id>` | Update hospital |
| GET, POST | `/admin/departments` | List / create departments |
| GET, PUT | `/admin/hospitals/<id>/departments` | List / set a hospital department (bed counts) |
| GET, POST | `/admin/zones` | List / create zones |
| PATCH | `/admin/zones/<id>` | Update zone |
| POST | `/admin/zones/<id>/neighbours` | `add_zone_neighbour`; body must include matching `zone_id` and `neighbour_id` |
| DELETE | `/admin/zones/<id>/neighbours/<neighbour_id>` | `remove_zone_neighbour` |
| GET, POST | `/admin/incident-types` | List / create incident types |
| PATCH | `/admin/incident-types/<id>` | Update incident type |
| GET | `/admin/analytics/response-times` | `v_response_time_percentiles` |
| GET | `/admin/analytics/hospital-load` | `v_hospital_load` |
| GET | `/admin/analytics/hotspots` | `incident_hotspots` (`days`, `eps_m`, `min_points`, `utm_srid`) |
| GET | `/admin/analytics/utilisation` | `v_ambulance_utilisation` |
| GET | `/admin/audit` | Filtered `status_log` (`incident_id`, `ambulance_id`, `assignment_id`, `user_id`, `from`, `to`) |

## 4. Request and response examples

Values are representative of the seeded data; ids and numbers vary.

### 4.1 Login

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

Send `X-CSRF-TOKEN: <csrf_token>` on every mutation.

### 4.2 Register an incident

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
{ "data": { "incident_id": 42 } }
```

`zone_id` is optional; trigger T8 derives it from the point when omitted. Severity must be an integer 1–5.

### 4.3 Ambulance candidates

```http
GET /api/incidents/42/ambulance-candidates
```

```json
{
  "data": [
    {
      "ambulance_id": 17,
      "reg_no": "KA-01-AB-0017",
      "type_name": "ALS",
      "home_zone_id": 5,
      "zone_depth": 0,
      "distance_m": 1840.5
    }
  ]
}
```

Ordering is zone depth first, then straight-line distance.

### 4.4 Hospital recommendations

```http
GET /api/incidents/42/hospital-recommendations
```

```json
{
  "data": [
    {
      "hospital_id": 6,
      "name": "City General",
      "dept_id": 2,
      "available_beds": 3,
      "total_beds": 20,
      "distance_m": 3120.2,
      "score": 0.4125
    }
  ]
}
```

Lower `score` is better. Default weights are 0.7 distance and 0.3 occupancy.

### 4.5 Dispatch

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

Dispatch is automatic. The stored function re-ranks, locks the first claimable ambulance, claims the first available bed, inserts the assignment and reservation, and updates statuses in one transaction.

```json
409 Conflict
{ "error": { "code": "NO_AMBULANCE_AVAILABLE", "message": "No suitable ambulance available", "details": {} } }
```

### 4.6 Crew status update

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

Allowed transitions: `dispatched → on_scene → transporting → arrived`. The crew user must belong to the assigned ambulance.

### 4.7 Crew location and availability

```http
PATCH /api/crew/ambulance/location
Content-Type: application/json
X-CSRF-TOKEN: {{csrf_token}}

{ "lat": 12.9352, "lon": 77.6245 }
```

```json
{ "data": { "ambulance_id": 17, "last_ping_at": "2026-11-17T08:20:11Z" } }
```

```http
PUT /api/crew/ambulance/availability
Content-Type: application/json
X-CSRF-TOKEN: {{csrf_token}}

{ "status": "out_of_service" }
```

Only `available` and `out_of_service` are accepted. Becoming available requires a non-null `last_location` and no active assignment.

### 4.8 Hospital confirms arrival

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

Requires assignment status `arrived` and a staff user of the destination hospital. The bed stays consumed; staff raise `available_beds` on discharge.

### 4.9 Analytics

```http
GET /api/admin/analytics/response-times
GET /api/admin/analytics/hospital-load
GET /api/admin/analytics/hotspots?days=30&eps_m=1000&min_points=3&utm_srid=32643
GET /api/admin/analytics/utilisation
```

```json
{
  "data": [
    {
      "zone": "Zone-1-2",
      "hour_of_day": 8,
      "incidents": 412,
      "p50_s": "468.2",
      "p90_s": "1093.7",
      "p95_s": "1340.1"
    }
  ]
}
```

Response time is `assignment.on_scene_at − incident.reported_at`. Hotspot `eps_m` is in metres because points are projected to `UTM_SRID`.

## 5. Error codes

| `error.code` | HTTP | Meaning |
|---|---|---|
| `NO_AMBULANCE_AVAILABLE` | 409 | No suitable ambulance (`SR001`) |
| `NO_SUITABLE_HOSPITAL` | 409 | No hospital with required department and free bed (`SR002`) |
| `INVALID_STATE_TRANSITION` | 409 | Illegal status change (`SR003`) |
| `INCIDENT_NOT_DISPATCHABLE` | 409 | Incident has an active assignment or is not `reported` (`SR004`) |
| `FORBIDDEN` | 403 | Wrong role, ambulance, or hospital (`SR005`) |
| `NOT_FOUND` | 404 | Record not found (`SR006`) |
| `VALIDATION_ERROR` | 422 | Invalid input or check violation (`SR007`, `23514`) |
| `DUPLICATE` | 409 | Unique violation (`23505`) |
| `INVALID_REFERENCE` | 422 | Foreign key violation (`23503`) |
| `RESOURCE_BUSY` | 409 | Lock not available (`55P03`) |
| `TRY_AGAIN` | 503 | Serialization failure/deadlock after one retry (`40001`, `40P01`) |
| `INTERNAL_ERROR` | 500 | Unexpected error; details logged server-side only |
| — | 400 | Malformed request body |
| — | 401 | Not logged in / expired session |
| — | 403 | Role not allowed by the API decorator |

Custom SQLSTATE codes raised by functions:

| SQLSTATE | Meaning |
|---|---|
| `SR001` | No suitable ambulance |
| `SR002` | No suitable hospital |
| `SR003` | Invalid state transition |
| `SR004` | Not dispatchable / invalid state |
| `SR005` | Forbidden |
| `SR006` | Not found |
| `SR007` | Validation error |

## 6. API quirks and notes

- **CSRF storage:** the frontend uses `localStorage` for the non-secret CSRF token, despite an older note saying "in memory". The JWT is never exposed to JavaScript.
- **Automatic dispatch:** there is no endpoint to dispatch a specific ambulance or hospital. The stored function chooses.
- **No neighbour list endpoint:** `POST`/`DELETE` for neighbours exist, but no `GET` returns them. The admin UI caches locally.
- **No public endpoints:** every data endpoint except login requires authentication.
- **No pagination:** list endpoints return the full result set. This is acceptable for the seeded scale and is listed as a V1 limitation.
- **Admin dispatch rights:** admin can read incidents and the map but cannot dispatch or cancel; those routes are dispatcher-only.
- **Map snapshot** returns rows ready for the frontend; it is not a full GeoJSON FeatureCollection.
