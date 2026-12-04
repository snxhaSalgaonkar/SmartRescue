# SmartRescue

**Emergency Ambulance Dispatch and Hospital Coordination System**

SmartRescue is a full-stack, role-based web application for a single emergency medical service (EMS) organisation. A dispatcher registers an incident, the database finds the nearest suitable available ambulance (including neighbouring zones for mutual aid) and a hospital that actually has the required department and a free bed, the crew reports progress, and hospital staff confirm arrival. PostgreSQL + PostGIS is the core of the system: constraints, stored functions, triggers, row locking and analytics implement the business rules; Flask and Next.js are deliberately thin layers on top.

> All bundled data is **synthetic** and for demo/benchmark purposes only. No real patient data is used.

> **Version 1 documentation:** this README covers setup and operations. The corrected, complete Version 1 record — features, architecture, database design, API, workflows, results, and limitations — lives in [`docs/v1/`](docs/v1/README.md). It describes only what V1 implements.
>
> **Version 2 implementation in progress:** the V2 source changes and target requirements are tracked in [`docs/v2/`](docs/v2/README.md). The working tree includes road-time dispatch, crew GPS/maps, reporter tracking, and hospital readiness. Some deployment setup and acceptance checks remain; see the V2 status and operations guide before a demo.

---

## Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Features by role](#features-by-role)
- [Technology stack](#technology-stack)
- [Prerequisites](#prerequisites)
- [Setup](#setup)
  - [Docker Compose path (recommended)](#docker-compose-path-recommended)
  - [Local WSL / Windows path (no Docker)](#local-wsl--windows-path-no-docker)
- [Environment variables](#environment-variables)
- [Database: migrate, seed, reset](#database-migrate-seed-reset)
- [Running the app](#running-the-app)
- [Demo accounts](#demo-accounts)
- [Testing](#testing)
- [API overview](#api-overview)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Document references](#document-references)

---

## Overview

Manual dispatching (phone calls, paper logs and disconnected spreadsheets) causes four problems that this project addresses:

| Problem | SmartRescue response |
|---|---|
| No fast way to find the nearest available ambulance | Ranked spatial search with PostGIS GiST indexes and recursive zone expansion |
| Ambulances sent to unsuitable hospitals | Hospital scoring on required department, free beds and distance |
| Double-booking of ambulances | Row locks, conditional bed updates and a partial unique index inside one stored function |
| No usable performance history | Automatic status-log triggers plus SQL views/functions for response times, load, hotspots and utilisation |

The golden rule: **business logic lives in PostgreSQL**. Flask authenticates, checks the role and calls one stored function per request. The frontend only displays data and submits forms.

---

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI["Next.js app<br/>(React + TS + Leaflet + SWR)"]
    end
    subgraph Server
        API["Flask 3 REST API<br/>(JWT cookie + role check + one function call)"]
    end
    subgraph Database["PostgreSQL 16 + PostGIS 3.4"]
        FN["Stored functions<br/>(dispatch, search, status, analytics)"]
        TR["Triggers<br/>(audit + status guards)"]
        TB[("3NF tables, constraints,<br/>GiST + partial indexes")]
    end
    UI -- "/api/* (same origin, HttpOnly cookie)" --> API
    API -- "Psycopg 3 pool, parameterised calls" --> FN
    FN --> TB
    TB --> TR
    TR --> TB
```

- The browser calls `/api/*` on the Next.js origin. `next.config.ts` rewrites those paths to `BACKEND_URL`, so there is no CORS setup and the JWT stays in an HttpOnly cookie.
- The Flask app connects as the limited runtime role `smartrescue_app`. Operational tables change only through `SECURITY DEFINER` functions; migrations and seeding use the owner role `smartrescue_owner`.
- The live map polls `/api/map/snapshot` every 5 seconds (no WebSockets).

Key repository locations:

| Path | Purpose |
|---|---|
| `database/migrations/` | Numbered SQL migrations 001–017 (V1 schema and V2 routing, GPS, readiness, tracking) |
| `database/seed/` | `seed_config.yaml`, `01_reference_data.sql`, `generate_seed.py` (50k+ incidents) |
| `backend/` | Flask app (`app/`), `requirements.txt`, `wsgi.py`, `tests/` |
| `frontend/` | Next.js App Router application (all four role interfaces and the live map) |
| `scripts/` | `migrate.sh` / `migrate.py` migration runner |
| `documents/` | `PRD.md`, `Architecture.md`, `ERD.html` and source documents |
| `docs/` | API reference, Postman collection, report, ER-diagram guide |

---

## Features by role

| Role | What they can do |
|---|---|
| **All roles** | Log in with email/password (argon2 hashes), HttpOnly-cookie session, logout, role-based redirect and API enforcement |
| **Dispatcher** | Register and cancel incidents, compare fresh ambulances by road ETA, review road-time hospital recommendations, dispatch atomically, preview a route, share a reporter tracking link, and view the incident timeline and live map |
| **Crew** | Use the mobile-first browser interface, share live GPS while on duty, see route and ETA to the scene/hospital, update status (On Scene → Transporting → Arrived), and view assignment history |
| **Hospital staff** | View/edit department-level bed counts, monitor incoming live ETA, mark ready to receive, confirm patient arrival, and view reservations |
| **Admin** | Manage users, ambulances, hospitals/departments, zones and neighbours, incident types; view routing graph health, analytics, and the audit log |
| **Reporter** | Open a tokenized public link to see response status and approximate ETA without an account |

See [PRD §5](documents/PRD.md) for the full feature IDs and the role-access matrix.

---

## Technology stack

| Layer | Choice |
|---|---|
| Database | PostgreSQL 16 with PostGIS 3.4 (`postgis/postgis:16-3.4`) |
| Python | 3.12+, Flask 3, Psycopg 3 + `psycopg_pool`, Flask-JWT-Extended, argon2-cffi, Pydantic, python-dotenv |
| Frontend | Next.js (App Router), React, TypeScript, Tailwind CSS, Leaflet 1.9 + react-leaflet, SWR |
| Auth | JWT in an HttpOnly + SameSite cookie; double-submit CSRF token on mutations; roles checked in Flask and re-checked in SQL functions |
| Testing / API tools | pytest (backend), psql SQL scripts (database), Playwright optional (E2E), Postman collection in `docs/postman/` |
| Local orchestration | Docker Compose (dev only); otherwise WSL2 with PostgreSQL/PostGIS or a local conda PostgreSQL+PostGIS environment |

---

## Prerequisites

Choose one of two paths:

- **Docker path:** Docker Engine with the Compose plugin. No local PostgreSQL needed.
- **No-Docker path (this project's Windows dev machine):** WSL2 with Ubuntu is recommended; otherwise Windows + a PostgreSQL 16/PostGIS 3.4 server (for example a conda-forge environment). You also need Python 3.12+ and Node.js 22+ (npm 11+). This machine has **no Docker daemon**, so use the local path here.

Other requirements:

- `psql` or another SQL client for database tests/benchmarks (or use `docker compose exec db psql ...`).
- Git for version control.
- A shell that can run `bash` scripts (Git Bash or WSL on Windows).

---

## Setup

Setup order follows [Architecture.md §12](documents/Architecture.md):

> copy `.env.example` → `.env` → start **db** → **migrate** → **seed** → start **backend** → start **frontend**

### 1. Create your local environment file

```bash
# macOS / Linux / WSL / Git Bash
cp .env.example .env

# Windows CMD / PowerShell
copy .env.example .env
```

Then change every password and `JWT_SECRET_KEY` (use a long random string). `.env` is git-ignored; never commit it. The example values are demo-only.

> **Security warning:** the `.env.example` in this working tree currently contains a live-looking managed-PostgreSQL DSN and secrets. Rotate those credentials and replace the file with placeholders before sharing or publishing the repository. See [`docs/v1/07-operations.md`](docs/v1/07-operations.md#10-security-and-deployment-caveats).

### Docker Compose path (recommended)

```bash
# 1) Start only the database first and wait for its healthcheck
docker compose up -d db
docker compose ps        # db should show "healthy"

# 2) Apply migrations and seed from the host (uses OWNER_DATABASE_URL host=localhost)
bash scripts/migrate.sh
bash scripts/seed.sh

# 3) Start the API and UI (both mount the working tree for hot reload)
docker compose up backend frontend
# or simply: docker compose up
```

The wrapper loads `.env` (CRLF-safe), requires `OWNER_DATABASE_URL`, lets an already-exported `OWNER_DATABASE_URL` take precedence over `.env`, and accepts `PYTHON=/path/to/python` if the default interpreter lacks the packages. To invoke the generator directly instead:

```bash
set -a; . ./.env; set +a
python database/seed/generate_seed.py --config database/seed/seed_config.yaml
```

The Compose backend image installs `requirements.txt` at start; `pyyaml` is installed additionally for the seed script. To apply migrations automatically inside the backend container instead, set `RUN_MIGRATIONS=true` in `.env` (this calls `scripts/migrate.py` directly so the Compose-injected `db` hostname is preserved). A production `backend/Dockerfile` (pinned packages, gunicorn, non-root) is recommended later — the current image is development-only.

### Local WSL / Windows path (no Docker)

1. Install PostgreSQL 16 and PostGIS 3.4, then create the owner role/database (adjust names/passwords to match your `.env`):

   ```sql
   CREATE ROLE smartrescue_owner LOGIN PASSWORD 'change-me-owner' SUPERUSER;
   CREATE DATABASE smartrescue OWNER smartrescue_owner;
   \c smartrescue
   CREATE EXTENSION IF NOT EXISTS postgis;
   ```

   `smartrescue_app` is created and granted by migration `010_roles_grants.sql`; the owner must be able to create roles (a superuser in development is fine).

2. Make sure `.env` points at your local server (`POSTGRES_HOST=localhost`, `POSTGRES_PORT=5432`) and that `OWNER_DATABASE_URL` / `DATABASE_URL` are consistent.

3. Apply migrations and seed:

   ```bash
   bash scripts/migrate.sh
   # or: set -a; . ./.env; set +a; python scripts/migrate.py

   bash scripts/seed.sh
   # equivalent direct invocation:
   set -a; . ./.env; set +a
   python database/seed/generate_seed.py --config database/seed/seed_config.yaml
   ```

4. Start the backend (from the repository root, with a virtual environment):

   ```bash
   python -m venv .venv
   # WSL/Git Bash: source .venv/bin/activate
   # PowerShell:   .venv\Scripts\Activate.ps1
   pip install -r backend/requirements.txt pyyaml pytest
   cd backend
   flask --app wsgi run --host 0.0.0.0 --port 5000
   ```

5. In a second terminal, start the frontend:

   ```bash
   cd frontend
   npm install
   npm run dev
   ```

6. Open <http://localhost:3000>. Sign in with a [demo account](#demo-accounts). The Next.js dev server rewrites `/api/*` to `BACKEND_URL` (`http://localhost:5000` locally, `http://backend:5000` in Compose).

---

## Environment variables

All variables are defined in [.env.example](.env.example); copy it to `.env` and edit locally.

| Variable | Used by | Meaning / example |
|---|---|---|
| `POSTGRES_DB` | db, migrations | Database name, e.g. `smartrescue` |
| `POSTGRES_USER` | db, migrations | Owner role, e.g. `smartrescue_owner` |
| `POSTGRES_PASSWORD` | db, migrations | Owner password (change it) |
| `POSTGRES_HOST` | local backend/migrations | `localhost` on the host; Compose overrides to `db` |
| `POSTGRES_PORT` | db, local tools | `5432` |
| `OWNER_DATABASE_URL` | migrations, seed | Owner DSN, e.g. `postgresql://smartrescue_owner:...@localhost:5432/smartrescue` |
| `APP_DB_USER` / `APP_DB_PASSWORD` | backend, migration 010 | Limited runtime role and its password |
| `DATABASE_URL` | backend Flask app | Runtime DSN, e.g. `postgresql://smartrescue_app:...@localhost:5432/smartrescue` (Compose overrides host to `db`) |
| `JWT_SECRET_KEY` | backend | Long random signing secret (change it) |
| `JWT_ACCESS_TOKEN_HOURS` | backend | Access-token lifetime in hours (default `8`, about one shift) |
| `COOKIE_SECURE` | backend | `false` for local HTTP; `true` behind HTTPS in production |
| `COOKIE_SAMESITE` | backend | `Lax` (same-origin setup) |
| `JWT_COOKIE_CSRF_PROTECT` | backend | `true` — mutations require `X-CSRF-TOKEN` |
| `FLASK_DEBUG` | backend | `false` normally; Compose dev image sets `1` |
| `LOG_LEVEL` | backend | `INFO` |
| `DB_POOL_MIN` / `DB_POOL_MAX` | backend | Psycopg connection-pool bounds (`1` / `10`) |
| `BACKEND_URL` | frontend rewrite | `http://localhost:5000` locally; `http://backend:5000` in Compose |
| `NEXT_PUBLIC_MAP_CENTER` | frontend | Map centre as `lat,lon` (default `15.4,74.0`, Goa) |
| `UTM_SRID` | seed, analytics | Metric SRID for hotspot distances in metres (`32643` for the default area) |
| `RUN_MIGRATIONS` | Compose backend | Set `true` to apply migrations automatically when the backend container starts (default `false`) |

---

## Database: migrate, seed, reset

```bash
# Apply all numbered migrations in order (ledger: schema_migrations)
bash scripts/migrate.sh                       # wrapper -> scripts/migrate.py
python scripts/migrate.py                     # equivalent, with .env already loaded

# Re-apply migrations that are already recorded (development only)
python scripts/migrate.py --force

# Seed synthetic data (deterministic; truncates operational tables first)
python database/seed/generate_seed.py --config database/seed/seed_config.yaml

# Reset: drop everything, migrate, seed (DESTRUCTIVE; prompts for RESET)
bash scripts/reset_db.sh
# skip the prompt with: FORCE=1 bash scripts/reset_db.sh
```

Manual reset equivalent (development only — **destroys all data**), using the owner connection:

```bash
psql "$OWNER_DATABASE_URL" -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
bash scripts/migrate.sh
python database/seed/generate_seed.py --config database/seed/seed_config.yaml
```

With Compose, replace `psql "$OWNER_DATABASE_URL"` by `docker compose exec db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"`. `DROP SCHEMA public CASCADE` also drops the PostGIS extension; migration `001_extensions.sql` recreates it.

The current synthetic demo seed configures 4 zones, 11 hospitals, 15 departments at every hospital, 54 ambulances (including 20 available units based within 8 km of Ponda), 4 reported incidents, and 1 active demo incident. To add this expanded fleet and hospital capacity to an existing database without deleting incident data, preview and run `python scripts/expand_demo.py --dry-run` then `python scripts/expand_demo.py`. `database/seed/generate_seed.py` uses the same expanded configuration when intentionally rebuilding a development database.

---

## Running the app

| Service | Command (local) | URL |
|---|---|---|
| Database | `docker compose up -d db` or local PostgreSQL server | `localhost:5432` |
| Backend | `cd backend && flask --app wsgi run --host 0.0.0.0 --port 5000` | <http://localhost:5000/api/auth/me> |
| Frontend | `cd frontend && npm run dev` | <http://localhost:3000> |
| Full dev stack | `docker compose up` | <http://localhost:3000> |

Useful Docker commands: `docker compose logs -f backend`, `docker compose restart frontend`, `docker compose down` (add `-v` to remove the database volume).

---

## Demo accounts

Seeded by `generate_seed.py`, password for **all** demo accounts: `SmartRescue@123`.

| Email | Role | Login lands on |
|---|---|---|
| `admin@smartrescue.local` | admin | `/admin` |
| `dispatcher1@smartrescue.local` | dispatcher | `/dispatcher` |
| `crew1@smartrescue.local` | crew | `/crew` |
| `staff1@smartrescue.local` | hospital_staff | `/hospital` |

> These accounts and their shared password are **demo-only**. Change them and use individual credentials in any real deployment.

---

## Testing

Load `.env` first (see above), then run from the repository root:

```bash
# Backend unit/API tests
PYTHONPATH=backend python -m pytest backend/tests -q

# Database SQL checks (all mutations roll back)
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/tests/test_constraints.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/tests/test_triggers.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/tests/test_functions.sql

# Deterministic concurrency proof: creates its own incident, then cleans up
python database/tests/concurrency/parallel_dispatch_test.py

# Manual two-session proof: start both commands in separate terminals at once
psql "$OWNER_DATABASE_URL" -v incident_id=<fresh_reported_id> -f database/tests/concurrency/session_a.sql
psql "$OWNER_DATABASE_URL" -v incident_id=<fresh_reported_id> -f database/tests/concurrency/session_b.sql

# Spatial + stored-function benchmarks (compare plans with and without GiST)
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/benchmark/q1_nearest_ambulance.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/benchmark/q2_incidents_within.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/benchmark/q3_zone_lookup.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/benchmark/q4_dispatch.sql

# Frontend checks
cd frontend && npm install
cd frontend && npm run typecheck
cd frontend && npm run build
```

Recorded results are in [database/benchmark/results/README.md](database/benchmark/results/README.md): Q1 improved from 35.695 ms (sequential) to 2.064 ms (GiST), Q2 from 331.983 ms to 7.262 ms, and 100 dispatch calls averaged 1.326 ms (p95 2.324 ms). The two-session test expects one `SUCCESS`, one `SR004`, and exactly one active assignment. Manual smoke test: log in → register incident → view candidates → dispatch → crew status updates → hospital confirm → check analytics and audit log.

---

## API overview

All endpoints are prefixed `/api`. Responses are always:

- Success: `{ "data": { ... } }`
- Error: `{ "error": { "code": "NO_AMBULANCE_AVAILABLE", "message": "...", "details": {} } }`

**Auth & CSRF flow**

1. `POST /api/auth/login` with `{ "email": "...", "password": "..." }` sets an HttpOnly JWT cookie and returns user info **plus `csrf_token`** in the JSON body.
2. For every mutating request (`POST`, `PUT`, `PATCH`, `DELETE`), send the `X-CSRF-TOKEN: <csrf_token>` header along with the cookie.
3. `GET /api/auth/me` returns the profile/role; `POST /api/auth/logout` clears the cookie.
4. A wrong role yields `403`, a missing/expired session `401`, and a business-rule failure an `error.code` with `409`/`422`.

Endpoint groups (full contract in [Architecture §8.5](documents/Architecture.md)):

| Group | Examples |
|---|---|
| Auth / reference | `POST /auth/login`, `GET /auth/me`, `GET /reference/incident-types`, `GET /reference/zones` |
| Dispatcher | `POST /incidents`, `GET /incidents/<id>/ambulance-candidates`, `GET /incidents/<id>/hospital-recommendations`, `POST /incidents/<id>/dispatch`, `POST /incidents/<id>/cancel`, `GET /map/snapshot` |
| Crew | `GET /crew/assignment`, `POST /assignments/<id>/status`, `PATCH /crew/ambulance/location`, `PUT /crew/ambulance/availability` |
| Hospital | `GET /hospital/departments`, `PUT /hospital/departments/<dept_id>/beds`, `GET /hospital/incoming`, `POST /assignments/<id>/confirm-arrival`, `GET /hospital/reservations` |
| Admin | `/admin/users`, `/admin/ambulances`, `/admin/hospitals`, `/admin/zones`, `/admin/incident-types`, `/admin/analytics/*`, `/admin/audit` |

See the [API reference](docs/api/README.md) for request/response examples and the [Postman collection](docs/postman/README.md) for runnable requests.

---

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `docker compose: command not found` | Docker isn't installed or no daemon is running on this machine; use the local WSL/Windows path above |
| `db` never becomes healthy | Wrong `POSTGRES_PASSWORD`/`POSTGRES_DB` in `.env`, or port 5432 already used; check `docker compose logs db` |
| Migration fails with `permission denied to create role` | Use the owner/superuser DSN in `OWNER_DATABASE_URL`; migration 010 creates `smartrescue_app` |
| `connection refused` from Flask | Check `DATABASE_URL` host: `db` inside Compose, `localhost` locally; confirm the db container is healthy |
| `401 Unauthorized` | Log in again (8-hour JWT), make sure cookies are enabled and you are calling the frontend origin so `/api/*` is proxied |
| `403 Forbidden on CSRF double submit token` | Add `X-CSRF-TOKEN` with the `csrf_token` returned by login; cookie must be sent too |
| `409 NO_AMBULANCE_AVAILABLE` / `NO_SUITABLE_HOSPITAL` | Expected business outcomes with the seeded data; try another incident or free a vehicle/bed (admin/crew/hospital actions) |
| Stale duplicate records after a failed seed | `generate_seed.py` truncates operational tables; re-run it or use the manual reset above |
| Blank map | Check `NEXT_PUBLIC_MAP_CENTER` and that Leaflet CSS is loaded; the map polls `/api/map/snapshot` every 5 s |

---

## Known limitations

- Development Compose setup only: pip/npm installs at startup, Flask dev server, bind mounts. A production Dockerfile and build pipeline are still needed.
- No real GPS, telephony, payments, road routing, patient medical records or native mobile app; location is entered/simulated.
- One active assignment per incident in v1 (no multi-ambulance responses); live updates use 5-second polling, not WebSockets.
- Demo accounts share one password; change it and set `COOKIE_SECURE=true` for any deployment beyond local demo.
- Benchmarks are single-run observations on the seeded synthetic dataset; repeat them 3–5 times and record medians before publishing hardware-independent claims. Q3 (12 zones) has no consistent GiST win.
- No browser-based E2E run was performed; frontend verification is TypeScript + production build.

---

## Document references

- **[docs/v1/README.md](docs/v1/README.md)** — canonical, corrected Version 1 documentation set (start here)
- [documents/PRD.md](documents/PRD.md) — requirements, roles, business rules, acceptance criteria
- [documents/Architecture.md](documents/Architecture.md) — authoritative technical design (API §8.5, analytics §10, setup §12)
- [design.md](design.md) — UI/UX design system
- [memory.md](memory.md) — build progress and decisions
- [docs/api/README.md](docs/api/README.md) — concise API reference
- [docs/postman/README.md](docs/postman/README.md) + [collection](docs/postman/SmartRescue.postman_collection.json) — API testing
- [docs/er-diagram.md](docs/er-diagram.md) — how to view `documents/ERD.html`
- [docs/report/report.md](docs/report/report.md) — project report with measured verification results
