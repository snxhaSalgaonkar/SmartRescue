# V1 Documentation Changelog

> Part of the [Version 1 documentation set](README.md). Records what was reorganized and corrected while freezing V1. No source code was changed.

**Date:** 2026-12-03

## Added

- `docs/v1/README.md` — canonical V1 index, quick facts, scope boundaries, source-of-truth order.
- `docs/v1/01-overview.md` — problem, goals, metrics, roles, scope, assumptions, glossary.
- `docs/v1/02-features.md` — implemented feature catalogue, role-access matrix, screens, behaviour notes.
- `docs/v1/03-architecture.md` — corrected architecture, stack, actual repository layout, auth, map, config, deployment.
- `docs/v1/04-database.md` — schema, ER model, indexes, functions, triggers, concurrency, bed lifecycle, analytics, seed.
- `docs/v1/05-api.md` — corrected endpoint reference, examples, error codes, quirks.
- `docs/v1/06-workflows.md` — lifecycle, status machines, dispatch/cancel transactions, concurrency.
- `docs/v1/07-operations.md` — setup, environment, migrate/seed, run, verify, troubleshoot, security caveats.
- `docs/v1/08-testing-results.md` — verification strategy and measured benchmark results.
- `docs/v1/09-limitations.md` — explicit V1 limits and V1/V2 boundary.
- `docs/v1/CHANGELOG.md` — this file.

## Corrected in existing documents

### `README.md`

- Removed the stale claim that the frontend is "being added alongside this guide"; it exists and is documented.
- Added a Version 1 documentation banner and a link to `docs/v1/`.
- Corrected the repository-location table to reflect the actual frontend and documents layout.
- Kept the original setup, API, testing, and limitations content.

### `documents/PRD.md`

- Marked the document as the historical requirements record for implemented V1, with a pointer to the corrected set.
- Added `cancelled` to the incident and assignment status vocabularies.
- Corrected BR12: the bed is claimed inside `dispatch_ambulance` (no `reserve_bed` function); arrival releases the reservation but keeps the bed consumed; cancellation returns the bed.
- Replaced the absent `rules.md` reference in the risk table.
- Noted that `rules.md`/`phases.md` were never supplied.

### `documents/Architecture.md`

- Added a V1 status banner and a pointer to `docs/v1/`.
- Corrected §11 repository layout: `PRD.md`/`Architecture.md` live under `documents/`; `rules.md`/`phases.md` do not exist; there is no `assignments.py` (assignment status is in `crew.py`, arrival confirmation in `hospital.py`); docs contain `er-diagram.md`, not `er-diagram.png`.
- Kept the original design content as the historical architecture record, annotated where implementation differs.

### `docs/api/README.md`

- Corrected the CSRF storage note: the frontend uses `localStorage` for the non-secret token, with a readable cookie fallback.
- Added references to the canonical V1 set.
- Kept the endpoint examples and error table.

### `docs/report/report.md`

- Added a banner pointing to the canonical V1 set.
- Kept the measured results and report content.

### `docs/er-diagram.md`, `docs/postman/README.md`, `database/benchmark/results/README.md`, `frontend/README.md`, `memory.md`

- Added or clarified pointers to the canonical V1 set where useful.
- Left operational instructions unchanged.
- `memory.md` is retained as historical build memory; its references to unsupplied `rules.md`/`phases.md` are historical.

## Not changed

- Any file under `backend/`, `frontend/src/`, `database/`, or `scripts/`.
- Any runtime behaviour, schema, seed data, or configuration.
- Any V2 feature, design, or plan was added to V1 documentation.

## Open documentation caveat

`.env.example` in this working tree contains a live-looking managed-PostgreSQL DSN and secrets. It was **not** modified as part of the documentation task, but it must be sanitized and the credentials rotated before the repository is shared. This is called out in `docs/v1/03-architecture.md` and `docs/v1/07-operations.md`.
