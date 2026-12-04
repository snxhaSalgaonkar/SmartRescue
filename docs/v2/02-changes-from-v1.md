# 02 — Changes from Version 1

> Part of the [Version 2 documentation set](README.md). This is the definitive V1 → V2 change list. If a behaviour is not listed here, V1 behaviour is retained.

Status: **V2 implementation in progress**. IDs are stable for review and traceability; this table defines intended behaviour, not a claim that every item is complete.

---

## 1. Summary of the change themes

| Theme | Change |
|---|---|
| **Location** | Manual/simulated position → live browser GPS, 60 s freshness, latest only |
| **Ranking** | Straight-line + zone first → GiST shortlist → pgRouting road time |
| **Zones** | Primary sort key → policy/fallback + mutual-aid boundary |
| **Returning vehicles** | Position stays wherever last pinged → stay `available`, dispatchable from live position |
| **Crew** | Text page with manual lat/lon → mobile-first browser app with map/route/ETA |
| **Reporter** | Does not exist → tokenized public status + approximate ETA |
| **Hospital** | Incoming list → live ETA + prepare-to-receive readiness |
| **Routing resilience** | N/A → degraded fallback to V1 ordering |
| **Security** | HTTP allowed → HTTPS required for geolocation |

---

## 2. Ambulance selection

| ID | Change | V1 | V2 |
|---|---|---|---|
| V2-01 | Position source | Crew types lat/lon; seed picks a point | Browser Geolocation API `watchPosition`; manual fallback |
| V2-02 | Freshness | Any `last_location` usable | Fresh GPS is preferred; stale or missing GPS falls back to the ambulance's home-zone centre, labelled approximate |
| V2-03 | Pre-filter | Zone-depth CTE + distance | PostGIS GiST KNN straight-line → **top 10** |
| V2-04 | Final ranking | `ORDER BY zone_depth, straight-line distance` | pgRouting **road travel time** over the shortlist |
| V2-05 | Zone role | Primary sort key | Policy/fallback and mutual-aid boundary only |
| V2-06 | Returning ambulances | `available` at last ping; dispatchable | `available` and dispatchable from **live GPS position** |
| V2-07 | Dispatch output | `distance_m` | Adds **road distance, ETA, route summary** |
| V2-08 | Routing fallback | N/A | Straight-line/zone ordering, flagged **degraded** |

**Pipeline (authoritative):**

```text
filter: status='available' AND type level >= minimum; use last_location only for a fresh ping, otherwise use ST_PointOnSurface(home_zone.boundary)
  → GiST KNN `last_location <-> incident.location` LIMIT 10
  → pgRouting travel time for each of the 10
  → ORDER BY travel_time_s
  → lock first claimable (FOR UPDATE SKIP LOCKED), assign
  → if routing fails: ORDER BY zone depth, straight-line; mark degraded
```

---

## 3. Hospital selection

| ID | Change | V1 | V2 |
|---|---|---|---|
| V2-18 | Ranking | Score `0.7 distance + 0.3 occupancy` over all hospitals | Straight-line distance → **top 5** → pgRouting road time (from incident) → optimal |
| V2-18a | Road-time origin | N/A | **Incident scene → hospital** (decided) |
| V2-18b | Tie-break | Lower score | Lower road time, then occupancy (assumed) |
| V2-18c | Fallback | N/A | Routing unavailable → V1 score, flagged degraded |
| V2-18d | Output | Straight-line `distance_m`, `score` | Adds **road distance + ETA** |

---

## 4. Crew interface and GPS

| ID | Change | V1 | V2 |
|---|---|---|---|
| V2-25 | Crew client | Desktop-style page, text only | **Mobile-first browser app** on the phone |
| V2-26 | GPS capture | Manual lat/lon | One-tap enable, `watchPosition`, active indicator, 60 s freshness |
| V2-27 | GPS fallback | Manual only | Manual entry retained if permission denied/unavailable |
| V2-28 | Crew map | None | Live position, route to scene, then route to hospital, ETA |
| V2-29 | Controls | Buttons | Large touch targets for On Scene / Transporting / Arrived |
| V2-30 | Broadcast lifecycle | Manual | Stops on out-of-service/logout; resumes on duty |
| V2-31 | Accuracy | Not stored | Accuracy stored and shown; poor fixes are visible |

---

## 5. Reporter tracking (new)

| ID | Change |
|---|---|
| V2-32 | **Tokenized public link** per incident; unguessable token, no login, no new account |
| V2-33 | Shows incident status, assigned ambulance status, **approximate ETA** |
| V2-34 | No crew PII; no precise live pin (status + ETA only) |
| V2-35 | Auto-refresh by polling; read-only |
| V2-36 | Token expiry after closure + retention window |
| V2-37 | Public endpoint requires rate limiting and strict field projection |

> The reporter is **not** a database role. Access is scoped by the token.

---

## 6. Hospital readiness

| ID | Change |
|---|---|
| V2-38 | Incoming list shows live ambulance ETA/countdown |
| V2-39 | “Prepare to receive” acknowledgment |
| V2-40 | Readiness is visible to crew and dispatcher |
| V2-41 | Assignment stores readiness timestamp/actor (assumed new columns) |
| V2-42 | Arrival confirmation and bed lifecycle unchanged from V1 |

---

## 7. Database changes

| ID | Change |
|---|---|
| V2-43 | Enable `pgrouting` extension |
| V2-44 | Import OSM road graph (`ways`, `ways_vertices_pgr` or equivalent) |
| V2-45 | `ambulance`: add accuracy, source (`gps`/`manual`), optional heading/speed; latest only |
| V2-46 | New shortlist function (GiST + filters + `LIMIT 10`) |
| V2-47 | New road-time ranking helpers (`fn_road_time`, ranked ambulance/hospital functions) |
| V2-48 | Rewrite `dispatch_ambulance` for two-stage selection; preserve locks/indexes |
| V2-49 | `assignment`: add road distance, ETA, route summary, readiness |
| V2-50 | Rewrite `recommend_hospitals` for top-5 + road time |
| V2-51 | `incident`: add `tracking_token`, `tracking_expires_at` |
| V2-52 | New indexes: tracking token unique, freshness filter support, graph indexes |
| V2-53 | No GPS history table — latest position only |
| V2-54 | Unchanged: bed lifecycle, T1–T9, append-only `status_log`, concurrency guarantees |

---

## 8. API changes

| ID | Change |
|---|---|
| V2-55 | GPS ping endpoint (lat, lon, accuracy, source, timestamp) |
| V2-56 | Candidate response adds `travel_time_s`, `road_distance_m`, `rank_source` |
| V2-57 | Dispatch response adds ETA, road distance, route summary |
| V2-58 | Routing health/status endpoint |
| V2-59 | Public `GET /api/public/track/<token>` (no auth, rate-limited) |
| V2-60 | Crew route endpoint (route to scene/hospital) |
| V2-61 | Hospital readiness endpoint |
| V2-62 | New degraded-routing error/signal; `SR001`–`SR007` retained |

---

## 9. Frontend / interface changes

| ID | Change |
|---|---|
| V2-63 | Dispatcher: ETA/road distance, freshness/accuracy, degraded badge, route on map |
| V2-64 | Crew: mobile-first app (GPS, map, route, ETA, large controls) |
| V2-65 | Hospital: incoming ETA + prepare-to-receive |
| V2-66 | Admin: routing/graph health panel |
| V2-67 | Reporter: public tokenized page (status + ETA) |
| V2-68 | Distinct interfaces per role retained and extended |

---

## 10. Operations and security changes

| ID | Change |
|---|---|
| V2-69 | DB image with pgRouting; new migration |
| V2-70 | OSM import + documented refresh procedure |
| V2-71 | New env vars (shortlist, freshness, hospital top-N, routing profile, OSM path, fallback toggle) |
| V2-72 | **HTTPS required**; `COOKIE_SECURE=true` |
| V2-73 | Privacy/consent note for live crew tracking |
| V2-74 | Public endpoint hardening (token secrecy, rate limits, no PII) |
| V2-75 | New benchmarks: routing latency, shortlist trade-off, dispatch p95 |
| V2-76 | Graph refresh procedure |

---

## 11. Explicitly unchanged from V1

These stay exactly as V1 unless separately re-scoped:

- Bed lifecycle: dispatch −1; arrival confirmation releases the reservation but **keeps the bed consumed**; only cancellation returns the bed.
- One active assignment per ambulance and per incident.
- Trigger-written, append-only `status_log`; T1–T9.
- JWT in HttpOnly cookie + CSRF double-submit.
- Four database roles; the dispatcher remains the person who registers an incident.
- Polling for live views (no push).
- No patient records, billing, or multi-tenancy.
- The map library (Leaflet + react-leaflet) and the own `/api/map/snapshot` operational data source.

---

## 12. Traceability to design documents

| Change IDs | Detailed in |
|---|---|
| V2-01…V2-08, V2-18 | [03-architecture.md](03-architecture.md), [06-workflows.md](06-workflows.md) |
| V2-43…V2-54 | [04-database.md](04-database.md) |
| V2-55…V2-62 | [05-api.md](05-api.md) |
| V2-25…V2-42, V2-63…V2-68 | [07-interfaces-by-role.md](07-interfaces-by-role.md) |
| V2-69…V2-76 | [08-operations.md](08-operations.md) |
| Delivery/acceptance | [09-migration-plan.md](09-migration-plan.md) |
| Boundaries/assumptions | [10-limitations-and-decisions.md](10-limitations-and-decisions.md) |
