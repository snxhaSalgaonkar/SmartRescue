# 10 — Limitations and Decisions

> Part of the [Version 2 documentation set](README.md). Boundaries, resolved decisions, and assumptions for V2.

## 1. Resolved decisions

| Ref | Decision | Consequence |
|---|---|---|
| D-V2-01 | Ambulance: GiST top-10 → pgRouting road time | Shortlist size is a tuning knob |
| D-V2-02 | Hospital: distance top-5 → pgRouting road time | Smaller routing workload |
| D-V2-03 | Hospital road time measured from the **incident scene** | ETA reflects the patient's trip |
| D-V2-04 | Freshness = **60 seconds** | Seed/demo must ping recently |
| D-V2-05 | Ambulance shortlist = **10** | Balance recall vs routing cost |
| D-V2-06 | **Latest position only** | No breadcrumb history, no movement analytics |
| D-V2-07 | Crew use a **mobile-first browser app** | No native store deployment |
| D-V2-08 | Reporter access is a **tokenized link** | No reporter account/password |
| D-V2-09 | Reporter sees **status + approximate ETA only** | No precise pin, no PII |
| D-V2-10 | Zones are **policy/fallback + mutual aid** | Not the primary road-mode sort |
| D-V2-11 | Returning ambulances stay `available` | Dispatchable from live position |
| D-V2-12 | Routing failure → **degraded fallback** | V1 behaviour remains available |
| D-V2-13 | **Distinct interface per role** | Crew is mobile-first |
| D-V2-14 | Hospital **prepare-to-receive** view | Advisory readiness, no bed side effects |

## 2. Known V2 limitations

| Area | Limitation |
|---|---|
| Traffic | Static road costs; no live traffic or incident congestion |
| Routing scope | Only the imported OSM extract; points outside coverage fall back |
| Position history | None; cannot replay or audit movement |
| GPS accuracy | Phone accuracy varies; poor fixes are shown but not corrected |
| Freshness | 60 s selects live GPS versus an approximate home-zone centre; map and candidate list label the fallback |
| Shortlist recall | A better route outside the top-10 straight-line set is missed |
| Reporter detail | No map pin or precise location by design |
| Notifications | Polling only; no push/SMS/telephony |
| Crew navigation | Route + ETA display, not turn-by-turn voice navigation |
| Native app | Browser only; no background tracking when the browser is closed |
| Multi-vehicle | One active assignment per incident retained |
| Bed lifecycle | Arrival keeps the bed consumed; staff must free it manually (V1 behaviour) |
| Deployment | Hardening is planned, not production-certified |
| Public endpoint | New attack surface; must be rate-limited and minimal |

## 3. Assumptions to validate during implementation

| # | Assumption | Validation |
|---|---|---|
| A1 | OSM extract covers the seeded area with margin | Sample routes across the bbox |
| A2 | Edge costs can be expressed in seconds for the chosen profile | ETA sanity checks |
| A3 | A 10-candidate shortlist usually contains the road-best ambulance | Recall benchmark (M-V2-4) |
| A4 | Routing fits the dispatch latency budget | `r3_dispatch_road` p95 |
| A5 | HTTPS/localhost is available for crew devices | Real-device test |
| A6 | Hospital road-time from the incident is the right semantic | Product review |
| A7 | Occupancy is an acceptable hospital tie-break | Product review |

## 4. Open items (non-blocking)

These do not block V2 delivery but should be confirmed before production:

1. Exact latency budgets for M-V2-1/M-V2-2 on target hardware.
2. Whether the tracking token should be rotatable/revocable before expiry.
3. Whether readiness should also notify the dispatcher visually beyond a badge.
4. Whether a route/ETA cache is needed under heavier demo concurrency.
5. Whether the public page needs a coarse map (currently status + ETA only).
6. Final OSM import cadence and graph-version retention policy.

## 5. Out of scope (V2)

- Native mobile apps.
- GPS history, breadcrumbs, or movement analytics.
- Live traffic integration.
- Push/SMS/telephony notifications.
- Reporter accounts (tokenized link only).
- Multi-ambulance / mass-casualty response.
- Patient medical records, billing, multi-tenancy.
- Turn-by-turn voice navigation.
- Production compliance certification.

## 6. Relationship to V1 boundaries

V1 limitations in [`docs/v1/09-limitations.md`](../v1/09-limitations.md) are the baseline. V2 removes or changes only these:

| V1 limitation | V2 change |
|---|---|
| Straight-line ranking | → road-time ranking |
| Manual/simulated position | → live browser GPS |
| No crew map | → mobile crew app with map/route |
| No reporter portal | → tokenized tracking page |
| No hospital ETA/readiness | → ETA + prepare-to-receive |
| No routing/ETA | → pgRouting ETA |

V2 does **not** change the V1 limitations around notifications, multi-vehicle response, patient records, billing, multi-tenancy, or the bed lifecycle.

## 7. V2 delivery status

The target scope and migration plan are documented, and substantial V2 code is present. V2 is not declared complete until deployment-specific road data is loaded and the acceptance checks in [09-migration-plan.md](09-migration-plan.md) have been run. See [CHANGELOG.md](CHANGELOG.md) for the current implementation inventory and remaining delivery work.
