# SmartRescue — Version 2 Documentation

**Emergency Ambulance Dispatch and Hospital Coordination System**

> **Version:** 2 (implementation in progress; see the status below)
> **Baseline:** Version 1, frozen and documented in [`docs/v1/`](../v1/README.md)  
> **Scope:** This directory specifies V2 requirements and records the implementation progress. V1 remains the frozen baseline.

Version 2 keeps the V1 database-centred design and adds live location, road-network routing, a mobile crew interface, a public reporter tracking link, and hospital arrival readiness. It does **not** rewrite V1 history. These documents remain the V2 requirements; repository code now implements several major workflows while others remain incomplete.

## Implementation status

The working tree contains V2 migrations `011`–`017`, pgRouting graph tooling, live GPS updates, ranked dispatch and hospital selection, public tracking APIs, readiness APIs, and a mobile crew workflow. The dispatcher, hospital, admin, and public interfaces are being brought into parity with those APIs. V2 is **not yet complete**: real OSM import/refresh and HTTPS deployment still need environment-specific setup, and the full acceptance plan in [09-migration-plan.md](09-migration-plan.md) has not been executed. See the repository README and [08-operations.md](08-operations.md) for setup.

---

## Document map

| # | Document | What it covers |
|---|---|---|
| 0 | [README.md](README.md) | This index, status, quick facts, resolved decisions |
| 1 | [01-scope-and-goals.md](01-scope-and-goals.md) | V2 goals, success metrics, roles, scope, assumptions |
| 2 | [02-changes-from-v1.md](02-changes-from-v1.md) | The definitive, traceable change list V1 → V2 |
| 3 | [03-architecture.md](03-architecture.md) | Target architecture: GPS, pgRouting, mobile crew, public tracking |
| 4 | [04-database.md](04-database.md) | Schema changes, routing graph, functions, indexes, migration plan |
| 5 | [05-api.md](05-api.md) | New and changed endpoints, including the public tracking API |
| 6 | [06-workflows.md](06-workflows.md) | Dispatch ranking, GPS lifecycle, tracking, hospital readiness |
| 7 | [07-interfaces-by-role.md](07-interfaces-by-role.md) | Distinct screens per role, crew mobile-first |
| 8 | [08-operations.md](08-operations.md) | pgRouting/OSM setup, env vars, HTTPS, testing, security |
| 9 | [09-migration-plan.md](09-migration-plan.md) | Phased V1 → V2 delivery, acceptance, risks, rollback |
| 10 | [10-limitations-and-decisions.md](10-limitations-and-decisions.md) | Remaining limits, resolved decisions, assumptions |
| — | [CHANGELOG.md](CHANGELOG.md) | Documentation change record |

---

## Resolved decisions (authoritative for V2)

| Ref | Decision |
|---|---|
| D-V2-01 | Ambulance ranking is **two-stage**: PostGIS GiST straight-line pre-filter → **top 10** shortlist → pgRouting **road travel time** → best |
| D-V2-02 | Hospital ranking is **two-stage**: straight-line distance → **top 5** → pgRouting road travel time → optimal |
| D-V2-03 | Hospital road-time is measured **from the incident scene to the hospital** |
| D-V2-04 | GPS freshness window is **60 seconds**; older or missing GPS falls back to a labelled home-zone centre |
| D-V2-05 | Shortlist size is **10** ambulances |
| D-V2-06 | Keep **latest position only** — no GPS ping history |
| D-V2-07 | Crew get a **mobile-first browser app** on their phones |
| D-V2-08 | A **public reporter tracking page** exists, reached by a **tokenized link** (no account) |
| D-V2-09 | The reporter sees **ambulance status + approximate ETA**, no crew PII and no precise live pin |
| D-V2-10 | Zones are **policy/fallback and mutual-aid boundaries**, not the primary ranking key |
| D-V2-11 | Returning ambulances stay `available` and remain dispatchable from their **live position** |
| D-V2-12 | Routing failure falls back to the V1 straight-line/zone behaviour and is flagged **degraded** |
| D-V2-13 | Each role keeps a **distinct interface**; the crew interface is mobile-first |
| D-V2-14 | Hospital staff get an **incoming-patient readiness** view with live ETA and a prepare acknowledgment |

---

## Quick facts (V2 target)

| Item | V2 target |
|---|---|
| Baseline | V1 as documented in [`docs/v1/`](../v1/README.md) |
| New database extension | `pgrouting` (plus existing PostGIS) |
| Road data | Imported OSM extract for the seeded service area |
| Ambulance position | Browser Geolocation API, live, 60 s freshness, latest only |
| Ambulance ranking | GiST top-10 shortlist → pgRouting road time |
| Hospital ranking | Distance top-5 shortlist → pgRouting road time (from incident) |
| Crew client | Mobile browser web app with map, route, ETA |
| Reporter client | Public tokenized status + ETA page |
| Hospital client | Incoming list with live ETA + “prepare to receive” |
| Transport security | **HTTPS required** (geolocation secure context) |
| Routing fallback | Straight-line/zone ordering, flagged degraded |
| Business logic | Still in PostgreSQL; Flask and Next.js stay thin |

---

## V2 in one sentence

> V1 finds the nearest ambulance in a straight line; **V2 finds the fastest reachable ambulance and hospital on the real road network, using live phone GPS, and shows the reporter and hospital what is actually coming and when.**

---

## What V2 does not do

These remain out of scope (see [10-limitations-and-decisions.md](10-limitations-and-decisions.md)):

- No native mobile app — crew use the mobile browser.
- No push/SMS/telephony notifications — clients poll.
- No patient medical records, billing, or multi-tenancy.
- No multi-ambulance response per incident.
- No GPS position history; only the latest position is stored.
- No authentication account for the reporter; access is by tokenized link only.

---

## Relationship to V1

- **V1 is frozen.** Do not rewrite [`docs/v1/`](../v1/README.md) to describe V2.
- **V2 is additive.** Unless a change is listed in [02-changes-from-v1.md](02-changes-from-v1.md), V1 behaviour is retained.
- The executable V1 code under `database/`, `backend/`, and `frontend/` is **unchanged** by this documentation.

## Source-of-truth ordering for V2

1. **This `docs/v2/` set** — target V2 design.
2. `docs/v1/` — the implemented baseline that V2 extends.
3. V1 executable code — baseline behaviour; V2 code is the implementation in progress.
4. `documents/Architecture.md` and `documents/PRD.md` — historical V1 design.

## How to read this set

- **Reviewing scope:** [01-scope-and-goals.md](01-scope-and-goals.md) then [02-changes-from-v1.md](02-changes-from-v1.md).
- **Designing/implementing:** [03-architecture.md](03-architecture.md), [04-database.md](04-database.md), [05-api.md](05-api.md).
- **Building UI:** [07-interfaces-by-role.md](07-interfaces-by-role.md).
- **Running/verifying:** [08-operations.md](08-operations.md), [09-migration-plan.md](09-migration-plan.md).
- **Checking boundaries:** [10-limitations-and-decisions.md](10-limitations-and-decisions.md).
