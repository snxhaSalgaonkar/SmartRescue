# SmartRescue frontend

Next.js App Router frontend for the SmartRescue ambulance dispatch system. It uses the fixed stack: React + TypeScript, Tailwind CSS, Leaflet 1.9 / react-leaflet, and SWR. The corrected V1 feature and architecture record is in [`docs/v1/`](../docs/v1/README.md).

## Setup

```bash
cd frontend
npm install
npm run dev
```

The browser calls same-origin `/api/*`; Next.js rewrites those requests to `BACKEND_URL` (default `http://localhost:5000`). Copy the root `.env.example` values into the environment as needed:

- `BACKEND_URL=http://localhost:5000`
- `NEXT_PUBLIC_MAP_CENTER=12.9716,77.5946` (optional; defaults to Bengaluru)

Scripts:

- `npm run dev` — development server
- `npm run build` — production build
- `npm run start` — serve a production build
- `npm run typecheck` — `tsc --noEmit`

## Auth and API

- Login sets HttpOnly JWT cookies via Flask. The login response's `csrf_token` is kept in `localStorage` by `src/lib/api.ts` and sent as `X-CSRF-TOKEN` on every mutating request. A readable `csrf_access_token` cookie is used as a fallback when the token is not in storage.
- `src/lib/api.ts` is the only application module that calls `fetch`. It unwraps `{data}`, throws `ApiError` with `code`, `status` and `details`, and redirects to `/login` on 401.
- `middleware.ts` also calls `apiFetch` with an absolute same-origin URL and forwarded cookies because it runs in the Edge runtime (no React or `localStorage`). It skips `/api/*` requests to avoid recursing through the rewrite.
- All reads use SWR. The live map polls `/api/map/snapshot` every 5 seconds.

## Role access

| Path | Roles |
| --- | --- |
| `/dispatcher` | dispatcher, admin (read-only map/incident views) |
| `/dispatcher/incidents/new` | dispatcher |
| `/dispatcher/incidents/[id]` | dispatcher, admin (admin cannot dispatch/cancel) |
| `/crew`, `/crew/history` | crew |
| `/hospital`, `/hospital/incoming` | hospital_staff |
| `/admin/*` | admin |

`middleware.ts` and the client `RoleGuard` both enforce this matrix; the Flask API remains the real enforcement point.

## Assumptions and known limitations

1. **Dispatch is automatic.** The detail page shows ranked ambulance and hospital candidates, but the `dispatch_ambulance` stored function chooses the first lockable candidate and first available bed. The UI does not attempt to override that atomic server-side decision.
2. **Zone neighbours are not returned by any API endpoint.** The neighbours UI calls the documented add/remove endpoints and keeps a per-browser cache in `localStorage` so the user can see and remove what they just added. Existing neighbours from other sessions cannot be listed until the API exposes them.
3. **Map tiles need internet access.** OpenStreetMap raster tiles are loaded in the browser. The snapshot data itself always comes from the API.
4. **Manual position only.** Crew location updates use latitude/longitude inputs (no real GPS), as specified by the backend API.
5. **Datetime filters** on the audit page use the browser's local `datetime-local` format; the API casts values to `TIMESTAMPTZ`.
6. Admin zone creation expects a GeoJSON **geometry** (for example a `Polygon`), matching the `ST_GeomFromGeoJSON` call in the database.
7. Error messages are mapped from API codes in `src/lib/errorMessages.ts`; raw exception text is never shown.
