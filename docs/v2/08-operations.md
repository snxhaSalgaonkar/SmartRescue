# 08 — Setup and Operations (V2)

> Part of the [Version 2 documentation set](README.md). Target V2 operations; V1 setup in [`docs/v1/07-operations.md`](../v1/07-operations.md) still applies.

## 1. New prerequisites

On top of V1 prerequisites:

| Requirement | Why |
|---|---|
| PostgreSQL image with **pgRouting** | Road-time functions |
| An **OSM extract** covering the service area | Road graph |
| `osm2pgrouting` (or equivalent importer) | Build the graph |
| **HTTPS** (or `localhost`) | Browser geolocation secure context |

Reference image options: the official `pgrouting/pgrouting` image matching PostgreSQL 16, or the PostGIS image plus the `postgresql-16-pgrouting` package. Pin the version in the Compose file.

## 2. Environment additions

Copy `.env.example` to `.env` as in V1, then add:

| Variable | Purpose | Default |
|---|---|---|
| `GPS_FRESHNESS_SECONDS` | Dispatchable position window | `60` |
| `AMBULANCE_SHORTLIST_SIZE` | GiST shortlist | `10` |
| `HOSPITAL_SHORTLIST_SIZE` | Distance shortlist | `5` |
| `ROUTING_ENABLED` | Master switch | `true` |
| `ROUTING_FALLBACK_ENABLED` | Allow degraded mode | `true` |
| `OSM_EXTRACT_PATH` | Source `.osm.pbf` | — |
| `ROUTING_PROFILE` | Speed/cost profile | `car` |
| `TRACKING_TOKEN_TTL_HOURS` | Public link retention | `24` |
| `PUBLIC_RATE_LIMIT_PER_MIN` | Public endpoint limit | `30` |
| `COOKIE_SECURE` | Must be `true` in real deployment | `true` |

> `.env.example` contains local placeholders only. Keep real deployment values in a private `.env` or secret manager; use HTTPS and secure cookies for device GPS.

## 3. Database setup order

```text
1. Start PostgreSQL with PostGIS + pgRouting
2. Apply V1 migrations 001–010        (unchanged)
3. Apply V2 migrations 011–017
4. Seed synthetic operational data     (now sets fresh last_ping_at)
5. Import the OSM road graph           (osm2pgrouting)
6. Verify routing health
```

Seed **before** import is fine. Dispatch uses fresh GPS when available and a labelled home-zone centre when the GPS timestamp is stale; routing remains approximate until a road graph is loaded.

## 4. OSM import

Reference procedure (names may vary by importer version):

```bash
# Example only; use the extract that covers the seeded bounding box.
osm2pgrouting \
  --file "$OSM_EXTRACT_PATH" \
  --conf /usr/share/osm2pgrouting/mapconfig_for_cars.xml \
  --dbname "$POSTGRES_DB" \
  --username "$POSTGRES_USER" \
  --host "$POSTGRES_HOST" \
  --port "$POSTGRES_PORT" \
  --clean
```

After import:

1. Confirm `ways` and `ways_vertices_pgr` exist and have rows.
2. Confirm edge `cost`/`reverse_cost` represent **seconds** for the chosen profile.
3. Build spatial/adjacency indexes if the importer did not.
4. Record the import in `routing_graph_meta`.
5. Run a smoke route between two known points and check `fn_road_route` returns a row.

The extract must cover the seeded area (`77.38–77.78 E`, `12.80–13.12 N`) with margin so edge ambulances can snap.

## 5. Seed changes

The V2 seeder must:

- make sure every available ambulance has a valid home zone; stale or missing GPS then uses that zone's centre;
- set `location_source` and `location_accuracy_m`;
- generate tracking tokens for demo incidents;
- optionally pre-mark one incoming assignment as prepared.

## 6. Running the stack

Same commands as V1, with the new DB image:

```bash
docker compose up -d db
bash scripts/migrate.sh
bash scripts/seed.sh
bash database/routing/import_osm.sh
docker compose up backend frontend
```

For geolocation in a real device test, serve the frontend over **HTTPS** (or use `localhost` on the same machine). A phone hitting a laptop's LAN IP over plain HTTP cannot use the Geolocation API.

## 7. Verification plan (to execute during implementation)

| Layer | Check |
|---|---|
| Migrations | `001`–`017` apply cleanly; ledger records each |
| Graph | `ways`/`ways_vertices_pgr` populated; sample route returns |
| Shortlist | Top-10 returned; stale GPS falls back to home zone; type filter correct |
| Road ranking | Order differs from straight-line on a crafted case; ETA plausible |
| Hospital | Top-5 then road order; tie-break occupancy |
| Dispatch | Road metrics persisted; locks still yield one winner |
| Fallback | Disable routing → dispatch succeeds, `rank_source='fallback'` |
| GPS | Fresh ping uses live point; >60 s old or missing uses labelled home-zone approximation |
| Public | Valid token 200 minimal fields; invalid/expired 404; rate limit 429 |
| Readiness | Idempotent; visible to crew/dispatcher; no status change |
| V1 parity | All V1 SQL/pytest/frontend checks still pass |

## 8. Benchmarks to add

| Benchmark | Measures |
|---|---|
| `r1_shortlist.sql` | GiST top-10 latency |
| `r2_route_matrix.sql` | pgRouting cost matrix for 10 candidates |
| `r3_dispatch_road.sql` | End-to-end dispatch with routing, 100 runs |
| `r4_route_eta.sql` | Point-to-point route + geometry latency |
| `r5_shortlist_recall.sql` | Road-best ambulance inside top-10 straight-line |

Report average/p95 and compare against V1 `q4_dispatch`. Record the graph size and hardware.

## 9. HTTPS and cookies

| Setting | Requirement |
|---|---|
| `COOKIE_SECURE` | `true` behind TLS |
| `COOKIE_SAMESITE` | `Lax` |
| Reverse proxy | Terminate TLS in front of Next.js/Flask as appropriate |
| Local development | `localhost` counts as a secure context; LAN IP does not |

This changes the V1 posture: HTTPS is no longer optional if crew GPS is used.

## 10. Security and privacy

| Area | V2 requirement |
|---|---|
| Public tracking | Tokenized, unguessable, expiring, rate-limited, minimal projection |
| Token leakage | Treat the URL as a secret; no logging of full tokens |
| Crew tracking | Consent notice; latest position only; no history retention |
| PII | Reporter never receives names/phones/coordinates |
| Runtime role | Least privilege retained; new functions granted explicitly |
| Rate limiting | Public endpoint per token/IP |
| Secrets | Rotate V1's exposed `.env.example` credentials before any deployment |

## 11. Graph refresh

- Re-import outside the request path; do not mutate graph tables mid-dispatch.
- Keep the previous graph until the new import validates.
- Update `routing_graph_meta` and the Admin routing-health panel.
- If a refresh fails, dispatch continues on the existing graph or degraded mode.

## 12. Troubleshooting (new items)

| Symptom | Cause / fix |
|---|---|
| All ambulances look stale | Check home-zone assignments and confirm the API is using migration 018; fallback positions should still appear |
| GPS prompt never appears | Not a secure context; use HTTPS or localhost |
| `ROUTING_DISABLED` | Routing off and fallback disabled; enable one |
| Every dispatch is degraded | Graph missing/not imported, or points outside coverage |
| Route snaps to a distant road | Extract too small or projection/cost profile wrong |
| ETA wildly wrong | Edge cost is length not seconds, or speed profile unrealistic |
| Public link 404 immediately | Token truncated in message, or wrong environment |
| Public link works after closure forever | `tracking_expires_at` not set on terminal transition |
| Rate limit blocks demos | Raise `PUBLIC_RATE_LIMIT_PER_MIN` for the demo only |
