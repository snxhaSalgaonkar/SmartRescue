# 07 — Setup and Operations

> Part of the [Version 1 documentation set](README.md). Describes how to run and verify V1.

## 1. Prerequisites

Choose one path:

- **Docker path:** Docker Engine with the Compose plugin. No local PostgreSQL needed.
- **No-Docker path:** PostgreSQL 16 + PostGIS 3.4 (or a compatible PostgreSQL/PostGIS install), Python 3.12+, Node.js 22+ / npm 11+.

Also needed:

- `psql` or another SQL client for database tests/benchmarks.
- Git.
- A shell that can run `bash` scripts (Git Bash or WSL on Windows).

The original development machine had no Docker daemon and used WSL Ubuntu with PostgreSQL 14.24 + PostGIS 3.2.0. All V1 features work on that older pair.

## 2. Environment file

```bash
# macOS / Linux / WSL / Git Bash
cp .env.example .env

# Windows CMD / PowerShell
copy .env.example .env
```

Then change every password, the runtime role password, and `JWT_SECRET_KEY`. `.env` is git-ignored; never commit it.

> **Security warning:** the `.env.example` in this working tree currently contains a live-looking managed-PostgreSQL DSN and secrets. Do not publish or share it. Rotate those credentials and replace the file with placeholders. See [Security and deployment caveats](#10-security-and-deployment-caveats).

### 2.1 Variables

| Variable | Used by | Meaning / example |
|---|---|---|
| `POSTGRES_DB` | db, migrations | Database name, e.g. `smartrescue` |
| `POSTGRES_USER` | db, migrations | Owner role, e.g. `smartrescue_owner` |
| `POSTGRES_PASSWORD` | db, migrations | Owner password |
| `POSTGRES_HOST` | host tools | `localhost`; `db` in Compose |
| `POSTGRES_PORT` | db, tools | `5432` |
| `OWNER_DATABASE_URL` | migrations, seed | Owner DSN |
| `APP_DB_USER` / `APP_DB_PASSWORD` | backend, migration 010 | Runtime role |
| `DATABASE_URL` | backend | Runtime DSN |
| `JWT_SECRET_KEY` | backend | Long random signing secret |
| `JWT_ACCESS_TOKEN_HOURS` | backend | Default `8` |
| `COOKIE_SECURE` | backend | `false` for HTTP; `true` behind HTTPS |
| `COOKIE_SAMESITE` | backend | `Lax` |
| `JWT_COOKIE_CSRF_PROTECT` | backend | `true` |
| `FLASK_DEBUG` | backend | `false` normally; `1` in Compose dev |
| `LOG_LEVEL` | backend | `INFO` |
| `DB_POOL_MIN` / `DB_POOL_MAX` | backend | `1` / `10` |
| `BACKEND_URL` | frontend rewrite | `http://localhost:5000` locally; `http://backend:5000` in Compose |
| `NEXT_PUBLIC_MAP_CENTER` | frontend | `lat,lon`, default `12.9716,77.5946` |
| `UTM_SRID` | seed, analytics | `32643` for the default area |
| `RUN_MIGRATIONS` | Compose backend | `true` to migrate on container start |

## 3. Setup with Docker Compose (development)

```bash
# 1) Start only the database and wait for health
docker compose up -d db
docker compose ps

# 2) Apply migrations and seed from the host
bash scripts/migrate.sh
bash scripts/seed.sh

# 3) Start API and UI
docker compose up backend frontend
# or: docker compose up
```

The Compose stack is **development-only**: it installs pip/npm packages at container start, bind-mounts the working tree, and runs Flask's development server.

## 4. Setup without Docker

1. Create the owner role and database (adjust names/passwords to match `.env`):

   ```sql
   CREATE ROLE smartrescue_owner LOGIN PASSWORD 'change-me-owner' SUPERUSER;
   CREATE DATABASE smartrescue OWNER smartrescue_owner;
   \c smartrescue
   CREATE EXTENSION IF NOT EXISTS postgis;
   ```

   `smartrescue_app` is created by migration `010_roles_grants.sql`; the owner must be able to create roles (a development superuser is fine).

2. Point `.env` at the local server (`POSTGRES_HOST=localhost`, `POSTGRES_PORT=5432`) and keep `OWNER_DATABASE_URL` / `DATABASE_URL` consistent.

3. Apply migrations and seed:

   ```bash
   bash scripts/migrate.sh
   bash scripts/seed.sh
   ```

   Equivalent direct invocation:

   ```bash
   set -a; . ./.env; set +a
   python scripts/migrate.py
   python database/seed/generate_seed.py --config database/seed/seed_config.yaml
   ```

4. Start the backend:

   ```bash
   python -m venv .venv
   # WSL/Git Bash: source .venv/bin/activate
   # PowerShell:   .venv\Scripts\Activate.ps1
   pip install -r backend/requirements.txt pyyaml pytest
   cd backend
   flask --app wsgi run --host 0.0.0.0 --port 5000
   ```

5. Start the frontend in a second terminal:

   ```bash
   cd frontend
   npm install
   npm run dev
   ```

6. Open <http://localhost:3000> and sign in with a demo account.

## 5. Database lifecycle

```bash
# Apply all numbered migrations in order (ledger: schema_migrations)
bash scripts/migrate.sh
python scripts/migrate.py

# Re-apply already-recorded migrations (development only)
python scripts/migrate.py --force

# Seed synthetic data (truncates operational tables first)
python database/seed/generate_seed.py --config database/seed/seed_config.yaml

# Reset: drop everything, migrate, seed (destructive; prompts for RESET)
bash scripts/reset_db.sh
FORCE=1 bash scripts/reset_db.sh
```

Manual reset (development only, destroys all data):

```bash
psql "$OWNER_DATABASE_URL" -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
bash scripts/migrate.sh
python database/seed/generate_seed.py --config database/seed/seed_config.yaml
```

`DROP SCHEMA public CASCADE` also drops PostGIS; migration `001_extensions.sql` recreates it.

## 6. Running the app

| Service | Command (local) | URL |
|---|---|---|
| Database | local PostgreSQL, or `docker compose up -d db` | `localhost:5432` |
| Backend | `cd backend && flask --app wsgi run --host 0.0.0.0 --port 5000` | <http://localhost:5000/api/auth/me> |
| Frontend | `cd frontend && npm run dev` | <http://localhost:3000> |
| Full dev stack | `docker compose up` | <http://localhost:3000> |

## 7. Demo accounts

Seeded by `generate_seed.py`. Password for all demo accounts: `SmartRescue@123`.

| Email | Role | Lands on |
|---|---|---|
| `admin@smartrescue.local` | admin | `/admin` |
| `dispatcher1@smartrescue.local` | dispatcher | `/dispatcher` |
| `crew1@smartrescue.local` | crew | `/crew` |
| `staff1@smartrescue.local` | hospital_staff | `/hospital` |

These are demo-only. Change them for any real use.

## 8. Verification commands

```bash
# Backend tests
PYTHONPATH=backend python -m pytest backend/tests -q

# Database SQL checks (mutations roll back)
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/tests/test_constraints.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/tests/test_triggers.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/tests/test_functions.sql

# Deterministic concurrency proof
python database/tests/concurrency/parallel_dispatch_test.py

# Manual two-session proof (separate terminals, same fresh reported incident)
psql "$OWNER_DATABASE_URL" -v incident_id=<fresh_reported_id> -f database/tests/concurrency/session_a.sql
psql "$OWNER_DATABASE_URL" -v incident_id=<fresh_reported_id> -f database/tests/concurrency/session_b.sql

# Benchmarks
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/benchmark/q1_nearest_ambulance.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/benchmark/q2_incidents_within.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/benchmark/q3_zone_lookup.sql
psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database/benchmark/q4_dispatch.sql

# Frontend checks
cd frontend
npm install
npm run typecheck
npm run build
```

## 9. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `docker compose: command not found` | Docker not installed or no daemon; use the no-Docker path |
| `db` never healthy | Wrong password/database in `.env`, or port 5432 in use; check `docker compose logs db` |
| Migration fails with `permission denied to create role` | Use the owner/superuser DSN in `OWNER_DATABASE_URL` |
| `connection refused` from Flask | Check `DATABASE_URL` host: `db` in Compose, `localhost` locally |
| `401 Unauthorized` | Log in again (8-hour token); ensure cookies are enabled and you call the frontend origin so `/api/*` is proxied |
| `403 Forbidden on CSRF double submit token` | Add `X-CSRF-TOKEN` from login; send cookies too |
| `409 NO_AMBULANCE_AVAILABLE` / `NO_SUITABLE_HOSPITAL` | Expected business outcomes; free a vehicle/bed or try another incident |
| Stale duplicate records after a failed seed | `generate_seed.py` truncates operational tables; re-run or reset |
| Blank map | Check `NEXT_PUBLIC_MAP_CENTER` and Leaflet CSS; map polls `/api/map/snapshot` every 5 s |
| Admin neighbour list looks empty | No endpoint returns neighbours; the UI uses a per-browser cache |

## 10. Security and deployment caveats

V1 is a development/demo system, not a hardened production deployment.

- `.env.example` must be sanitized and all exposed secrets rotated.
- Set a long random `JWT_SECRET_KEY`.
- Set `COOKIE_SECURE=true` behind HTTPS.
- Use individual credentials, not the shared demo password.
- Docker Compose is development-only: no pinned production Dockerfile, no non-root container, no production WSGI server in the documented command.
- The runtime role is least-privilege for operational tables, but admin master-data CRUD uses parameterised SQL with direct table grants.
- The public OpenStreetMap tile server is for light/dev use; a production deployment should use a proper tile provider or self-host tiles.
- There is no rate limiting, no observability stack, no backup automation, and no audit of read access.
- Browser geolocation is **not** used in V1, so HTTPS is not required for that feature; it is still recommended for any real deployment.

Production hardening (pinned images, gunicorn, TLS, backups, rate limits, observability) is future work and is out of scope for V1.

## 11. Related documents

- [08-testing-results.md](08-testing-results.md)
- [09-limitations.md](09-limitations.md)
- [Root README](../../README.md)
- [Architecture.md §12](../../documents/Architecture.md)
