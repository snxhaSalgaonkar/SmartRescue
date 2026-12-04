# 01 — Scope and Goals

> Part of the [Version 2 documentation set](README.md). Describes V2 goals and target behaviour; see the index for implementation status.

## 1. Why V2 exists

V1 answers “which suitable ambulance is nearest?” with straight-line distance and home-zone priority. That is defensible for a database-centric demo, but it has three real-world gaps:

| V1 gap | Consequence | V2 response |
|---|---|---|
| Distance is straight-line, not road distance | The “nearest” ambulance may be across a river or on the wrong side of a highway | pgRouting road **travel-time** ranking |
| Ambulance positions are typed or simulated | Dispatchers act on stale, manual positions | **Browser GPS** live position with a 60 s freshness rule |
| The reporter and hospital are blind | Caller does not know help is coming; hospital is not ready | **Public tokenized tracking** and **hospital readiness** |

V2 is therefore a response-time and coordination upgrade on the same database-centred architecture.

## 2. Goals

| ID | Goal | How V2 addresses it |
|---|---|---|
| G-V2-1 | Rank by real road travel time, not straight-line distance | pgRouting over an imported OSM graph |
| G-V2-2 | Use live ambulance positions | Browser Geolocation API, 60 s freshness, latest only |
| G-V2-3 | Keep dispatch fast despite routing | GiST top-10 pre-filter, then routing only on the shortlist |
| G-V2-4 | Avoid routing when it is unavailable | Straight-line/zone fallback, flagged degraded |
| G-V2-5 | Let crews work from a phone | Mobile-first browser app with map, route, ETA |
| G-V2-6 | Let the reporter see help coming | Tokenized public status + approximate ETA |
| G-V2-7 | Let hospitals prepare | Incoming ETA + “prepare to receive” acknowledgment |
| G-V2-8 | Preserve all V1 guarantees | Locks, partial unique indexes, audit triggers, bed lifecycle unchanged |

## 3. Success metrics

V2 targets are proposals to validate during delivery; they are not measured yet.

| ID | Metric | Target |
|---|---|---|
| M-V2-1 | Routing query latency for a 10-candidate shortlist | p95 under an agreed budget (proposed ≤ 150 ms on the seeded area) |
| M-V2-2 | Dispatch latency including routing | p95 under an agreed budget (proposed ≤ 300 ms) |
| M-V2-3 | Fresh-position coverage | ≥ 95% use GPS within 60 s; stale/missing positions remain dispatchable only as labelled home-zone estimates |
| M-V2-4 | Shortlist recall | The road-time best ambulance is within the top-10 straight-line shortlist in ≥ 95% of test incidents |
| M-V2-5 | ETA usefulness | Reporter ETA within an agreed tolerance on the seeded network (proposed ±5 min) |
| M-V2-6 | Fallback correctness | With routing disabled, dispatch still succeeds using V1 ordering and is marked degraded |
| M-V2-7 | V1 parity | Every V1 test still passes; no regression in concurrency, audit, or bed lifecycle |
| M-V2-8 | Public page safety | No PII exposed; expired/invalid tokens rejected; endpoint rate-limited |

## 4. Roles

| Role | V1 | V2 change |
|---|---|---|
| **Admin** | Master data, analytics, audit | Adds routing/graph health visibility |
| **Dispatcher** | Register, rank, dispatch, cancel | Sees road-time ranking, ETA, freshness, route |
| **Crew** | Text assignment page, manual location | **Mobile browser app** with GPS, map, route, ETA |
| **Hospital staff** | Beds, incoming, confirm arrival | Adds live ETA and **prepare-to-receive** acknowledgment |
| **Public reporter** | Does not exist (dispatcher is the reporter) | **New non-account access** via a tokenized tracking link |

The reporter is **not** a database role. It is a public, token-scoped read-only view. No new `app_user` role is added (see [10-limitations-and-decisions.md](10-limitations-and-decisions.md) if this changes).

## 5. In scope

- Browser GPS capture and live position updates for crew.
- 60 s freshness rule; latest position only.
- pgRouting extension and OSM road-graph import for the service area.
- Two-stage ambulance ranking: GiST top-10 → road time.
- Two-stage hospital ranking: distance top-5 → road time from the incident.
- Routing fallback to V1 ordering, flagged degraded.
- Dispatch response with road distance, ETA, and route summary.
- Mobile-first crew interface: map, route, ETA, status controls.
- Public tokenized reporter page: status + approximate ETA.
- Hospital incoming list with live ETA and prepare-to-receive acknowledgment.
- New/changed API endpoints and database functions.
- HTTPS as a deployment requirement.

## 6. Out of scope

| Excluded | Reason |
|---|---|
| Native iOS/Android app | Crew use the mobile browser |
| GPS history / breadcrumb trail | Decision D-V2-06: latest position only |
| Push, SMS, email, telephony notifications | Polling model retained |
| Multi-ambulance or mass-casualty response | One active assignment per incident retained |
| Patient medical records | Privacy; V1 scope retained |
| Billing/payments | No database concepts |
| Multi-tenant / multi-organisation | Single EMS organisation |
| Real-time traffic feeds | Road graph uses static speeds; no live traffic |
| Reporter accounts / passwords | Tokenized link only |
| Turn-by-turn voice navigation | Route display + ETA, not a navigation SDK |
| Production CI/CD / compliance certification | Delivery plan covers hardening, not certification |

## 7. Assumptions

- The service area has an OSM extract that covers the seeded Bengaluru-like bounding box.
- A road graph is imported and refreshed outside the request path.
- Crew phones have GPS and a modern browser; geolocation requires HTTPS (or `localhost`).
- The 60 s freshness window and shortlist size 10 are configurable but default as decided.
- Hospital road-time is measured from the incident scene (D-V2-03).
- The reporter link is generated by the backend and shared by the dispatcher; it is unguessable and expires.
- V1 behaviour not listed as a V2 change is retained exactly.

## 8. Glossary additions

| Term | Meaning |
|---|---|
| Road graph | Vertices and edges imported from OSM, used by pgRouting |
| Snapping | Mapping a GPS point to the nearest graph vertex/edge |
| Travel time / cost | Edge cost expressed in seconds, summed along a route |
| Shortlist | The small candidate set produced by the GiST pre-filter |
| Degraded mode | Routing unavailable; V1 straight-line/zone ordering used instead |
| Tracking token | Unguessable per-incident secret that grants public read-only status |
| Readiness | Hospital acknowledgment that it is prepared to receive the patient |
| Secure context | Browser condition (HTTPS or localhost) required for geolocation |
