# 06 — Workflows and Status Rules

> Part of the [Version 1 documentation set](README.md). Describes implemented V1 behaviour.

## 1. End-to-end emergency response

1. **Report.** A dispatcher registers an incident with location, incident type, and severity 1–5. Status becomes `reported`. Trigger T8 assigns the zone from the point if the dispatcher did not pass one.
2. **Find.** The dispatcher opens the incident detail. The API returns ranked ambulance candidates (home zone first, then mutual aid) and ranked hospital recommendations.
3. **Dispatch.** The dispatcher triggers dispatch. In one transaction the system locks the incident, claims the best lockable ambulance, claims a bed at the best hospital, creates the assignment and reservation, and sets ambulance and incident status to `dispatched`.
4. **Notify (pull, not push).** The crew page polls its assignment; the hospital incoming page polls open assignments. There are no push notifications.
5. **On scene.** Crew sends `on_scene`. Trigger T7 stamps `on_scene_at`; T3 logs the change; ambulance and incident statuses update.
6. **Transport.** Crew sends `transporting`. Trigger T7 stamps `transporting_at`; T3 logs; ambulance status updates.
7. **Arrive.** Crew sends `arrived`. Trigger T7 stamps `arrived_at`; the ambulance stays `transporting` until hospital confirmation; the incident is already `in_progress`.
8. **Confirm arrival.** Hospital staff confirm. The assignment becomes `completed`, the reservation becomes `released`, the ambulance becomes `available` if it has no other active assignment, and the incident becomes `closed`.
9. **Review.** Every status transition is in `status_log`; timestamps feed analytics.

## 2. Status machines

### 2.1 Incident

```mermaid
stateDiagram-v2
    [*] --> reported
    reported --> dispatched : dispatch_ambulance
    reported --> cancelled : cancel_incident
    dispatched --> in_progress : crew status update
    dispatched --> cancelled : cancel_incident
    in_progress --> in_progress : crew status update
    in_progress --> closed : confirm_patient_arrival
    in_progress --> cancelled : cancel_incident
    closed --> [*]
    cancelled --> [*]
```

Notes:

- `closed` and `cancelled` are terminal; trigger T9 blocks leaving them.
- `in_progress` is set by any crew status update (`on_scene`, `transporting`, or `arrived`) and remains until closure/cancellation.
- Cancellation is allowed while the incident is `reported`, `dispatched`, or `in_progress`.

### 2.2 Ambulance

```mermaid
stateDiagram-v2
    [*] --> out_of_service
    out_of_service --> available : crew toggle (requires last_location)
    available --> out_of_service : crew toggle (no active assignment)
    available --> dispatched : dispatch_ambulance
    dispatched --> on_scene : crew on_scene
    on_scene --> transporting : crew transporting
    transporting --> transporting : crew arrived (stays transporting)
    transporting --> available : hospital confirm / cancellation
    dispatched --> available : cancellation
    on_scene --> available : cancellation
```

Notes:

- An ambulance has no `returning` state in V1.
- Completion or cancellation sets the ambulance back to `available` if no other active assignment exists.
- The ambulance does not move to a hospital or back to its home zone. Its `last_location` remains whatever it last reported.
- `out_of_service` does not require a position; `available` does.

### 2.3 Assignment

```mermaid
stateDiagram-v2
    [*] --> dispatched
    dispatched --> on_scene : crew
    on_scene --> transporting : crew
    transporting --> arrived : crew
    arrived --> completed : hospital confirm
    dispatched --> cancelled : cancel_incident
    on_scene --> cancelled : cancel_incident
    transporting --> cancelled : cancel_incident
    arrived --> cancelled : cancel_incident
    completed --> [*]
    cancelled --> [*]
```

Trigger T7 enforces exactly these transitions. Any other transition raises `SR003`.

### 2.4 Bed reservation

```mermaid
stateDiagram-v2
    [*] --> reserved : dispatch
    reserved --> released : hospital confirm arrival
    reserved --> cancelled : cancel_incident
    released --> [*]
    cancelled --> [*]
```

## 3. Dispatch transaction (step by step)

`dispatch_ambulance(p_incident_id, p_dispatcher_id)`:

1. Verify the actor is an active dispatcher.
2. `SELECT ... FOR UPDATE` the incident.
   - Not found → `SR006`.
   - Status not `reported` → `SR004`.
   - Already has an active assignment → `SR004`.
3. Iterate `find_nearest_ambulances(incident, 20, 3)`:
   - For each candidate, `SELECT ... FOR UPDATE SKIP LOCKED` where `status = 'available'`.
   - First lockable row wins.
   - None → `SR001`.
4. Iterate `recommend_hospitals(incident, 10, 0.7, 0.3)`:
   - `UPDATE hospital_department SET available_beds = available_beds - 1 WHERE ... AND available_beds > 0`.
   - First successful decrement wins.
   - None → `SR002`.
5. Insert the assignment (`dispatched`) and the bed reservation (`reserved`).
6. Set ambulance status `dispatched`.
7. Set incident status `dispatched`.
8. Return the assignment, ambulance, and hospital details.
9. Triggers T1/T2/T3 write audit rows; all inside one transaction.

If any step fails, the whole transaction rolls back: no partial assignment, no partial bed decrement.

## 4. Cancellation flow

`cancel_incident(incident_id, user_id, reason)`:

1. Verify the actor is an active dispatcher.
2. Lock the incident.
   - Already `closed`/`cancelled` → `SR004`.
3. Find an active assignment and lock it.
4. If found:
   - Set assignment `cancelled`.
   - Find its `reserved` reservation and lock it.
   - Set reservation `cancelled`, `released_at = now()`.
   - Return the bed: `available_beds = LEAST(available_beds + 1, total_beds)`.
   - Set the ambulance `available` if no other active assignment exists.
5. Set the incident `cancelled`, `closed_at = now()`.
6. Triggers write audit rows.

`p_reason` is accepted for API compatibility, but `status_log` has no reason column in V1; the transition itself is the audit record.

Cancellation is the only operation that automatically returns a bed.

## 5. Bed lifecycle

| Event | Bed count | Reservation |
|---|---|---|
| Dispatch | −1 atomically | `reserved` |
| Hospital arrival confirmation | unchanged | `released` |
| Cancellation | +1 (capped) | `cancelled` |
| Staff discharge / manual edit | staff raise `available_beds` | unchanged |

This is a common source of confusion. "Released" closes the reservation record; it does not put the bed back. Only cancellation returns the bed automatically. Staff manage the post-arrival bed count through `/hospital/departments/<dept_id>/beds`.

## 6. Concurrent dispatch

Scenario: two dispatchers dispatch different incidents at the same instant and both rank the same ambulance first.

1. Transaction A locks the ambulance row with `FOR UPDATE SKIP LOCKED`.
2. Transaction B skips that locked row and claims the next-ranked available ambulance.
3. If both somehow targeted the same ambulance, `uq_assignment_one_active_per_ambulance` rejects the second active assignment.
4. If both targeted the same incident, `uq_assignment_one_active_per_incident` rejects the second.
5. If both targeted the same last bed, the conditional `UPDATE ... WHERE available_beds > 0` lets only one succeed.

Verified result: exactly one winner, one `SR004`, one active assignment, zero double-bookings. The manual two-session test produced `SUCCESS` and `CONFLICT (SR004)`.

Lock order is incident → ambulance → hospital department to avoid deadlocks. Flask retries once on serialization failure/deadlock and then returns `503 TRY_AGAIN`.

## 7. No ambulance available

1. Home-zone search returns nothing.
2. Recursive mutual aid expands to neighbours, then neighbours of neighbours, up to depth 3.
3. If still nothing, dispatch raises `SR001` / `NO_AMBULANCE_AVAILABLE`.
4. The incident stays `reported`; the dispatcher can retry after a vehicle becomes available.

## 8. No suitable hospital

1. No active hospital has the incident type's required department with `available_beds > 0`.
2. Dispatch raises `SR002` / `NO_SUITABLE_HOSPITAL`.
3. The incident stays `reported`; the dispatcher can retry after bed counts change.

> V1 has no "manual hospital override" endpoint. The original PRD suggested a dispatcher could pick a hospital manually; the implemented API always uses `recommend_hospitals`.

## 9. Crew workflow

### 9.1 Finding the assignment

`GET /api/crew/assignment` returns the crew user's ambulance's active assignment. The page polls this endpoint; there is no notification.

### 9.2 Updating status

`POST /api/assignments/<id>/status` with `on_scene`, `transporting`, or `arrived`. The function:

- verifies the crew user belongs to the assignment's ambulance;
- verifies the transition;
- updates the assignment;
- updates ambulance status for `on_scene` and `transporting`;
- leaves ambulance status `transporting` on `arrived`;
- sets incident `in_progress`.

### 9.3 Location

`PATCH /api/crew/ambulance/location` with `lat` and `lon`:

- verifies crew ownership;
- validates coordinates;
- writes `last_location` and `last_ping_at`.

There is no automatic movement, no browser GPS, and no background tracking in V1.

### 9.4 Availability

`PUT /api/crew/ambulance/availability` with `available` or `out_of_service`:

- only allowed with no active assignment;
- becoming available requires a non-null `last_location`;
- the function updates only the ambulance status.

## 10. Hospital workflow

1. `GET /api/hospital/departments` lists own hospital departments and bed counts.
2. `PUT /api/hospital/departments/<dept_id>/beds` updates total/available counts, with own-hospital enforcement and bounds validation.
3. `GET /api/hospital/incoming` lists open assignments to the hospital.
4. `POST /api/assignments/<id>/confirm-arrival` completes the assignment, releases the reservation, frees the ambulance, and closes the incident.
5. `GET /api/hospital/reservations` shows reservation history.

## 11. Analytics and audit workflow

- Every incident insert, and every incident/ambulance/assignment status change, is written to `status_log` by triggers.
- `status_log` is append-only: T5 blocks UPDATE and DELETE.
- `incident_timeline(incident_id)` rebuilds an incident's history from `status_log` alone.
- The admin analytics endpoints read views/functions created in migration 009.

Response time is defined as `assignment.on_scene_at − incident.reported_at`.

## 12. Timestamp reference

| Timestamp | Set by | Meaning |
|---|---|---|
| `incident.reported_at` | Default `now()` on insert | When the incident was registered |
| `incident.closed_at` | Cancellation or hospital confirmation | When the incident reached a terminal state |
| `assignment.dispatched_at` | Default `now()` on insert | When dispatch succeeded |
| `assignment.on_scene_at` | Trigger T7 | When crew marked on scene |
| `assignment.transporting_at` | Trigger T7 | When crew started transport |
| `assignment.arrived_at` | Trigger T7 | When crew reached the hospital |
| `assignment.released_at` | Trigger T7 (`completed`/`cancelled`) | When the assignment closed |
| `bed_reservation.reserved_at` | Default `now()` | When the bed was claimed |
| `bed_reservation.released_at` | Arrival confirmation or cancellation | When the reservation closed |
| `ambulance.last_ping_at` | `update_ambulance_location` | Last manual position report |
| `status_log.changed_at` | Default `now()` | Audit entry time |
