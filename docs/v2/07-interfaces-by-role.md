# 07 — Interfaces by Role

> Part of the [Version 2 documentation set](README.md). V2 UI requirements; implementation is in progress.

V2 keeps **one distinct interface per role** and makes the crew interface **mobile-first**. The API remains the security boundary; interfaces are conveniences.

## 1. Role → interface map

| Role | Device | Primary route(s) | Money view |
|---|---|---|---|
| Dispatcher | Desktop/wide | `/dispatcher`, `/dispatcher/incidents/[id]` | Ranked candidates with ETA, map, dispatch |
| Crew | **Phone browser** | `/crew`, `/crew/history` | Current job, map route, ETA, status buttons |
| Hospital staff | Desktop/tablet | `/hospital`, `/hospital/incoming` | Beds, incoming ETA, prepare-to-receive |
| Admin | Desktop | `/admin/*` | Master data, analytics, routing health |
| Reporter (public) | Any browser | `/track/[token]` | Status + approximate ETA |

The reporter has no login and no account. The token is the whole authorization.

---

## 2. Dispatcher interface

### 2.1 Live map — `/dispatcher`

- Incidents, ambulances, hospitals as in V1.
- Ambulance markers show freshness: fresh GPS positions are used directly; stale or missing GPS uses a visibly labelled home-zone approximation.
- Coverage note if routing is degraded.
- Selecting an incident opens its detail.

### 2.2 Incident detail — `/dispatcher/incidents/[id]`

| Area | Content |
|---|---|
| Incident | Location, type, severity, status, zone |
| Candidate list | Ranked by road time; shows ETA, road distance, straight-line distance, freshness/accuracy, `rank_source` |
| Hospital list | Top-5 shortlist with road ETA and beds |
| Actions | Dispatch, cancel |
| Route preview | Optional map polyline for the top candidate |
| Timeline | V1 audit timeline |
| Tracking link | “Share reporter link” button (copies URL, shows expiry) |

Design rules:

- Always show whether ranking is **road** or **fallback**; never hide degraded mode.
- Show freshness and position source explicitly so a home-zone approximation is not mistaken for live GPS.
- Keep one primary action (Dispatch).

---

## 3. Crew interface (mobile-first)

### 3.1 Principles

- One-handed use; large tap targets; high contrast; minimal chrome.
- Works on a phone browser; requires HTTPS for GPS.
- Shows only what the crew needs in the next 30 seconds.

### 3.2 Home — `/crew`

| Block | Content |
|---|---|
| GPS status | “Location sharing on/off”, accuracy, last ping age, enable/retry button |
| Current job | Incident type/severity, text address/coordinates, status badge |
| Map | Live position, route to current target, ETA |
| Actions | On Scene, Transporting, Arrived (large buttons, disabled until valid) |
| Destination | Hospital name and ETA once transporting |
| Availability | Available ↔ Out of Service (only with no active assignment) |

### 3.3 Behaviour

- On first load, prompt for GPS; if denied, show manual coordinates fallback.
- Start `watchPosition` while on duty; stop on out-of-service/logout.
- Show a visible “sharing location” indicator whenever broadcasting.
- If the ping becomes stale, show a warning and a retry.
- Buttons follow the server state machine; invalid transitions are not offered.
- Route target switches from scene to hospital at `transporting`.

### 3.4 History — `/crew/history`

- Past assignments with timestamps and outcomes, as V1 plus road/ETA figures.

---

## 4. Hospital interface

### 4.1 Bed management — `/hospital`

- Department bed counts, editable, with V1 bounds and own-hospital enforcement.
- Unchanged from V1 except visual consistency.

### 4.2 Incoming — `/hospital/incoming`

| Column | Content |
|---|---|
| Incident | Type, severity, status |
| Ambulance | Registration, status |
| ETA | Live countdown/estimate, road distance |
| Routing | Degraded badge if applicable |
| Readiness | “Prepare to receive” button; shows prepared time once acknowledged |
| Action | Confirm arrival (only when `arrived`) |

Rules:

- ETA refreshes by polling.
- “Prepare to receive” is advisory and idempotent; it does not change assignment status.
- Confirm arrival keeps the V1 behaviour: completes assignment, releases reservation, keeps bed consumed.

---

## 5. Admin interface

Adds a **Routing health** panel:

- Routing enabled/disabled.
- Graph loaded, edge/vertex counts, import time.
- Degraded-state indicator.
- Link to the operational runbook in [08-operations.md](08-operations.md).

All V1 admin screens (users, ambulances, hospitals, departments, zones, incident types, analytics, audit) are retained.

---

## 6. Reporter interface (public)

### 6.1 Entry

- URL `/track/<token>`.
- No login, no cookie, no CSRF.
- Invalid/expired token shows a neutral “link not found” page.

### 6.2 Content

| State | Message | ETA |
|---|---|---|
| `reported` | “Report received. Finding an ambulance.” | — |
| `dispatched` | “An ambulance has been assigned.” | To scene |
| `on_scene` (`in_progress`) | “Help has arrived.” | — |
| `transporting` | “Patient is on the way to hospital.” | To hospital |
| `closed` | “This incident is closed.” | — |
| `cancelled` | “This incident was cancelled.” | — |

Rules:

- No crew names, phones, ids, hospital names, or precise coordinates.
- Approximate ETA only (“about 6 minutes”).
- Auto-refresh by polling; a manual refresh is always available.
- Clear “this is an estimate” disclaimer.

---

## 7. Cross-cutting UI rules

| Rule | Requirement |
|---|---|
| Degraded mode | Visible badge on dispatcher, crew, hospital, reporter |
| Freshness | Dispatcher sees position age and whether a home-zone approximation is used |
| Loading/empty/error | Every data view has all four states, as V1 design system |
| Accessibility | Contrast and touch-target sizing for mobile crew |
| Security | Never place the JWT in JavaScript; reporter page has no JWT |
| Privacy | Reporter projection is minimal; hospital sees only operational data |

## 8. Screen inventory (V2)

| Role | New/changed screens |
|---|---|
| Dispatcher | Incident detail (ranked with ETA + tracking link), map freshness |
| Crew | Mobile home (GPS + map + route + ETA), history |
| Hospital | Incoming (ETA + readiness) |
| Admin | Routing health |
| Public | `/track/[token]` |
