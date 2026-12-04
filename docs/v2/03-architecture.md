# 03 — Architecture and Technology

> Part of the [Version 2 documentation set](README.md). V2 target architecture; see the index for implementation status.

## 1. Guiding principle (unchanged)

> **Business logic still lives in PostgreSQL.** V2 adds a routing extension and a road graph, but ranking, locking, audit, and bed rules stay in the database. Flask and Next.js remain thin clients.

The new logic — shortlist selection, road-time ranking, ETA, tracking tokens, readiness — is expressed as database functions and constraints, so every client gets the same behaviour.

## 2. V2 system overview

```mermaid
flowchart LR
    subgraph Clients
        CREW["Crew phone browser<br/>GPS + map + route + status"]
        DISP["Dispatcher UI<br/>ranked list + map"]
        HOSP["Hospital UI<br/>incoming ETA + readiness"]
        PUB["Reporter<br/>public tokenized page"]
    end
    subgraph Server
        API["Flask 3 REST API<br/>JWT/CSRF + role checks<br/>public token endpoint"]
    end
    subgraph Database["PostgreSQL + PostGIS + pgRouting"]
        GRAPH[("OSM road graph<br/>ways / vertices")]
        FN["Stored functions<br/>shortlist, road time, dispatch, ETA"]
        TR["Triggers<br/>audit + status guards"]
        TB[("Operational tables<br/>latest position only")]
    end
    OSMIG["OSM import<br/>osm2pgrouting"]
    CREW -- "HTTPS /api/*" --> API
    DISP -- "HTTPS /api/*" --> API
    HOSP -- "HTTPS /api/*" --> API
    PUB -- "HTTPS /api/public/*" --> API
    API -- "Psycopg 3 pool" --> FN
    FN --> GRAPH
    FN --> TB
    TB --> TR
    TR --> TB
    OSMIG --> GRAPH
```

Key properties:

- Browsers call same-origin `/api/*`; Next.js rewrites to Flask. The public tracking endpoint is under `/api/public/*` and requires **no** JWT, only a token.
- **HTTPS is mandatory** because the Geolocation API only works in a secure context (except `localhost`).
- Routing runs **inside the database** synchronously; there is still no worker/queue.
- Ambulance position is a **single latest point**. There is no GPS history table.

## 3. Technology stack (V2 additions)

V1 stack is retained. Only these are added or changed.

| Layer | V1 | V2 |
|---|---|---|
| Database | PostgreSQL 16 + PostGIS 3.4 | PostgreSQL 16 + PostGIS 3.4 **+ pgRouting** |
| Spatial/routing | PostGIS only | PostGIS GiST pre-filter + **pgRouting** road time |
| Road data | None | Imported **OSM** extract for the service area |
| Import tool | None | `osm2pgrouting` (reference) or equivalent |
| Crew client | Generic responsive page | **Mobile-first browser app** (same Next.js project) |
| Public client | None | Tokenized public tracking page |
| Transport | HTTP allowed locally | **HTTPS required** for GPS |
| New env | — | Shortlist/freshness/hospital top-N/routing/OSM/fallback settings |

Everything else (Next.js 15, React 19, Leaflet 1.9/react-leaflet 5, SWR, Flask 3, Psycopg 3, Pydantic, argon2, Flask-JWT-Extended) is unchanged.

## 4. Two-stage selection pipeline

### 4.1 Ambulance

```mermaid
flowchart TD
    A["Incident location"] --> B["Filter available + type-suitable; use fresh GPS or home-zone fallback"]
    B --> C["GiST KNN straight-line, LIMIT 10"]
    C --> D["Snap each to road graph"]
    D --> E["pgRouting travel time ambulance → incident"]
    E --> F["Order by travel_time_s"]
    F --> G["Lock first claimable (SKIP LOCKED)"]
    G --> H["Assign + reserve bed"]
    E -. "routing error / no path" .-> X["Fallback: zone depth + straight line<br/>mark degraded"]
    X --> G
```

Why a shortlist: routing every available ambulance would be expensive at 500 vehicles. The GiST KNN step is cheap and reduces the routing problem to 10 routes per dispatch.

### 4.2 Hospital

```mermaid
flowchart TD
    A["Incident scene"] --> B["Filter active + required dept + free bed"]
    B --> C["Straight-line distance, LIMIT 5"]
    C --> D["pgRouting travel time incident → hospital"]
    D --> E["Order by travel_time_s"]
    E --> F["Atomic bed claim (available_beds > 0)"]
    D -. "routing error / no path" .-> X["Fallback: V1 score 0.7/0.3<br/>mark degraded"]
    X --> F
```

Hospital road-time is measured **from the incident scene**, per decision D-V2-03.

## 5. Routing design

| Aspect | V2 design |
|---|---|
| Graph | OSM extract imported into `ways` + `ways_vertices_pgr` (osm2pgrouting defaults) |
| Edge cost | Travel **seconds** derived from length and road-class speed; `cost`/`reverse_cost` |
| Direction | `directed := true` where one-way tags apply |
| Snapping | GPS/incident point → nearest graph vertex/edge via PostGIS KNN |
| Many-to-one | `pgr_dijkstraCostMatrix` (or repeated `pgr_dijkstra`) for the shortlist |
| Point-to-point | `pgr_dijkstra` for route geometry/ETA on demand |
| Route geometry | Assembled from edge geometry for map display |
| Refresh | Graph re-imported outside request path; documented procedure |

No live traffic data is used. Costs are static per road class.

## 6. Position freshness

| Rule | Value |
|---|---|
| Freshness window | **60 seconds** (configurable) |
| Stored | Latest `last_location`, accuracy, source, `last_ping_at` |
| History | **None** (D-V2-06) |
| Dispatchability | Available, type-suitable vehicles are shortlisted from fresh GPS or an approximate home-zone centre when GPS is stale or missing |
| GPS denied | Crew can still send manual position; source recorded as `manual` |

## 7. Routing fallback (degraded mode)

Triggered when the graph is missing, a point cannot be snapped, or pgRouting returns no path.

| Behaviour | Degraded mode |
|---|---|
| Ambulance order | V1: zone depth, then straight-line |
| Hospital order | V1 score: `0.7 distance + 0.3 occupancy` |
| Response | Includes `rank_source = 'fallback'` and a degraded warning |
| Dispatch | Still succeeds if an ambulance/bed exists |
| UI | Shows a visible “routing degraded” badge |

The fallback keeps V1 available; routing is an optimisation, not a hard dependency.

## 8. Public tracking security

The reporter page is the first **unauthenticated data surface** in the product. It is deliberately narrow.

| Control | Design |
|---|---|
| Access | Per-incident **tracking token** in the URL; no account |
| Token | Cryptographically random (≥128-bit), generated by the backend, unique index |
| Scope | Token maps to exactly one incident and a minimal field projection |
| Expiry | After the incident closes/cancels + retention window |
| Fields | Incident status, ambulance status, approximate ETA; **no** crew/hospital PII |
| Position | No precise pin; status/ETA only |
| Abuse | Rate limiting per token/IP; uniform not-found response |
| Transport | HTTPS only |

## 9. Repository additions

```text
SmartRescue/
├── docs/
│   └── v2/                         # this design set
├── database/
│   ├── migrations/
│   │   ├── 011_pgrouting.sql
│   │   ├── 012_road_graph.sql
│   │   ├── 013_v2_columns.sql
│   │   ├── 014_v2_functions_search.sql
│   │   ├── 015_v2_functions_dispatch.sql
│   │   ├── 016_v2_indexes.sql
│   │   └── 017_v2_grants.sql
│   └── routing/
│       ├── import_osm.sh            # osm2pgrouting wrapper
│       └── README.md
├── backend/app/
│   ├── routes/
│   │   └── public.py                # token tracking endpoint (new)
│   └── queries/
│       └── routing.py               # ETA/route helpers (new)
├── frontend/src/
│   ├── app/(authenticated)/crew/    # mobile-first additions
│   ├── app/track/[token]/           # public tracking page (new)
│   └── components/map/              # route layer additions
└── scripts/
    └── seed.sh                      # optionally triggers routing import
```

The exact file names may shift during implementation; the capabilities are what this specification fixes.

## 10. Configuration additions

| Variable | Purpose | Proposed default |
|---|---|---|
| `GPS_FRESHNESS_SECONDS` | Dispatchable position window | `60` |
| `AMBULANCE_SHORTLIST_SIZE` | GiST shortlist size | `10` |
| `HOSPITAL_SHORTLIST_SIZE` | Distance shortlist for hospitals | `5` |
| `ROUTING_ENABLED` | Master switch | `true` |
| `ROUTING_FALLBACK_ENABLED` | Allow degraded mode | `true` |
| `OSM_EXTRACT_PATH` | Source `.osm.pbf` for import | — |
| `ROUTING_PROFILE` | Speed/cost profile name | `car` |
| `TRACKING_TOKEN_TTL_HOURS` | Public link retention after closure | `24` |
| `PUBLIC_RATE_LIMIT_PER_MIN` | Public endpoint limit | `30` |

## 11. What V2 still avoids

- No business logic in route handlers beyond validation and function calls.
- No direct writes to operational tables by the runtime role.
- No WebSockets, queues, or background workers in the request path.
- No live traffic integration.
- No external routing/geocoding/map SDK; routing is local in PostGIS/pgRouting.
- No GPS history or analytics on movement traces.
