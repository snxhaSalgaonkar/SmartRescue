# 09 — Version 1 Limitations and Boundaries

> Part of the [Version 1 documentation set](README.md). This document exists so V1 boundaries are not mistaken for bugs, and so future work can be planned against a clean baseline.

## 1. Functional limits

| Area | V1 limitation |
|---|---|
| Nearest ambulance | Ranks by **zone depth first, then straight-line geodesic distance**. No road network, no travel time, no live traffic. |
| Ambulance position | Manual latitude/longitude entry or simulated/seeded positions. No GPS, no browser geolocation, no automatic updates. |
| Ambulance identity | An ambulance has a `home_zone_id` only. It has no home hospital and no current-zone field. |
| Returning vehicles | No "returning" status. After completion/cancellation the ambulance becomes `available` at its last reported position; it does not move to a hospital or home. |
| Severity | Stored and displayed; does not prioritise dispatch or change ranking. |
| Reporter | The dispatcher is the reporter. There is no public reporter account or tracking page. |
| Notifications | None. Crew and hospital screens poll their APIs. No SMS, email, push, or telephony. |
| Crew map | None. The crew page shows text incident/hospital details and a manual location form. |
| Navigation | None. No route line, no turn-by-turn directions, no ETA. |
| Map | Dispatcher/admin only. Leaflet + public OpenStreetMap tiles; operational data from own API. |
| Multi-ambulance response | One active assignment per incident. No mass-casualty or multi-vehicle response. |
| Hospital override | No manual hospital selection endpoint; dispatch always uses `recommend_hospitals`. |
| Re-dispatch | No dedicated endpoint; cancel the incident, then dispatch again. |
| Pagination | List endpoints return full result sets. |
| Neighbour listing | Add/remove endpoints exist, but no endpoint returns the current neighbour list; the admin UI caches locally. |
| Offline behaviour | Requires network access to the server (and map tiles for the background). |

## 2. Technical limits

| Area | V1 limitation |
|---|---|
| Deployment | Docker Compose is development-only (pip/npm at start, bind mounts, Flask dev server). No production Dockerfile or CI/CD. |
| Web server | Documented dev command uses `flask run`; gunicorn is installed but not wired into a production image. |
| Live updates | 5-second polling, no WebSockets or server-sent events. |
| Database versions | Documented target PostgreSQL 16 + PostGIS 3.4; verified locally on 14.24 + 3.2. |
| Benchmarks | Single-run observations, not medians; Q3 inconclusive with 12 zones. |
| Frontend tests | TypeScript + production build only; no browser E2E. |
| CSRF token | Stored in `localStorage` (non-secret). The JWT itself remains HttpOnly. |
| Security hardening | No rate limiting, observability, backup automation, or read-access audit. |
| Secrets | `.env.example` in this working tree contains live-looking credentials that must be rotated and sanitized. |
| Admin CRUD | Some master-data writes use direct parameterised SQL grants rather than stored functions. |
| Map tiles | Public OSM tile server is for light/dev use; not a production tile contract. |
| Geospatial scope | Static seeded area; no ingestion of external road or boundary datasets. |
| Mobile | Responsive web UI only; no native app or background tracking. |

## 3. Known documentation corrections

The original PRD/Architecture described a few things differently from the implementation. The corrected V1 record is:

| Topic | Original wording | Implemented V1 |
|---|---|---|
| Bed return on arrival | "reservation released on arrival confirmation or cancellation" | Arrival confirmation **releases the reservation but keeps the bed consumed**; only cancellation returns the bed |
| Bed reservation function | `reserve_bed` | Bed claim is inside `dispatch_ambulance`; no separate `reserve_bed` function |
| Status vocabularies | Incident/assignment omitted `cancelled` | Both include `cancelled` |
| Companion docs | `rules.md`, `phases.md` referenced | Not supplied and not in the repository |
| Repository layout | Root-level PRD/Architecture, `routes/assignments.py` | Documents live under `documents/`; assignment status is in `crew.py` and arrival confirmation is in `hospital.py` |
| CSRF storage | "in memory" | Frontend stores the non-secret CSRF token in `localStorage` |
| Admin neighbour UI | Implied full management | Add/remove works; listing is a per-browser cache |

## 4. Explicit V1 non-goals

The following are intentionally **not** part of V1. Their absence is not a defect:

- real GPS or phone geolocation;
- road routing, pgRouting, travel-time ETA, or traffic awareness;
- a native mobile app;
- a public reporter/tracking portal;
- notifications of any kind;
- patient medical records;
- billing/payments;
- multi-tenant or multi-organisation support;
- real-time push updates;
- production-grade security/compliance certification.

## 5. Baseline for future work

Any Version 2 design should be written as a **new** document set. It must not retroactively change this V1 record. In particular, V2 changes such as live GPS, road-time ranking, crew maps, reporter tracking, and route storage are additions, not corrections to V1.

Before designing V2, verify the current V1 baseline:

1. Migrations 001–010 apply cleanly.
2. Seed completes with the documented counts.
3. `pytest` and the SQL tests pass.
4. `npm run typecheck` and `npm run build` pass.
5. The manual smoke flow works: login → incident → candidates → dispatch → crew statuses → hospital confirm → analytics/audit.
