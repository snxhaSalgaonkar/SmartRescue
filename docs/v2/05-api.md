# 05 — API Reference (V2 changes)

> Part of the [Version 2 documentation set](README.md). V2 API contract and implementation status; unlisted endpoints are unchanged from [`docs/v1/05-api.md`](../v1/05-api.md).

All authenticated endpoints keep the V1 contract: same-origin `/api/*`, HttpOnly JWT cookie, `X-CSRF-TOKEN` on every mutation, `{ "data": ... }` / `{ "error": ... }` envelope.

## 1. Endpoint change summary

| Status | Endpoint | Roles |
|---|---|---|
| Changed | `PATCH /crew/ambulance/location` | crew |
| New | `GET /crew/assignment/route` | crew |
| Changed | `GET /incidents/<id>/ambulance-candidates` | dispatcher |
| Changed | `GET /incidents/<id>/hospital-recommendations` | dispatcher |
| Changed | `POST /incidents/<id>/dispatch` | dispatcher |
| New | `GET /incidents/<id>/tracking-link` | dispatcher, admin |
| New | `GET /public/track/<token>` | **public (no auth)** |
| Changed | `GET /hospital/incoming` | hospital_staff |
| New | `POST /hospital/incoming/<assignment_id>/ready` | hospital_staff |
| New | `GET /routing/health` | admin |
| New | `GET /routing/route?from=…&to=…` | dispatcher, crew |

Everything else in V1 is unchanged.

---

## 2. Crew GPS ping (changed)

```http
PATCH /api/crew/ambulance/location
Content-Type: application/json
X-CSRF-TOKEN: {{csrf_token}}

{
  "lon": 77.6245,
  "lat": 12.9352,
  "accuracy_m": 8.5,
  "source": "gps",
  "recorded_at": "2026-12-03T09:14:02Z"
}
```

| Field | Required | Notes |
|---|---|---|
| `lon`, `lat` | yes | Validated ranges |
| `accuracy_m` | no | ≥ 0; shown in dispatcher UI |
| `source` | no | `gps` (default) or `manual` |
| `recorded_at` | no | Client timestamp; server stamps `last_ping_at` |

```json
{
  "data": {
    "ambulance_id": 17,
    "last_ping_at": "2026-12-03T09:14:02.481Z",
    "location_source": "gps",
    "location_accuracy_m": 8.5
  }
}
```

Only the latest position is stored. There is no history endpoint.

---

## 3. Crew route (new)

```http
GET /api/crew/assignment/route
```

Returns the route and ETA for the crew's current leg:

- before `on_scene` → ambulance → incident scene;
- from `transporting` → ambulance → destination hospital;
- `arrived`/`completed`/none → `204`/empty.

```json
{
  "data": {
    "assignment_id": 1187,
    "target": "scene",
    "eta_seconds": 412,
    "road_distance_m": 2840.6,
    "rank_source": "road",
    "route": { "type": "LineString", "coordinates": [[77.62,12.94],[77.63,12.94]] },
    "as_of": "2026-12-03T09:14:05Z"
  }
}
```

`rank_source` is `road` or `fallback`. In fallback mode `route` may be `null` and `eta_seconds` is an estimate from straight-line distance.

---

## 4. Ambulance candidates (changed)

```http
GET /api/incidents/42/ambulance-candidates
```

```json
{
  "data": {
    "rank_source": "road",
    "candidates": [
      {
        "ambulance_id": 17,
        "reg_no": "KA-01-AB-0017",
        "type_name": "ALS",
        "home_zone_id": 5,
        "distance_m": 1840.5,
        "travel_time_s": 356.2,
        "road_distance_m": 2470.8,
        "last_ping_at": "2026-12-03T09:13:58Z",
        "accuracy_m": 8.5,
        "zone_depth": 1
      }
    ]
  }
}
```

- Ordered by `travel_time_s` (road) or V1 order when `rank_source = "fallback"`.
- Includes only ambulances fresh within 60 s and type-suitable.
- `zone_depth` is retained for transparency, not ranking.

---

## 5. Hospital recommendations (changed)

```http
GET /api/incidents/42/hospital-recommendations
```

```json
{
  "data": {
    "rank_source": "road",
    "recommendations": [
      {
        "hospital_id": 6,
        "name": "City General",
        "dept_id": 2,
        "available_beds": 3,
        "total_beds": 20,
        "distance_m": 3120.2,
        "travel_time_s": 540.0,
        "road_distance_m": 4010.5,
        "score": 0.4125
      }
    ]
  }
}
```

- Shortlist is the 5 nearest by straight-line distance.
- Final order is road time (tie-break occupancy).
- `score` is retained for fallback comparison only.

---

## 6. Dispatch (changed)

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
    "travel_time_s": 356.2,
    "road_distance_m": 2470.8,
    "rank_source": "road",
    "hospital_id": 6,
    "hospital_name": "City General",
    "dept_id": 2,
    "available_beds": 3,
    "hospital_distance_m": 3120.2,
    "hospital_travel_time_s": 540.0,
    "hospital_road_distance_m": 4010.5,
    "status": "dispatched"
  }
}
```

Dispatch still re-ranks and claims atomically. `rank_source` tells the client whether road ranking or fallback was used. Failure conditions are unchanged: `SR001` no ambulance, `SR002` no bed.

---

## 7. Tracking link (new, dispatcher/admin)

```http
GET /api/incidents/42/tracking-link
```

```json
{
  "data": {
    "incident_id": 42,
    "url": "https://smartrescue.example/track/9f2c…",
    "token": "9f2c…",
    "expires_at": "2026-12-04T09:14:00Z"
  }
}
```

The dispatcher shares this link with the reporter. The token is per incident and read-only. It is an unguessable secret; treat the URL as sensitive.

---

## 8. Public tracking (new, no auth)

```http
GET /api/public/track/<token>
```

No cookie, no CSRF. Rate-limited. Returns a minimal projection only.

```json
{
  "data": {
    "incident_status": "dispatched",
    "ambulance_status": "transporting",
    "target": "scene",
    "eta_seconds": 356,
    "eta_text": "about 6 minutes",
    "last_update": "2026-12-03T09:14:05Z",
    "degraded": false
  }
}
```

| Rule | Behaviour |
|---|---|
| Valid, unexpired token | `200` with the projection above |
| Unknown/expired token | `404 NOT_FOUND` (uniform, no enumeration) |
| Rate limit exceeded | `429 RATE_LIMITED` |
| PII | Never returned (no names, phones, coordinates, crew ids) |
| After closure | Remains readable until `tracking_expires_at`, then `404` |

The page polls this endpoint; there is no push.

---

## 9. Hospital incoming + readiness (changed/new)

```http
GET /api/hospital/incoming
```

```json
{
  "data": [
    {
      "assignment_id": 1187,
      "incident_id": 42,
      "ambulance_reg": "KA-01-AB-0017",
      "status": "transporting",
      "eta_seconds": 540,
      "road_distance_m": 4010.5,
      "hospital_prepared_at": null,
      "degraded": false
    }
  ]
}
```

```http
POST /api/hospital/incoming/1187/ready
X-CSRF-TOKEN: {{csrf_token}}
```

```json
{
  "data": {
    "assignment_id": 1187,
    "status": "transporting",
    "hospital_prepared_at": "2026-12-03T09:20:11Z"
  }
}
```

Readiness is idempotent and hospital-scoped. Crew and dispatcher see `hospital_prepared_at` in their assignment views.

---

## 10. Routing health and ad-hoc route (new)

```http
GET /api/routing/health        # admin
```

```json
{
  "data": {
    "routing_enabled": true,
    "graph_loaded": true,
    "edge_count": 48213,
    "vertex_count": 39110,
    "imported_at": "2026-12-01T18:00:00Z",
    "degraded": false
  }
}
```

```http
GET /api/routing/route?from_lon=77.62&from_lat=12.94&to_lon=77.60&to_lat=12.92
```

Returns `eta_seconds`, `road_distance_m`, `route` (GeoJSON) or `rank_source: "fallback"`. Used by the crew map; not a public endpoint.

---

## 11. Error codes

V1 codes and `SR001`–`SR007` are unchanged. Additions:

| `error.code` | HTTP | Meaning |
|---|---|---|
| `RATE_LIMITED` | 429 | Public tracking rate limit exceeded |
| `TOKEN_INVALID` | 404 | Unknown/expired tracking token (uniform) |
| `ROUTING_DISABLED` | 409 | Routing requested but disabled and fallback not allowed |
| `NO_ROUTE` | 409 | No road path between points; caller may retry in fallback |

Degraded routing is **not** an error: successful responses carry `rank_source: "fallback"` and `degraded: true`.

## 12. Compatibility notes

- Unchanged V1 endpoints keep their exact request/response shapes.
- Changed list endpoints now return an object with `rank_source` + a named array instead of a bare array; clients must be updated together with the backend.
- The public endpoint is the only unauthenticated data route; keep it isolated in its own blueprint and apply rate limiting there.
- CSRF is not required for `GET /api/public/*`; no cookie is read.
