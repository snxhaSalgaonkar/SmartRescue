# V2 Documentation Changelog

> Part of the [Version 2 documentation set](README.md). Records the creation of this design set. No source code was changed.

**Date:** 2026-12-03

## Added

- `docs/v2/README.md` — index, status (design, not implemented), resolved decisions, quick facts.
- `docs/v2/01-scope-and-goals.md` — goals, success metrics, roles including public reporter, scope, assumptions, glossary.
- `docs/v2/02-changes-from-v1.md` — definitive, traceable V1 → V2 change list (V2-01…V2-76) with a summary of unchanged behaviour.
- `docs/v2/03-architecture.md` — target architecture: pgRouting, OSM graph, GPS freshness, two-stage ranking, fallback, public-tracking security, repo and config additions.
- `docs/v2/04-database.md` — migrations 011–017, new columns, routing graph, functions, indexes, concurrency, seed changes, retention.
- `docs/v2/05-api.md` — changed and new endpoints, including the unauthenticated public tracking API, examples, and new error codes.
- `docs/v2/06-workflows.md` — routing-aware dispatch decisions, GPS lifecycle, reporter lifecycle, readiness lifecycle, returning ambulances, fallback.
- `docs/v2/07-interfaces-by-role.md` — distinct interfaces per role, mobile-first crew, hospital readiness, public reporter page.
- `docs/v2/08-operations.md` — pgRouting/OSM setup, env vars, HTTPS, verification, benchmarks, security/privacy, refresh, troubleshooting.
- `docs/v2/09-migration-plan.md` — phased delivery, acceptance criteria, risks, rollback, tests.
- `docs/v2/10-limitations-and-decisions.md` — resolved decisions, V2 limitations, assumptions, open items, definition of done.
- `docs/v2/CHANGELOG.md` — this file.

## Decisions incorporated

- Ambulance: GiST top-10 → pgRouting road time; freshness 60 s; latest position only.
- Hospital: distance top-5 → pgRouting road time from the incident; occupancy tie-break.
- Crew: mobile-first browser app with GPS, map, route, ETA.
- Reporter: tokenized public link showing status + approximate ETA only.
- Hospital staff: incoming ETA + prepare-to-receive readiness.
- Zones: policy/fallback and mutual aid, not primary road-mode sort.
- Returning ambulances: stay `available`, dispatchable from live position.
- Routing failure: degraded fallback to V1 ordering.

## Not changed

- Anything under `docs/v1/` (V1 record frozen).
- Any file under `backend/`, `frontend/src/`, `database/`, or `scripts/`.
- Any runtime behaviour, schema, seed data, or configuration.

## Status note

This is a **design specification**. V2 is not implemented. The V1 implementation remains the only running system until the phases in [09-migration-plan.md](09-migration-plan.md) are executed.
