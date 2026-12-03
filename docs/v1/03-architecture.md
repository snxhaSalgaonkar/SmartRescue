# 03 — Architecture and Technology

> Part of the [Version 1 documentation set](README.md). Describes the implemented V1 architecture only.

## 1. Guiding principle

> **Business logic lives in PostgreSQL.** Constraints, stored functions, triggers, row locks, and analytics implement the rules. Flask authenticates, checks the role, calls one stored function, and returns JSON. Next.js displays data and submits forms.

This is not just a style preference. It is what makes the concurrency, audit, and spatial guarantees hold for every client, not only the bundled UI.

## 2. System overview

```mermaid
flowchart LR
    subgraph Browser
        UI["Next.js App Router<br/>React + TypeScript + Tailwind<br/>Leaflet + SWR"]
    end
    subgraph Server
        API["Flask 3 REST API<br/>JWT cookie + role check<br/>one stored-function call per request"]
    end
    subgraph Database["PostgreSQL 16 + PostGIS 3.4"]
        FN["Stored functions<br/>search, dispatch, status, analytics"]
        TR["Triggers<br/>audit + status guards"]
        TB[("3NF tables<br/>constraints + GiST/partial indexes")]
    end
    UI -- "/api/* same origin<br/>HttpOnly cookie + CSRF header" --> API
    API -- "Psycopg 3 pool<br/>parameterised calls" --> FN
    FN --> TB
    TB --> TR
    TR --> TB
```

Key properties:

- The browser calls `/api/*` on the Next.js origin. `next.config.ts` rewrites those paths to `BACKEND_URL`, so there is no CORS setup and the JWT stays in an HttpOnly cookie.
- Flask connects as the limited runtime role `smartrescue_app`. Operational tables change only through `SECURITY DEFINER` functions. Migrations and seeding use the owner role `smartrescue_owner`.
- The live map polls `/api/map/snapshot` every 5 seconds. There are no WebSockets.

## 3. Technology stack

| Layer | Choice | Version in the repository |
|---|---|---|
| Database | PostgreSQL + PostGIS | Target PostgreSQL 16 + PostGIS 3.4 (`postgis/postgis:16-3.4`); verified locally on 14.24 / 3.2 |
| Backend language | Python | 3.12+ |
| Web framework | Flask | `>=3.0,<4` |
| DB driver | Psycopg 3 + `psycopg_pool` | `psycopg[binary]>=3.2,<4`, `psycopg_pool>=3.2,<4` |
| Auth | Flask-JWT-Extended + argon2-cffi | `>=4.6,<5`; `>=23.1` |
| Validation | Pydantic | `>=2.5,<3` |
| Config | python-dotenv | `>=1.0` |
| WSGI (production-capable) | gunicorn | `>=22,<24` (installed; dev uses Flask server) |
| Frontend framework | Next.js App Router | `^15.4.0` |
| UI runtime | React / React DOM | `^19.1.0` |
| Language | TypeScript | `^5.9.2` |
| Styling | Tailwind CSS | `^3.4.17` |
| Map | Leaflet + react-leaflet | `^1.9.4` / `^5.0.0` |
| Data fetching | SWR | `^2.3.4` |
| Backend testing | pytest | development dependency |
| DB testing | psql SQL scripts + Python concurrency script | in `database/tests/` |
| API testing | Postman collection | `docs/postman/` |
| Local orchestration | Docker Compose (development only) | `postgis/postgis`, `python:3.12-slim`, `node:22-alpine` |

No additional libraries are used beyond this stack.

## 4. Repository layout (actual V1)

```text
SmartRescue/
├── README.md                     # setup, features, API and testing overview
├── design.md                     # UI/UX design system
├── memory.md                     # historical build memory and decisions
├── docker-compose.yml            # development-only db + backend + frontend
├── .env.example                  # environment template (sanitize before sharing)
├── .gitignore
├── scripts/
│   ├── migrate.sh                # wrapper -> scripts/migrate.py
│   ├── migrate.py                # numbered migration runner + ledger
│   ├── seed.sh
│   └── reset_db.sh
├── database/
│   ├── migrations/
│   │   ├── 001_extensions.sql
│   │   ├── 002_reference_tables.sql
│   │   ├── 003_core_tables.sql
│   │   ├── 004_indexes.sql
│   │   ├── 005_functions_search.sql       # find_nearest_ambulances, recommend_hospitals
│   │   ├── 006_functions_dispatch.sql     # register_incident, dispatch_ambulance, cancel_incident
│   │   ├── 007_functions_operations.sql   # status, beds, location, availability, neighbours
│   │   ├── 008_triggers.sql               # T1-T9
│   │   ├── 009_views_analytics.sql        # AN1-AN5
│   │   └── 010_roles_grants.sql           # smartrescue_app grants
│   ├── seed/
│   │   ├── seed_config.yaml
│   │   ├── 01_reference_data.sql
│   │   └── generate_seed.py
│   ├── tests/
│   │   ├── test_constraints.sql
│   │   ├── test_triggers.sql
│   │   ├── test_functions.sql
│   │   ├── results/
│   │   └── concurrency/
│   │       ├── session_a.sql
│   │       ├── session_b.sql
│   │       └── parallel_dispatch_test.py
│   └── benchmark/
│       ├── q1_nearest_ambulance.sql
│       ├── q2_incidents_within.sql
│       ├── q3_zone_lookup.sql
│       ├── q4_dispatch.sql
│       └── results/                       # raw EXPLAIN output + README
├── backend/
│   ├── requirements.txt
│   ├── requirements-dev.txt
│   ├── wsgi.py
│   ├── app/
│   │   ├── __init__.py                    # create_app()
│   │   ├── config.py
│   │   ├── db.py                          # connection pool + call_function helper
│   │   ├── auth.py                        # JWT setup, role_required, hashing
│   │   ├── errors.py                      # SQLSTATE -> HTTP mapping
│   │   ├── schemas.py                     # Pydantic request models
│   │   ├── queries/                       # parameterised SQL grouped by area
│   │   └── routes/
│   │       ├── auth.py
│   │       ├── reference.py
│   │       ├── incidents.py               # incident routes + timeline
│   │       ├── crew.py                    # assignment status + location/availability
│   │       ├── hospital.py                # beds, incoming, confirm arrival, reservations
│   │       ├── map.py
│   │       └── admin.py
│   └── tests/
├── frontend/
│   ├── package.json
│   ├── next.config.ts                     # /api/* rewrite to Flask
│   ├── middleware.ts                      # role-based redirects
│   └── src/
│       ├── app/
│       │   ├── login/page.tsx
│       │   └── (authenticated)/
│       │       ├── dispatcher/{page.tsx, incidents/new/page.tsx, incidents/[id]/page.tsx}
│       │       ├── crew/{page.tsx, history/page.tsx}
│       │       ├── hospital/{page.tsx, incoming/page.tsx}
│       │       └── admin/{page.tsx, users/, ambulances/, hospitals/, zones/, incident-types/, analytics/, audit/}
│       ├── components/
│       │   ├── ui/                        # Button, Input, Table, Badge, Modal, Toast
│       │   ├── map/                       # LiveMap, markers, LocationPicker
│       │   └── layout/                    # Sidebar, Topbar
│       ├── lib/
│       │   ├── api.ts                     # only module that calls fetch
│       │   ├── errorMessages.ts
│       │   └── statusLabels.ts
│       └── types/
├── documents/
│   ├── PRD.md
│   ├── Architecture.md
│   ├── ERD.html                           # draw.io ER export
│   ├── SmartRescue_ER_Document.docx
│   ├── SmartRescue_Schema_FDs.docx
│   └── SmartRescue_Synopsis-1.pdf
└── docs/
    ├── api/README.md
    ├── postman/README.md + collection
    ├── report/report.md
    ├── er-diagram.md
    └── v1/                                # this corrected V1 set
```

Notes on stale references in older documents:

- `rules.md` and `phases.md` are referenced by the original PRD/Architecture but were never supplied. They are not part of the repository.
- The original Architecture §11 shows `PRD.md` and `Architecture.md` at the repository root; they are under `documents/`.
- The original Architecture §11 shows `backend/app/routes/assignments.py`; there is no such file. The assignment-status route lives in `crew.py`, and arrival confirmation lives in `hospital.py`.
- `docs/er-diagram.png` is optional and not required; the canonical diagram is `documents/ERD.html`.

## 5. Request lifecycle

A typical mutating request:

1. Browser calls same-origin `/api/...` with cookies and `X-CSRF-TOKEN`.
2. Next.js rewrites `/api/*` to `BACKEND_URL` (Flask).
3. Flask verifies the JWT cookie and the CSRF token.
4. `@role_required(...)` checks the role claim.
5. Pydantic validates the body.
6. A query helper borrows a pooled connection and calls one stored function inside `with conn.transaction():`.
7. The function re-checks the acting user (defence in depth), locks rows, mutates state, and lets triggers write `status_log`.
8. Flask maps any SQLSTATE to an HTTP status and error code, then returns `{ "data": ... }` or `{ "error": ... }`.
9. The connection returns to the pool.

Read-only requests use parameterised SQL directly in `queries/` and also return the same envelope.

## 6. Authentication and CSRF

| Item | V1 implementation |
|---|---|
| Password storage | argon2 hash (`argon2-cffi`) |
| Session transport | JWT access token in an **HttpOnly, SameSite=Lax** cookie (Secure when `COOKIE_SECURE=true`) |
| JWT claims | `sub` (user id), `role`, `hospital_id`, `ambulance_id` |
| Token lifetime | `JWT_ACCESS_TOKEN_HOURS`, default 8 hours |
| CSRF | Double-submit token; mutations require `X-CSRF-TOKEN` matching the readable `csrf_access_token` cookie |
| Frontend token storage | `src/lib/api.ts` stores the non-secret CSRF token in `localStorage`; falls back to the readable `csrf_access_token` cookie |
| Logout | `POST /api/auth/logout` clears the access cookie |
| Inactive users | Rejected at login |
| Role enforcement | Flask decorator plus role re-check inside mutating stored functions |
| Same-origin | Next.js rewrites `/api/*`; no CORS configuration |

The JWT itself is never readable by JavaScript. Only the CSRF token is stored client-side, which is safe because it is not a credential on its own.

## 7. Database runtime roles

| Role | Used by | Permissions |
|---|---|---|
| `smartrescue_owner` | migrations and seeding | Owns schema; may create roles/extensions in development |
| `smartrescue_app` | Flask runtime | Limited grants; operational tables change only through `SECURITY DEFINER` functions |

Migration `010_roles_grants.sql` creates and grants the runtime role. Mutating functions are `SECURITY DEFINER`, pin `search_path = public, pg_temp`, validate the acting user id and allowed roles, and set `app.current_user_id` for the audit trigger.

## 8. Map architecture

V1 has a dispatcher/admin-only map.

| Piece | Responsibility |
|---|---|
| Leaflet 1.9 + react-leaflet | Renders the map in the browser |
| Public OpenStreetMap raster tiles | Street background images |
| `GET /api/map/snapshot` | Returns ambulances, hospitals, active incidents, and server time from the application database |
| SWR | Polls the snapshot every 5 seconds |
| Custom coloured div icons | Status-coloured markers; popups with key details |
| `LocationPicker` | Click-to-place plus manual latitude/longitude for incident registration |

Important boundaries:

- The map library is local; the tile images are external.
- Operational data is entirely from the application database.
- There is **no routing engine, no geocoding service, no Google Maps, and no Mapbox**.
- The crew page has **no map**; it shows text fields and a manual location form.
- If tiles fail to load, markers and data still come from the API, but the street background is missing.

## 9. Frontend structure

- App Router with a `(authenticated)` route group and a shared shell (sidebar, top bar, role badge, logout).
- `middleware.ts` calls the real `/api/auth/me` with forwarded cookies and redirects by role. It skips `/api/*` to avoid recursion through the rewrite.
- A client `RoleGuard` provides a second UI check. The API remains the final enforcement point.
- `src/lib/api.ts` is the only application module that calls `fetch`. It attaches cookies, adds `X-CSRF-TOKEN` for non-GET methods, unwraps `{data}`, and throws `ApiError` with `code`, `status`, and `details`.
- Reads use SWR. Loading, empty, error, and success states are part of the design system (`design.md`).
- `errorMessages.ts` maps API error codes to friendly text.

## 10. Configuration

All variables live in `.env.example` (copy to `.env`, never commit `.env`).

| Variable | Used by | Meaning |
|---|---|---|
| `POSTGRES_DB` | db, migrations | Database name |
| `POSTGRES_USER` | db, migrations | Owner role |
| `POSTGRES_PASSWORD` | db, migrations | Owner password |
| `POSTGRES_HOST` | host tools | `localhost` locally; `db` in Compose |
| `POSTGRES_PORT` | db, tools | `5432` |
| `OWNER_DATABASE_URL` | migrations, seed | Owner DSN |
| `APP_DB_USER` / `APP_DB_PASSWORD` | backend, migration 010 | Runtime role and password |
| `DATABASE_URL` | Flask | Runtime DSN |
| `JWT_SECRET_KEY` | backend | Signing secret; must be long and random |
| `JWT_ACCESS_TOKEN_HOURS` | backend | Token lifetime (default 8) |
| `COOKIE_SECURE` | backend | `false` for local HTTP; `true` behind HTTPS |
| `COOKIE_SAMESITE` | backend | `Lax` |
| `JWT_COOKIE_CSRF_PROTECT` | backend | `true` |
| `FLASK_DEBUG` | backend | `false` normally; `1` in dev Compose |
| `LOG_LEVEL` | backend | `INFO` |
| `DB_POOL_MIN` / `DB_POOL_MAX` | backend | Pool bounds (default 1 / 10) |
| `BACKEND_URL` | frontend rewrite | Flask base URL |
| `NEXT_PUBLIC_MAP_CENTER` | frontend | Map centre `lat,lon` |
| `UTM_SRID` | seed, analytics | Metric SRID (default `32643`) |
| `RUN_MIGRATIONS` | Compose backend | `true` to migrate on container start |

> **Security note:** the checked-in `.env.example` in this working tree contains a live-looking managed-PostgreSQL connection string and secrets. Treat them as compromised, rotate them, and replace the file with placeholders before sharing the repository. See [07-operations.md](07-operations.md#10-security-and-deployment-caveats).

## 11. Deployment topology in V1

- Docker Compose is **development-only**: it installs pip/npm packages at container start, bind-mounts the working tree for hot reload, and runs Flask's development server.
- A production build (`backend/Dockerfile`, `next build` + `next start`/standalone) is future work.
- The backend `requirements.txt` already includes gunicorn, but the documented dev command uses `flask run`.
- The documented target is PostgreSQL 16 + PostGIS 3.4. Local verification used PostgreSQL 14.24 + PostGIS 3.2.
- The database can be a local Postgres instance or a managed PostgreSQL service that supports PostGIS. V1 uses no pgRouting or other optional extension.

## 12. What the architecture deliberately avoids

- No business logic in route handlers beyond validation and one function call.
- No direct writes to operational tables by the runtime role.
- No client-side authorization as the security boundary.
- No WebSockets, background workers, message queues, or external services.
- No road routing, geocoding, GPS, or map provider SDK.
- No multi-tenant or multi-organisation logic.
