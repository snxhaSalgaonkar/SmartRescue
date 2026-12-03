# SmartRescue — Version 1 Documentation

**Emergency Ambulance Dispatch and Hospital Coordination System**

> **Version:** 1 (implemented record)  
> **Documentation frozen:** 2026-12-03  
> **Scope:** This directory describes **only** what Version 1 actually implements. It deliberately contains no Version 2 features, designs, or plans.

Version 1 is a complete, working, role-based web application backed by PostgreSQL + PostGIS. This documentation set is the canonical, corrected description of that implementation. Where an older document disagrees with the code, the code and this set win; the original `documents/PRD.md` and `documents/Architecture.md` remain the historical design record and are corrected where they were factually stale.

---

## Document map

| # | Document | What it covers |
|---|---|---|
| 0 | [README.md](README.md) | This index, quick facts, and how to read the set |
| 1 | [01-overview.md](01-overview.md) | Problem, goals, success metrics, roles, scope, assumptions, glossary |
| 2 | [02-features.md](02-features.md) | Implemented features by role, role-access matrix, screens |
| 3 | [03-architecture.md](03-architecture.md) | System architecture, stack, repository layout, auth, configuration |
| 4 | [04-database.md](04-database.md) | Schema, ER model, indexes, functions, triggers, concurrency, analytics |
| 5 | [05-api.md](05-api.md) | REST API reference, auth/CSRF, request/response examples, error codes |
| 6 | [06-workflows.md](06-workflows.md) | End-to-end dispatch lifecycle, status machines, bed lifecycle |
| 7 | [07-operations.md](07-operations.md) | Setup, migration, seeding, running, testing, troubleshooting |
| 8 | [08-testing-results.md](08-testing-results.md) | Verification strategy and measured benchmark results |
| 9 | [09-limitations.md](09-limitations.md) | Explicit V1 limitations and out-of-scope items |
| — | [CHANGELOG.md](CHANGELOG.md) | Corrections made while finalizing this documentation |

---

## Quick facts

| Item | Version 1 value |
|---|---|
| Application type | Single-tenant, four-role web application |
| Roles | `admin`, `dispatcher`, `crew`, `hospital_staff` |
| Database | PostgreSQL 16 + PostGIS 3.4 (documented target); verified locally on PostgreSQL 14.24 + PostGIS 3.2 |
| Backend | Python 3.12+, Flask 3, Psycopg 3 + `psycopg_pool`, Flask-JWT-Extended, argon2-cffi, Pydantic |
| Frontend | Next.js App Router (15.x), React 19, TypeScript, Tailwind CSS 3.4, Leaflet 1.9 + react-leaflet 5, SWR |
| Business logic | PostgreSQL constraints, stored functions, triggers, row locks, partial unique indexes, SQL analytics |
| Authentication | JWT in an HttpOnly, SameSite=Lax cookie; double-submit CSRF token on mutations |
| Map | Leaflet + public OpenStreetMap raster tiles; operational data from own `/api/map/snapshot` |
| Live updates | 5-second polling (no WebSockets) |
| Seed data | 12 zones, 30 hospitals, 500 ambulances, 50,023 incidents, ~60 crew accounts |
| Demo password | `SmartRescue@123` (demo only) |
| Nearest-ambulance rule | Straight-line geodesic distance, home zone before neighbouring zones |
| Hospital rule | Required department + at least one free bed; score = 0.7 distance + 0.3 occupancy |

---

## What Version 1 includes

- Incident registration with map click or coordinates, incident type, severity 1–5, and automatic zone assignment.
- Ranked nearest suitable ambulance search with recursive mutual aid across neighbouring zones.
- Atomic dispatch: row locks, one active assignment per ambulance and per incident, and atomic bed reservation.
- Ranked hospital recommendation by required department, free beds, distance and occupancy.
- Crew status reporting (`on_scene → transporting → arrived`), manual location pings, and an Available / Out of Service toggle.
- Hospital bed management, incoming-ambulance list, arrival confirmation, and reservation history.
- Admin master-data management, analytics dashboards, and an append-only audit log.
- Complete PostgreSQL audit trail for incident, ambulance, and assignment status changes.
- Analytics for response-time percentiles, hospital load, incident hotspots, ambulance utilisation, and incident timeline.

## What Version 1 does not include

These are **not** defects in the documentation; they are the boundaries of V1.

- No real GPS or browser geolocation. Crew position is typed manually or simulated.
- No road-network routing or travel-time ETA. Distance is straight-line geodesic distance.
- No ambulance-to-hospital home link; an ambulance has only a `home_zone_id`.
- No public reporter role or public tracking page.
- No notifications, SMS, telephony, or push messages.
- No crew-facing map; the map is dispatcher/admin only.
- No WebSockets or server-sent events; the map polls every 5 seconds.
- No multi-ambulance response to one incident.
- No production deployment pipeline; Docker Compose is development-only.

See [09-limitations.md](09-limitations.md) for the full list.

---

## How to read this set

- **New to the project:** start with [01-overview.md](01-overview.md), then [06-workflows.md](06-workflows.md).
- **Setting it up:** read [07-operations.md](07-operations.md).
- **Reviewing the database design:** read [04-database.md](04-database.md).
- **Integrating or testing the API:** read [05-api.md](05-api.md) and [08-testing-results.md](08-testing-results.md).
- **Preparing Version 2:** read [09-limitations.md](09-limitations.md) first, so V1 boundaries are not mistaken for defects.

---

## Source-of-truth ordering

1. **This `docs/v1/` set** — corrected, implemented V1 record.
2. `database/migrations/` — executable schema and behaviour.
3. `backend/app/` and `frontend/src/` — actual application behaviour.
4. `documents/Architecture.md` — original technical design (corrected where stale).
5. `documents/PRD.md` — original requirements (corrected where stale).
6. `documents/SmartRescue_Synopsis-1.pdf`, `SmartRescue_ER_Document.docx`, `SmartRescue_Schema_FDs.docx` — background only.

Related existing material:

- [API reference](../api/README.md)
- [Postman collection guide](../postman/README.md)
- [Project report](../report/report.md)
- [ER diagram guide](../er-diagram.md)
- [Frontend guide](../../frontend/README.md)
- [Root README](../../README.md)
