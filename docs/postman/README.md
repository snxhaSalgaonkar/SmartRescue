# Postman collection

[`SmartRescue.postman_collection.json`](SmartRescue.postman_collection.json) is a Postman **v2.1** collection covering the API contract in `documents/Architecture.md` §8.5. It has one folder per role plus an auth/reference folder and an analytics folder. The corrected V1 API reference is [`docs/v1/05-api.md`](../v1/05-api.md).

## Import and configure

1. In Postman, choose **Import → Files** and select `SmartRescue.postman_collection.json`.
2. Open the collection variables and set:
   - `baseUrl` — `http://localhost:3000` (recommended: requests go through the Next.js `/api/*` rewrite, same as the browser) or `http://localhost:5000` to talk to Flask directly.
   - `incidentId`, `assignmentId`, `deptId`, `zoneId`, `userId` — ids from the seeded data or from responses you create; the defaults are examples only.
3. Run **00 Auth & Reference → Login** first with one of the demo accounts:
   - `dispatcher1@smartrescue.local`
   - `crew1@smartrescue.local`
   - `staff1@smartrescue.local`
   - `admin@smartrescue.local`
   - password `SmartRescue@123` (demo-only).
4. The login test script stores the returned `csrf_token` in the collection variable `csrfToken`. Every mutating request sends `X-CSRF-TOKEN: {{csrfToken}}`. Mutating requests also need the session cookie, which Postman keeps in its cookie jar automatically.

## Cookies, HttpOnly and manual fallback

- The JWT is stored in an **HttpOnly** cookie, so JavaScript (and Postman scripts) cannot read it. The login script therefore only tries to copy a non-CSRF token cookie into `accessToken` for inspection; normal requests rely on Postman's cookie jar.
- If a request returns `401`, your session expired (8-hour default) or the cookie was not stored: run Login again. If it returns `403` mentioning CSRF, re-run Login to refresh `csrfToken`, or copy the `csrf_token` value from the login response body into the `csrfToken` collection variable manually.
- If you switch `baseUrl` between `localhost:3000`, `localhost:5000` and `backend:5000`, cookies are scoped per host. Clear the cookie jar or log in again after switching.
- Direct Flask calls work without the Next.js proxy, but make sure `COOKIE_SECURE=false` for local HTTP.

## Suggested run order

1. **00 Auth & Reference** — Login, Me, reference lists.
2. **01 Dispatcher** — Register incident (copy its `incident_id` into `incidentId`), view candidates/recommendations, Dispatch (copy `assignment_id` into `assignmentId`), Map snapshot.
3. **02 Crew** — log in as `crew1@…`, run My current assignment, then status `on_scene → transporting → arrived` in that order.
4. **03 Hospital Staff** — log in as `staff1@…`, view Incoming, then Confirm patient arrival.
5. **05 Admin — Analytics** — log in as `admin@…` and check response times, load, hotspots, utilisation and the audit log.
6. **04 Admin — Master data** — optional create/update requests; these mutate the demo dataset.

> Some 409 responses (`NO_AMBULANCE_AVAILABLE`, `NO_SUITABLE_HOSPITAL`, `INCIDENT_NOT_DISPATCHABLE`) are expected business outcomes, not collection errors. Re-run the seed script if you need a clean demo state.
