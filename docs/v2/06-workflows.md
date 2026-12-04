# 06 — Workflows and Rules (V2 changes)

> Part of the [Version 2 documentation set](README.md). Target V2 workflows. V1 status machines and bed rules are unchanged unless stated.

## 1. End-to-end response with routing and GPS

1. **Report.** Dispatcher registers an incident. The backend generates a **tracking token** and stores its expiry policy. Trigger T8 assigns the zone as in V1.
2. **Rank ambulances.** The system filters available, type-suitable, **fresh (≤ 60 s)** ambulances, takes the **top 10 by straight-line GiST KNN**, computes **road travel time** for each, and orders by time.
3. **Rank hospitals.** The system filters hospitals with the required department and a free bed, takes the **top 5 by straight-line distance**, computes **road time from the incident**, and orders by time.
4. **Dispatch.** One transaction locks the incident, claims the best lockable ambulance, claims the best hospital bed, writes the assignment (with road distance/ETA/route) and reservation, and sets statuses.
5. **Notify (pull).** Crew poll their assignment and route; hospital staff poll incoming; the reporter polls the public page. No push.
6. **On scene.** Crew send `on_scene`; T7 stamps the time; T3 logs it.
7. **Transport.** Crew send `transporting`; the crew route target switches to the hospital; hospital ETA updates.
8. **Arrive.** Crew send `arrived`; the ambulance stays `transporting` until hospital confirmation.
9. **Prepare.** Hospital staff see the incoming ETA and can mark **prepare-to-receive**; crew and dispatcher see readiness.
10. **Confirm.** Hospital confirms arrival: assignment `completed`, reservation `released` (bed stays consumed), ambulance `available` if no other active assignment, incident `closed`, tracking expires after the retention window.
11. **Review.** `status_log` and analytics as in V1.

## 2. Ambulance dispatch decision (authoritative)

```text
IF routing available:
    shortlist = top 10 available and type-suitable, ordered by fresh GPS or home-zone fallback distance
    ranked    = shortlist ordered by pgRouting travel_time_s
    source    = 'road'
ELSE:
    ranked    = V1 order: zone depth, then straight-line distance
    source    = 'fallback'

FOR candidate IN ranked:
    try lock ambulance FOR UPDATE SKIP LOCKED WHERE status='available'
    first success wins
IF none: SR001
```

Properties:

- Severity still does **not** affect selection.
- Zones do **not** decide the primary order in road mode; they remain the mutual-aid boundary and the fallback order.
- Stale ambulances are never dispatched, even if they are closest.

## 3. Hospital dispatch decision (authoritative)

```text
candidates = active hospitals with required dept and available_beds > 0
shortlist  = top 5 by straight-line distance from the incident
IF routing available:
    ranked = shortlist ordered by road travel_time_s (incident -> hospital)
    then occupancy as tie-break
    source = 'road'
ELSE:
    ranked = V1 score (0.7 distance + 0.3 occupancy)
    source = 'fallback'

FOR hospital IN ranked:
    UPDATE hospital_department SET available_beds = available_beds - 1
      WHERE ... AND available_beds > 0
    first success wins
IF none: SR002
```

## 4. Crew GPS lifecycle

```mermaid
stateDiagram-v2
    [*] --> permission_pending
    permission_pending --> broadcasting : allow GPS
    permission_pending --> manual_only : deny GPS
    broadcasting --> broadcasting : watchPosition ping (≤ 60 s freshness)
    broadcasting --> paused : out_of_service / logout
    paused --> broadcasting : back on duty
    broadcasting --> manual_only : GPS lost
    manual_only --> broadcasting : GPS restored
```

| Event | Behaviour |
|---|---|
| Enable GPS | Browser permission prompt; on allow, start `watchPosition` |
| Ping | Send lat/lon/accuracy/source; server writes latest position + `last_ping_at` |
| Permission denied | Fall back to manual entry; `source='manual'` |
| Out of service / logout | Stop broadcasting |
| Stale (> 60 s) | Use the home-zone centre as an approximate dispatch position and label the fallback |
| History | Never stored |

The crew map target is the scene until `on_scene`, then the hospital from `transporting`.

## 5. Reporter tracking lifecycle

```mermaid
stateDiagram-v2
    [*] --> link_issued : incident registered
    link_issued --> live : reporter opens link
    live --> live : polls status + ETA
    live --> expired : incident closed/cancelled + TTL
    expired --> [*]
    link_issued --> invalid : unknown/expired token
```

| Stage | Reporter sees |
|---|---|
| `reported` | “Report received”; no ambulance yet |
| `dispatched` | Ambulance assigned; ETA to scene |
| `in_progress` (`on_scene`) | “Help has arrived” |
| `transporting` | “Patient en route to hospital”; ETA to hospital |
| `closed` | “Incident closed” until expiry |
| `cancelled` | “Incident cancelled” until expiry |

The reporter never sees crew identity, phone numbers, hospital names, or precise coordinates.

## 6. Hospital readiness lifecycle

```mermaid
stateDiagram-v2
    [*] --> incoming : assignment dispatched
    incoming --> ready : staff mark prepare-to-receive
    incoming --> incoming : ETA updates
    ready --> incoming : readiness can be cleared if plans change
    incoming --> confirmed : staff confirm arrival
    ready --> confirmed : staff confirm arrival
    confirmed --> [*]
```

- Readiness is per assignment.
- It does not change assignment status, reserve anything extra, or alter the bed lifecycle.
- It is advisory coordination data shown to crew and dispatcher.

## 7. Returning ambulances

V2 keeps V1 status semantics but changes the meaning of position:

- On completion/cancellation the ambulance becomes `available` if it has no other active assignment.
- It stays at its **live GPS position**; there is no return-to-base step.
- It is immediately dispatchable, provided its position is fresh.
- It does not move to a hospital or home zone automatically.

## 8. Routing fallback behaviour

| Trigger | Result |
|---|---|
| pgRouting extension missing | Degraded mode |
| Graph not imported | Degraded mode |
| Point cannot be snapped | That candidate is skipped; if all fail, degraded |
| No path between points | Candidate skipped / degraded |
| Routing disabled by config | Degraded mode if fallback allowed, else `ROUTING_DISABLED` |

Degraded responses always mark `rank_source: "fallback"` and `degraded: true` so the UI can warn.

## 9. Re-dispatch

V1 has no dedicated re-dispatch endpoint. V2 keeps that: cancel the incident, then dispatch again. Cancellation returns the bed and frees the ambulance exactly as V1.

## 10. Status machines (unchanged)

V1 state machines remain authoritative:

- Incident: `reported → dispatched → in_progress → closed`, plus `cancelled`.
- Ambulance: `out_of_service ↔ available`, `available → dispatched → on_scene → transporting → available`.
- Assignment: `dispatched → on_scene → transporting → arrived → completed`, plus `cancelled`.
- Reservation: `reserved → released | cancelled`.

Trigger T7 still enforces assignment transitions and stamps timestamps; T9 still blocks leaving terminal incident states.

## 11. Timestamps (additions)

| Timestamp | Set by | Meaning |
|---|---|---|
| `ambulance.last_ping_at` | GPS/manual ping | Freshness anchor |
| `assignment.road_distance_m` | Dispatch | Ambulance → scene road distance |
| `assignment.dispatch_eta_seconds` | Dispatch | Ambulance → scene road ETA |
| `assignment.hospital_road_distance_m` | Dispatch | Incident → hospital road distance |
| `assignment.hospital_eta_seconds` | Dispatch | Incident → hospital road ETA |
| `assignment.hospital_prepared_at` | Readiness action | Hospital acknowledged readiness |
| `incident.tracking_expires_at` | Terminal transition | When the public link stops working |

Live ETA is recomputed from current position and is **not** written to these columns.
