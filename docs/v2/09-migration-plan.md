# 09 — Migration Plan (V1 → V2)

> Part of the [Version 2 documentation set](README.md). Delivery and acceptance plan. Track repository progress in [CHANGELOG.md](CHANGELOG.md).

## 1. Principles

1. **V1 stays green.** Every phase must keep the V1 test suite passing.
2. **Additive first.** Add columns, functions, and endpoints; only then switch dispatch to them.
3. **Fallback always available.** Routing is an optimisation; degraded mode preserves V1 behaviour.
4. **Database owns the rules.** New logic lands in migrations/functions, not route handlers.
5. **No big-bang cutover.** Ship in reviewable phases with clear acceptance gates.

## 2. Phases

### Phase 0 — Baseline confirmation

| Item | Detail |
|---|---|
| Goal | Prove V1 works before touching it |
| Work | Apply `001`–`010`, seed, run V1 pytest/SQL/concurrency/frontend checks |
| Acceptance | V1 checks pass; baseline numbers recorded |
| Rollback | N/A |

### Phase 1 — Routing foundation

| Item | Detail |
|---|---|
| Change IDs | V2-43, V2-44, V2-69, V2-70 |
| Work | `011_pgrouting.sql`, `012_road_graph.sql`, OSM import, `routing_graph_meta`, routing health |
| Acceptance | Graph loaded; `fn_road_route` returns for sample points; health endpoint reports counts |
| Rollback | Drop routing objects; V1 dispatch unaffected |

### Phase 2 — Schema additions

| Item | Detail |
|---|---|
| Change IDs | V2-45, V2-49, V2-51, V2-52, V2-53 |
| Work | `013_v2_columns.sql`, `016_v2_indexes.sql`; nullable columns only |
| Acceptance | Existing V1 code still runs; columns nullable; indexes created |
| Rollback | Drop columns/indexes (no data loss for V1 paths) |

### Phase 3 — Ranking functions behind a flag

| Item | Detail |
|---|---|
| Change IDs | V2-03, V2-04, V2-18, V2-46, V2-47, V2-50 |
| Work | `014_v2_functions_search.sql`; shortlist, road-time, hospital two-stage; `ROUTING_ENABLED`/fallback flags |
| Acceptance | New functions return correct order on crafted cases; V1 functions still present; fallback works |
| Rollback | Flip flag off; V1 `find_nearest_ambulances` used |

### Phase 4 — Dispatch switch

| Item | Detail |
|---|---|
| Change IDs | V2-07, V2-08, V2-48, V2-57 |
| Work | `015_v2_functions_dispatch.sql`; rewrite `dispatch_ambulance`; persist road metrics/route |
| Acceptance | Concurrency still one winner; degraded dispatch works; response includes ETA/rank source |
| Rollback | Restore V1 `dispatch_ambulance` from migration `006` |

### Phase 5 — GPS and crew mobile app

| Item | Detail |
|---|---|
| Change IDs | V2-01, V2-02, V2-05, V2-25…V2-31, V2-60, V2-64 |
| Work | Location metadata, extended location function, freshness enforcement, crew mobile UI, crew route endpoint |
| Acceptance | Fresh ping uses live position; stale/missing ping uses labelled home-zone fallback; route/ETA render on phone over HTTPS |
| Rollback | Disable GPS UI; manual pings still work; freshness can be relaxed by config |

### Phase 6 — Hospital readiness

| Item | Detail |
|---|---|
| Change IDs | V2-38…V2-42, V2-61, V2-65 |
| Work | Readiness columns/function/endpoint, incoming ETA, UI |
| Acceptance | Readiness idempotent and scoped; no status/bed side effects; visible to crew/dispatcher |
| Rollback | Hide readiness UI; columns remain nullable |

### Phase 7 — Public tracking

| Item | Detail |
|---|---|
| Change IDs | V2-32…V2-37, V2-51, V2-59, V2-67, V2-74 |
| Work | Token generation, `get_public_tracking`, public blueprint, rate limiting, `/track/[token]` page, expiry |
| Acceptance | Valid token minimal fields; invalid/expired 404; rate limit 429; no PII; expiry set on terminal states |
| Rollback | Disable public blueprint and hide tracking-link UI; tokens unreadable |

### Phase 8 — Hardening and performance

| Item | Detail |
|---|---|
| Change IDs | V2-71…V2-76 |
| Work | HTTPS, env/config, benchmarks, graph-refresh runbook, privacy notes, admin routing health |
| Acceptance | Benchmarks recorded; HTTPS enforced; privacy/runbook reviewed |
| Rollback | Config-only toggles |

## 3. Dependency order

```text
Phase 0 → Phase 1 → Phase 2 → Phase 3 → Phase 4
                                      ├── Phase 5 (GPS + crew UI)
                                      ├── Phase 6 (hospital readiness)
                                      └── Phase 7 (public tracking)
Phase 5/6/7 → Phase 8
```

Phases 5–7 can overlap once Phase 4 is stable; Phase 8 closes the delivery.

## 4. Acceptance criteria (global)

| # | Criterion |
|---|---|
| A1 | V1 pytest, SQL constraint/trigger/function tests, concurrency test, typecheck, and build all pass |
| A2 | Dispatch still yields exactly one winner under concurrency |
| A3 | Audit log still records every status transition; append-only preserved |
| A4 | Bed lifecycle unchanged (arrival keeps bed; cancellation returns it) |
| A5 | Road ranking demonstrably differs from straight-line on a crafted case |
| A6 | Fallback works with routing disabled and is visibly flagged |
| A7 | Fresh GPS and stale/missing home-zone fallback both dispatch for available type-suitable vehicles |
| A8 | Public endpoint exposes no PII and rejects invalid/expired tokens |
| A9 | Readiness has no status or bed side effects |
| A10 | HTTPS is required for a real-device GPS test |

## 5. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Routing cost higher than expected | Slow dispatch | Shortlist of 10; measure; tune graph/indexes; cache matrix where safe |
| Poor OSM coverage | Wrong ETA / no route | Validate extract coverage; degraded fallback |
| Stale demo positions | Position is approximate | Home-zone centre fallback is clearly labelled; retain fresh GPS where available |
| Public token leakage | Privacy exposure | Minimal projection, expiry, rate limit, no token logging |
| Geolocation permission friction | Crew GPS gaps | Manual fallback; clear UI prompts |
| Schema churn breaks V1 | Regression | Additive nullable columns; V1 functions retained |
| Graph refresh during demo | Intermittent routing | Refresh out of band; atomic swap; degraded mode |
| Two-stage shortlist misses best route | Suboptimal dispatch | Recall benchmark (M-V2-4); tune shortlist size |

## 6. Rollback strategy

| Layer | Rollback |
|---|---|
| Routing | `ROUTING_ENABLED=false`; V1 functions remain |
| Dispatch | Restore V1 function definition from `006` |
| GPS | Hide controls; manual entry remains |
| Readiness | Hide UI; nullable columns inert |
| Public tracking | Disable blueprint and UI; tokens inert |
| Schema | Columns are nullable/additive; drop only with a new migration |

## 7. Test additions

| Test | Covers |
|---|---|
| Shortlist freshness/type filters | V2-02, V2-03 |
| Road-time ordering vs straight-line | V2-04 |
| Hospital top-5 then road order | V2-18 |
| Degraded fallback dispatch | V2-08 |
| Concurrent dispatch with routing | V2-48 |
| GPS stale/fresh boundary | V2-01/02 |
| Public token valid/invalid/expired/rate-limited | V2-32…V2-37 |
| Readiness idempotency/scoping | V2-38…V2-42 |
| V1 regression suite | A1–A4 |

## 8. Deliverables per phase

Each phase produces: migration(s) or UI changes, tests, updated `docs/v2/` where behaviour is refined, a benchmark note where relevant, and a short rollback note. Documentation and code stay in separate commits so the V1 record remains auditable.
