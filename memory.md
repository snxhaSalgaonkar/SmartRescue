# SmartRescue — Build Memory & Progress

> Read this first in every session. This file records analysis, decisions, progress, known issues and next steps.
> It is the `memory.md` companion document referenced by `documents/PRD.md` and `documents/Architecture.md`.
>
> **Historical note:** this is the original build memory. The corrected, canonical Version 1 record is [`docs/v1/`](docs/v1/README.md). References below to `rules.md` and `phases.md` are historical — those files were never supplied and are not in the repository.

## 1. Project understanding (Phase 1 — COMPLETE)

Source of truth, in order of authority:
1. `documents/Architecture.md` (v1.0) — authoritative technical design; explicitly supersedes earlier docs on conflicts.
2. `documents/PRD.md` (v1.0) — requirements F-*, BR*, AN*, M*, decisions D1–D9, role-access matrix.
3. Original synopsis (`documents/SmartRescue_Synopsis-1.pdf`), ER document (`SmartRescue_ER_Document.docx`) and FD document (`SmartRescue_Schema_FDs.docx`) — background only; PRD §9.2 supersedes them.

Companion docs referenced by the above but **not supplied**: `rules.md`, `phases.md`, `design.md`, `memory.md`. `design.md` and `memory.md` are created as part of this build. `ERD.html` is a draw.io export consistent with the ER document.

### What SmartRescue is
A single-tenant emergency ambulance dispatch and hospital coordination system. Four roles: **admin**, **dispatcher**, **crew**, **hospital_staff**. The database is the core: 3NF spatial schema, GiST indexes, stored functions, triggers, row locking, and advanced analytics. Flask and Next.js are thin layers.

### Problems solved
P1 nearest available ambulance; P2 suitable hospital with required department + free beds; P3 double-booking; P4 performance history/analytics.

### Fixed stack (PRD §13 / Architecture §3)
PostgreSQL 16+ & PostGIS 3.4+, Python 3.12+ & Flask 3, Psycopg 3 + psycopg_pool, Flask-JWT-Extended + argon2-cffi, Pydantic, Next.js App Router + React + TypeScript, Tailwind CSS, Leaflet 1.9 + react-leaflet, SWR, pytest, Docker Compose. No WebSockets (5s polling), no real GPS, no telephony, no patient records, no payments, no road routing, no native app.

### Key resolved decisions (do not contradict)
- AD1 snake_case; `app_user` table (reserved word `user`).
- AD2 lowercase snake_case status values; UI maps to display labels.
- AD3 `TIMESTAMPTZ`; AD4 all spatial columns `GEOGRAPHY(...,4326)` including zone boundary.
- AD5 one nullable `app_user.ambulance_id` (several crew per vehicle); `app_user.hospital_id` for staff.
- AD6 bed lifecycle: dispatch decrements `available_beds` + creates `reserved` reservation; arrival confirmation → `released`, bed stays consumed; cancellation → `cancelled`, bed returned (+1).
- AD7 `cancelled` status for incident & assignment. AD8 active assignment statuses = dispatched/on_scene/transporting/arrived.
- AD9 hospital arrival confirmation completes assignment, closes incident, frees ambulance; crew availability toggle only available ↔ out_of_service.
- AD10 one active assignment per incident in v1.
- AD11 live map polls `/api/map/snapshot` every 5s.
- AD12 JWT in HttpOnly cookie, Next.js proxies `/api/*` to Flask (same-origin, no CORS).
- AD13 app connects as `smartrescue_app`; operational tables changed only via `SECURITY DEFINER` functions.
- AD14 functions receive acting user id and set `app.current_user_id`; trigger writes `status_log.changed_by`.

### Missing / ambiguous information and assumptions made
- Companion docs design.md/rules.md/phases.md were absent → design.md created here; build order follows Architecture.md §11 and PRD phases.
- Architecture.md §5.2 lists `add_zone_neighbour`/`remove_zone_neighbour` as functions; implemented as `SECURITY DEFINER` functions that keep `zone_neighbour` symmetric (trigger T6 does the reverse pair), matching AD13.
- `recommend_hospitals` weight defaults 0.7 distance / 0.3 occupancy; function parameters allow override.
- Benchmark seed uses a synthetic city centred on configurable lat/lon (default Bengaluru-like area, UTM SRID 32643) — configurable in `seed_config.yaml`.
- Node/Python package versions pinned to currently available stable versions in `requirements.txt` / `package.json` (documented rather than the doc's "latest stable").

## 2. Architecture decisions (Phase 2 — COMPLETE)
Implemented exactly as `documents/Architecture.md`: PostgreSQL/PostGIS with migrations 001–010, numbered seed scripts, Flask blueprints with role decorators, Next.js App Router with role-based middleware and a single `api.ts` client. No new libraries beyond the documented stack.

API contract is Architecture.md §8.5; error format §8.2; SQLSTATE map §5.1; role matrix PRD §6.

## 3. Development checklist

Legend: [x] done, [~] in progress, [ ] todo

### Phase 2 — Planning
- [x] Read all docs (README, PRD, Architecture, synopsis PDF, ER + FD docx, ERD.html)
- [x] Confirm stack, resolve gaps, record assumptions
- [x] Create design system doc (`design.md`) and this progress doc

### Phase 3/4/5 — Implementation
- [x] Root config: `.env.example`, `.gitignore` and `docker-compose.yml`
- [x] Database migrations 001–010 (schema, indexes, functions, triggers, analytics, roles/grants)
- [x] Seed data: config, reference data, Python generator (50,023 incidents, 500 ambulances, 30 hospitals, 597,164 audit rows)
- [x] DB tests: constraints (C1–C7), triggers (T1–T9), functions (F1–F6), two-session + parallel concurrency proofs
- [x] Backend: config/db/auth/errors/schemas/queries/routes + 6 passing pytest tests
- [x] Frontend: all role routes, layout, UI kit, map, forms, dashboards, loading/empty/error states
- [x] Scripts: `migrate.sh`, `seed.sh`, `reset_db.sh` (all wrappers syntax-checked)
- [x] README, API reference, Postman collection and project report

### Phase 6/7 — Integration & testing
- [x] Bring up PostgreSQL + PostGIS locally (WSL Ubuntu, PostgreSQL 14.24 + PostGIS 3.2.0)
- [x] Apply migrations, seed, verify row counts & GiST usage (index scan confirmed on `idx_ambulance_location`)
- [x] Backend test suite passes; role matrix, CSRF and full dispatch flow verified
- [x] Frontend `npm run typecheck` and `npm run build` pass (19 pages generated)
- [x] End-to-end smoke: login → incident → dispatch → crew updates → hospital confirm → analytics/audit
- [x] Concurrency: exactly one winner/one SR004, one active assignment, zero double-bookings
- [x] Benchmarks Q1–Q4 captured with real `EXPLAIN (ANALYZE, BUFFERS)` output

### Phase 8 — Finalization
- [x] Final README with setup, env, DB, dev/prod, test and deployment instructions
- [x] Measured results recorded in `docs/report/report.md` and `database/benchmark/results/README.md`
- [x] Known issues / limitations documented

## 4. Environment notes (this machine)
- Python 3.14.6 on Windows, Node 22.19.0, npm 11.6.0, conda 26.7.0.
- No Docker on Windows; local verification uses WSL Ubuntu with PostgreSQL 14.24 + PostGIS 3.2.0.
- WSL IP from Windows is unstable; run DB/tooling commands inside WSL with `/root/srvenv/bin/python`.
- WSL venv packages: `psycopg[binary]`, `psycopg_pool`, `python-dotenv`, Flask, Flask-JWT-Extended, argon2-cffi, pydantic, pytest, PyYAML.

## 5. Known issues / limitations
- Local PostgreSQL/PostGIS versions are older than the documented target (PG16/PostGIS 3.4); all features used are supported locally.
- Windows→WSL TCP is intermittent; prefer running backend and tests inside WSL during local verification.
- `scripts/migrate.py` records a migration only after the whole file succeeds; if a migration fails mid-file, restore from backup/reset before reapplying.
- Q3 zone lookup has only 12 rows: the planner correctly prefers a sequential scan, so no consistent GiST speedup is claimed for that query.
- Benchmark numbers are single-run observations, not medians; the results README includes a median-recording template.
- No browser E2E smoke was run; frontend verification is TypeScript + production build only.
- Production images/pipeline are future work; Compose is development-only.

## 6. Final state
All planned implementation, verification and documentation tasks are complete. Final verification passed (SQL tests, concurrency proof, 6 backend tests, frontend typecheck/build) and the database was reseeded to the clean demo state: 50,023 incidents, 500 ambulances, 30 hospitals, 12 zones, 597,164 audit rows, 3 active demo assignments.
