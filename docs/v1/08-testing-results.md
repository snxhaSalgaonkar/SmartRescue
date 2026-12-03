# 08 — Testing and Measured Results

> Part of the [Version 1 documentation set](README.md). Reports what was verified for V1 and the measured numbers.

## 1. Verification layers

| Layer | Method | Location |
|---|---|---|
| Database constraints | `psql` script with rolled-back mutations | `database/tests/test_constraints.sql` |
| Database triggers | `psql` script (T1–T9 behaviour) | `database/tests/test_triggers.sql` |
| Database functions | `psql` script (F1–F6) | `database/tests/test_functions.sql` |
| Concurrency | Deterministic two-session proof + N-thread Python test | `database/tests/concurrency/` |
| Performance | `EXPLAIN (ANALYZE, BUFFERS)` benchmarks Q1–Q4 | `database/benchmark/` |
| Backend | pytest: auth/role matrix, response envelope, SQLSTATE→HTTP mapping, CSRF | `backend/tests/` |
| Frontend | `npm run typecheck`, `npm run build` (19 pages) | `frontend/` |
| API smoke | Postman collection covering all four roles | `docs/postman/` |
| Acceptance | PRD M1–M7 and the end-to-end scenario | this document |

No browser E2E run was performed. Frontend verification is TypeScript compilation plus a production build.

## 2. Automated checks performed

- Backend test suite: 6 passing pytest tests.
- SQL constraint checks: C1–C7.
- Trigger checks: T1–T9 (10 checks), including one audit row per changed status, none for unchanged status, append-only enforcement, and dangling-reference rejection.
- Function checks: F1–F6, including `incident_timeline`, response/hospital/utilisation views.
- Concurrency: exactly one winner, one `SR004`, one active assignment, zero double-bookings.
- Seed verification: row counts and GiST usage confirmed (`Index Scan using idx_ambulance_location`).
- Frontend: `npm run typecheck` and `npm run build` pass.

## 3. Benchmark methodology

- Seeded synthetic dataset: 50,023 incidents, 500 ambulances, 30 hospitals, 12 zones.
- Queries run with `EXPLAIN (ANALYZE, BUFFERS)`.
- Variant A disables the relevant spatial index (`DROP INDEX` or `SET enable_indexscan = off`).
- Variant B uses the GiST index.
- Raw output is stored in `database/benchmark/results/`.
- These are **single-run observations**, not medians. Repeat 3–5 times before publishing hardware-independent claims.

| Query | What it measures |
|---|---|
| Q1 | Nearest available ambulances to a point |
| Q2 | Incidents within 2 km of a point (`ST_DWithin`) |
| Q3 | Zone lookup by point (`ST_Covers`) |
| Q4 | `dispatch_ambulance` end to end over 100 runs |

## 4. Measured results

Measured on the local WSL verification database (PostgreSQL 14.24, PostGIS 3.2.0) with the synthetic seed above.

| Metric | Target | Measured | Evidence |
|---|---|---|---|
| M1 GiST index used for nearest-ambulance query | Index scan | **PASS** — `Index Scan using idx_ambulance_location`, nested loop, `Order By: last_location <-> point` | `q1_nearest_ambulance_raw.txt` |
| M2 speed-up vs no spatial index | Measurable | **PASS** — Q1 35.695 → 2.064 ms (~17×); Q2 331.983 → 7.262 ms (~46×); Q3 inconclusive (12 zones) | `database/benchmark/results/README.md`, Q1/Q2/Q3 raw output |
| M3 double-bookings under concurrency | 0 | **PASS** — 1 winner, 1 `SR004`, 1 active assignment | `parallel_dispatch_test.py`, `session_a.sql`, `session_b.sql` |
| M4 audit coverage | 100% of tested transitions | **PASS** — T1/T1b/T2/T3 assert one row per change, none for unchanged; T5 blocks UPDATE/DELETE; T4 rejects dangling entities | `test_triggers.sql` |
| M5 timeline reconstruction | Full timeline from `status_log` | **PASS** — `incident_timeline()` returned rows; F6 also checks response/hospital/utilisation views | `test_functions.sql` F6 |
| M6 dataset size | ≥50k incidents, 500 ambulances, 30 hospitals | **PASS** — 50,023 incidents, 500 ambulances, 30 hospitals, 12 zones | `seed_config.yaml` + seeder output |
| M7 role enforcement | Wrong roles rejected | **PASS** — 403 for dispatcher→admin, staff→admin, dispatcher→audit, crew→hospital; Postman covers all roles | `backend/tests/test_api.py`, `docs/postman/` |
| Dispatch latency over 100 runs | — | avg **1.326 ms**, p95 **2.324 ms**, min **0.660 ms**, max **10.448 ms** | `q4_dispatch_raw.txt` |

### 4.1 Q1 — nearest ambulance

| Variant | Execution time |
|---|---|
| Sequential / no GiST | 35.695 ms |
| GiST index | 2.064 ms |

Observed plan: `Index Scan using idx_ambulance_location` with `<->` ordering.

### 4.2 Q2 — incidents within 2 km

| Variant | Execution time |
|---|---|
| No spatial index | 331.983 ms |
| GiST index | 7.262 ms |

### 4.3 Q3 — zone lookup

With only 12 zone rows, the planner correctly prefers a sequential scan. No consistent GiST speed-up is claimed for Q3 at this scale. This is a dataset-size effect, not a correctness issue.

### 4.4 Q4 — dispatch

| Statistic | Value |
|---|---|
| Runs | 100 |
| Average | 1.326 ms |
| p95 | 2.324 ms |
| Min | 0.660 ms |
| Max | 10.448 ms |

## 5. Concurrency proof detail

The deterministic two-thread proof:

- created a fresh reported incident;
- ran two dispatch attempts concurrently;
- produced exactly one winner and one `SR004` conflict;
- left exactly one active assignment;
- left zero double-bookings;
- cleaned up its test incident, assignment, reservation, and audit rows.

The manual two-session `psql` test produced the same outcome: session A `SUCCESS`, session B `CONFLICT (SR004)`.

## 6. What these results do and do not prove

**Do prove:**

- the spatial index is used and materially reduces Q1/Q2 time on this dataset;
- concurrent dispatch is conflict-free under the tested scenario;
- audit triggers cover the tested transitions and the log is append-only;
- the views/functions return correct shapes on the seeded data;
- the API rejects wrong roles;
- the frontend type-checks and builds.

**Do not prove:**

- production-scale performance;
- median or multi-run stability (results are single-run);
- browser E2E correctness;
- behaviour under real GPS, real road routing, or live traffic (not part of V1);
- correctness on PostgreSQL 16/PostGIS 3.4 specifically (local run was 14.24/3.2).

## 7. Reproducing the results

See [07-operations.md §8](07-operations.md#8-verification-commands). Raw benchmark output is in:

- `database/benchmark/results/q1_nearest_ambulance_raw.txt`
- `database/benchmark/results/q2_incidents_within_raw.txt`
- `database/benchmark/results/q3_zone_lookup_raw.txt`
- `database/benchmark/results/q4_dispatch_raw.txt`
- `database/benchmark/results/README.md`
