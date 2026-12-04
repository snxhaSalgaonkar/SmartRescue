# V2 Implementation Progress

> Tracks repository implementation against the V2 specification. V1 documentation remains frozen.

**Updated:** 2026-12-03

## Present in the working tree

- Migration `018` adds home-zone fallback for stale or missing ambulance GPS positions. Demo data now covers every incident-required department and assigns a crew to every ambulance.

- Migrations `011`–`017` add pgRouting graph objects, GPS metadata, assignment readiness and ETA fields, tracking tokens, ranking functions, dispatch updates, indexes, and grants.
- Synthetic road graph generation and routing query helpers support local demos without an OSM extract.
- Backend routes cover live crew locations, route lookup, ranked candidates and hospitals, tracking links/public tracking, routing health, and hospital readiness.
- Crew UI includes GPS sharing, route/ETA display, mobile controls, and status updates.
- Dispatcher detail now consumes the V2 ranking contracts and provides a reporter link.
- Hospital incoming screen displays ETA/degraded state and readiness controls; admin overview displays graph health; reporter has a public tracking page.
- Routing configuration is applied per database transaction to prevent connection-pool setting leakage.

## Remaining delivery work

- Configure and validate an actual OSM import and graph refresh process for the deployment area. The synthetic grid is demo infrastructure, not a road-accurate network.
- Complete dispatcher route preview/map presentation and expose GPS freshness/accuracy clearly in its candidate list.
- Review production public tracking rate limiting behind the chosen proxy and deployment topology.
- Configure HTTPS and secure cookies for real-device geolocation.
- Execute the V2 acceptance plan, including database migrations, SQL/API coverage, concurrent dispatch, frontend typecheck/build, and routing benchmarks. No results are claimed here.
- Provide deployment-specific OSM import automation with graph validation and refresh rollback; the local synthetic grid is available for demos.

## Changes in this update

- Corrected the dispatcher UI for the new `{ rank_source, candidates/recommendations }` response envelope.
- Enforced `ROUTING_FALLBACK_ENABLED=false` consistently for ranked recommendations, dispatch, and public ETA projection.
- Refreshed dispatcher candidate and hospital ranking data by polling, so the freshness display stays current.
- Added route preview, candidate GPS freshness/accuracy, and stale ambulance markers to dispatcher views.
- Added public reporter tracking UI with polling, estimate disclaimer, and no-index metadata.
- Added incoming hospital ETA/readiness and admin routing health views.
- Made database routing flags and configured V2 limits available to SQL functions within the current transaction.
- Updated the specification index to distinguish delivered code from remaining setup and acceptance work.
- Added home-zone fallback positions for dispatch and map display when GPS is stale or missing; expanded demo capacity so every incident-required department has beds and every ambulance has a crew.
