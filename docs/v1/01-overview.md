# 01 — Overview

> Part of the [Version 1 documentation set](README.md). Describes V1 only.

## 1. Purpose

SmartRescue coordinates emergency medical response for a single organisation that runs an ambulance fleet and works with partner hospitals. It connects four parties in one shared system:

- the **dispatcher**, who registers an emergency and dispatches an ambulance;
- the **ambulance crew**, who report progress;
- the **hospital staff**, who manage beds and receive patients;
- the **admin**, who manages master data and reviews performance.

The database is the centre of the system. PostgreSQL + PostGIS holds the schema, constraints, spatial indexes, stored functions, triggers, row locks, and analytics. Flask and Next.js are intentionally thin clients over that database.

## 2. Problems addressed

| # | Problem | Consequence | V1 response |
|---|---|---|---|
| P1 | No fast way to find the nearest available ambulance | Slower response under pressure | Indexed spatial search with GiST and recursive zone mutual aid |
| P2 | Ambulances sent to unsuitable hospitals | Second transfer; patient delayed | Hospital ranking on required department, free beds, distance, occupancy |
| P3 | Double-booking of ambulances | Two incidents assigned one vehicle | Row locks, `SKIP LOCKED`, partial unique indexes, atomic bed claim |
| P4 | No usable performance history | Cannot measure response times or plan stations | Trigger-written audit log plus SQL analytics |

## 3. Goals

| ID | Goal | Addressed by |
|---|---|---|
| G1 | Find the nearest available, suitable ambulance in one indexed query | `find_nearest_ambulances`, GiST index, recursive zone CTE |
| G2 | Recommend a hospital that can actually take the patient | `recommend_hospitals` |
| G3 | Guarantee conflict-free ambulance and bed allocation | `dispatch_ambulance`, locks, conditional bed update, partial unique index |
| G4 | Keep a complete automatic audit trail | `status_log` triggers T1–T5 |
| G5 | Provide operational analytics using advanced SQL | `009_views_analytics.sql` |
| G6 | Deliver a normalised 3NF spatial schema | Numbered migrations 001–010 |

## 4. Success metrics and V1 results

Measured results are detailed in [08-testing-results.md](08-testing-results.md).

| ID | Metric | Target | V1 outcome |
|---|---|---|---|
| M1 | Nearest-ambulance query uses the GiST index | Index scan, not sequential scan | Pass — `Index Scan using idx_ambulance_location` |
| M2 | Speed-up from the spatial index | Measurable reduction vs no index | Pass — Q1 35.695 → 2.064 ms; Q2 331.983 → 7.262 ms; Q3 inconclusive (12 zones) |
| M3 | Double-bookings under concurrency | Zero | Pass — one winner, one `SR004`, one active assignment |
| M4 | Audit coverage | 100% of status transitions logged | Pass — trigger tests T1/T1b/T2/T3/T4/T5 |
| M5 | Timeline reconstruction | Full timeline from `status_log` | Pass — `incident_timeline()` |
| M6 | Dataset size | ≥50,000 incidents, 500 ambulances, 30 hospitals | Pass — 50,023 incidents, 500 ambulances, 30 hospitals, 12 zones |
| M7 | Role enforcement | Every endpoint rejects wrong roles | Pass — pytest and Postman coverage |

## 5. Roles

| Role | Who they are | Primary goal in V1 |
|---|---|---|
| **Admin** | System owner at the EMS organisation | Manage users and master data, monitor performance, review audit history |
| **Dispatcher** | Dispatch-centre operator | Register incidents, choose the nearest suitable ambulance, dispatch and cancel |
| **Crew** | Ambulance driver or paramedic | See the current assignment, report status, update position, toggle availability |
| **Hospital staff** | Bed manager or reception at a partner hospital | Keep bed counts accurate, see incoming ambulances, confirm arrival |

Each user has exactly one role. The API enforces role access on every endpoint; frontend routing is a convenience layer, not the security boundary.

**In V1 the dispatcher is also the reporter.** There is no separate public/reporter account or portal. The dispatcher enters the incident on the caller's behalf.

## 6. Scope

### 6.1 In scope (implemented)

- Incident registration with location, incident type, severity 1–5, and automatic zone assignment.
- Nearest suitable ambulance search with mutual aid across neighbouring zones.
- Hospital recommendation with required-department and free-bed filtering.
- Safe dispatch with locking and atomic bed reservation.
- Crew status tracking, manual location pings, and idle availability toggle.
- Hospital department and bed management, incoming list, arrival confirmation, reservation history.
- Role-based login and access control for four roles.
- Live dispatcher/admin map of incidents, ambulances, and hospitals.
- Analytics reports AN1–AN5 and an append-only audit log.

### 6.2 Out of scope (not implemented in V1)

| Excluded | Reason in V1 |
|---|---|
| Real GPS hardware or browser geolocation | Locations are entered manually or simulated |
| Road-distance routing / travel-time ETA | Needs a road graph and routing engine |
| Telephony, SMS, email, or push notifications | External services, not database concepts |
| Patient medical records | Privacy; only incident type and severity are stored |
| Billing and payments | No database concepts added |
| Native mobile app | Responsive web UI only |
| Public reporter portal / tracking link | Reporter is the dispatcher in V1 |
| Crew-facing map or navigation | Crew page shows text latitude/longitude |
| Multi-ambulance response per incident | One active assignment per incident in V1 |
| WebSockets / live push | 5-second polling |

## 7. Assumptions and constraints

- Single-tenant EMS organisation; one role per user.
- "Nearest" means **straight-line (geodesic) distance**, not road distance. This is a documented simplification.
- Ambulance positions are manually entered or simulated. Seeded ambulances get a random position inside their home zone.
- An ambulance has a **home zone only**; it has no home hospital. Hospital choice is independent of the ambulance.
- All bundled data is synthetic. No real patient or operational data is used.
- The seeded area is a fictional Bengaluru-like bounding box (`77.38–77.78 E`, `12.80–13.12 N`), metric SRID `32643`.
- The documented target is PostgreSQL 16 + PostGIS 3.4; local verification used PostgreSQL 14.24 + PostGIS 3.2, which supports every feature used.
- The stack is fixed: Next.js, Leaflet, Flask, Psycopg, PostgreSQL, PostGIS.

## 8. Entity and term glossary

| Term | Meaning |
|---|---|
| EMS | Emergency Medical Services |
| BLS / ALS / ICU | Basic / Advanced / Intensive Care ambulance classes, levels 1 / 2 / 3 |
| PostGIS | PostgreSQL spatial extension |
| `GEOGRAPHY` | PostGIS type storing Earth-surface positions; distances are in metres |
| GiST | Generalised Search Tree index used for spatial queries |
| KNN | k-nearest-neighbour ordering with the `<->` operator |
| `FOR UPDATE SKIP LOCKED` | Row-locking clause that lets concurrent transactions skip already-locked rows |
| Mutual aid | Borrowing an ambulance from a neighbouring zone when the home zone has none free |
| CTE | Common Table Expression; the recursive form expands zone neighbours |
| Audit log | The `status_log` table, written by triggers |
| Bed reservation | A `bed_reservation` row created at dispatch, released on arrival, cancelled on cancellation |
| Home zone | The zone an ambulance belongs to (`ambulance.home_zone_id`) |
| `status_log` | Append-only history of status changes for incidents, ambulances, and assignments |

## 9. Document authority

For V1 behaviour, read in this order:

1. This `docs/v1/` set (corrected implemented record).
2. Executable code: `database/migrations/`, `backend/app/`, `frontend/src/`.
3. `documents/Architecture.md` (original design; corrected where stale).
4. `documents/PRD.md` (original requirements; corrected where stale).
5. Original synopsis, ER, and FD documents (background only).
