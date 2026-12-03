# Benchmark results

This directory holds the raw `EXPLAIN (ANALYZE, BUFFERS)` output for the
Architecture.md §10.3 benchmark plan. The SQL scripts live one level up in
`database/benchmark/`. The summarized V1 results are in
[`docs/v1/08-testing-results.md`](../../../docs/v1/08-testing-results.md).

## How to run

All commands are run from the repository root, inside WSL, with the owner
role (the owner can legitimately disable planner GUCs and run `ANALYZE`).
Load your git-ignored `.env` first, or export `OWNER_DATABASE_URL` yourself:

```bash
cd /mnt/c/Users/Sneha/Desktop/projects/DBMSproject/SmartRescue
set -a
source <(tr -d '\r' < .env)
set +a
psql_run() { psql "$OWNER_DATABASE_URL" -X -v ON_ERROR_STOP=1 "$@"; }

psql_run -f database/benchmark/q1_nearest_ambulance.sql > database/benchmark/results/q1_nearest_ambulance_raw.txt 2>&1
psql_run -f database/benchmark/q2_incidents_within.sql  > database/benchmark/results/q2_incidents_within_raw.txt 2>&1
psql_run -f database/benchmark/q3_zone_lookup.sql      > database/benchmark/results/q3_zone_lookup_raw.txt 2>&1
psql_run -f database/benchmark/q4_dispatch.sql         > database/benchmark/results/q4_dispatch_raw.txt 2>&1
```

Optional psql overrides for Q1–Q3: `-v lon=77.58 -v lat=12.96`.
Optional overrides for Q4: `-v n_runs=100 -v dispatcher_id=2`.

Each script runs `ANALYZE` first. For a defensible write-up, repeat each
variant 3–5 times (new psql session each time so the planner does not reuse a
cached plan) and record the **median**, not a single sample. Q4 runs inside a
transaction that is rolled back, so it never changes the seed data.

## What to record

For every variant note:

- top plan node type (e.g. `Seq Scan` + `top-N heapsort` vs
  `Index Scan using idx_...` / `Bitmap Index Scan`),
- `Execution Time` in milliseconds,
- `Rows Removed by Filter`,
- `Buffers: shared hit=N read=M`,
- planning time and whether JIT kicked in (Q2's sequential variant did).

## Local measurements (real, single run on this machine)

Environment: PostgreSQL 14.24, PostGIS (GiST geography), WSL Ubuntu 22.04,
seeded dataset from `seed_config.yaml` (50,000 historical + 20 reported +
3 active incidents, 500 ambulances, 30 hospitals, 12 zones), point
`(77.58, 12.96)`, 2 km radius for Q2, `LIMIT 10` for Q1, `LIMIT 50` for Q2.

| Query | Variant | Plan node(s) | Exec (ms) | Rows removed | Buffers (hit/read) |
|---|---|---|---:|---:|---|
| Q1 nearest ambulances | A no GiST | Seq Scan on ambulance + Hash Join + top-N heapsort | 35.695 | 198 (status) + 1 (level) | 93 / 29 |
| Q1 nearest ambulances | B GiST | Index Scan using `idx_ambulance_location` + Nested Loop | 2.064 | 15 (status) + 25 (join filter) | 53 / 7 |
| Q2 incidents within 2 km | A no GiST | Seq Scan on incident + top-N heapsort (JIT on) | 331.983 | 49,894 | 122 / 635 |
| Q2 incidents within 2 km | B GiST | Bitmap Index Scan on `idx_incident_location` + Bitmap Heap Scan | 7.262 | 61 | 170 / 19 |
| Q3 zone by point | A no GiST | Seq Scan on zone | 0.042 | 10 | 1 / 0 |
| Q3 zone by point | B GiST | Index Scan using `idx_zone_boundary` | 0.904 | 0 | 25 / 1 |
| Q3 zone by point | C forced GiST (`enable_seqscan=off`) | Index Scan using `idx_zone_boundary` | 0.034 | 0 | 2 / 0 |

**Q1/Q2:** the GiST path is roughly 17× and 46× faster respectively, and
touches an order of magnitude fewer heap buffers. These are the headline
numbers for the indexed nearest-neighbour / proximity claim.

**Q3:** with only 12 zone rows, the planner is right to prefer a sequential
scan (variant A is faster than variant B because variant B had to fetch the
index pages from disk on this run). Variant C shows the index path once the
pages are cached: it wins narrowly. The honest conclusion is that GiST is
valuable for Q1/Q2 but marginal for the tiny zone table; do not claim a speedup
for Q3.

**Q4 (`dispatch_ambulance`, 100 calls):** avg **1.326 ms**, p95 **2.324 ms**,
min **0.660 ms**, max **10.448 ms**. The benchmark uses the `Chest pain`
incident type (BLS+) so that 100 sequential dispatches do not exhaust the
ALS+/ICU ambulance pool (~117 suitable ambulances). Every call creates a real
assignment + reservation + bed decrement; the whole run is rolled back.

Raw output: `q1_nearest_ambulance_raw.txt`, `q2_incidents_within_raw.txt`,
`q3_zone_lookup_raw.txt`, `q4_dispatch_raw.txt` in this directory.

## Template for the final write-up (fill with medians over N runs)

| Query | Variant | Plan node type | Exec ms (median) | Rows removed | Buffers hit/read | Notes |
|---|---|---|---:|---:|---|---|
| Q1 | A no index | | | | | |
| Q1 | B GiST | | | | | |
| Q2 | A no index | | | | | |
| Q2 | B GiST | | | | | |
| Q3 | A no index | | | | | |
| Q3 | B GiST | | | | | |
| Q4 | n/a | | avg: / p95: | n/a | n/a | 100 dispatches, rolled back |
