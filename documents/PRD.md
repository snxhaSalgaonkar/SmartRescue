# PRD: SmartRescue

**Emergency Ambulance Dispatch and Hospital Coordination System**

| | |
|---|---|
| **Document** | Product Requirements Document |
| **Version** | 1.0 |
| **Status** | Implemented (Version 1) — historical requirements record |
| **Team** | Dhanshri Sarkate (24B-CO-502), Siya Satya Sinai Kolwalkar (24B-CO-065), Sneha Gangaram Salgaonkar (24B-CO-067) |
| **Companion docs** | Architecture.md, design.md, memory.md. `rules.md` and `phases.md` were referenced originally but were never supplied. |

> **Version 1 record:** this PRD is kept as the original requirements document. The corrected description of what V1 actually implements is in [`docs/v1/`](../docs/v1/README.md). Where this file and the implementation differ, the implementation and the V1 set win.

---

## 1. Overview

SmartRescue is a full-stack web application that coordinates emergency medical response for an organisation that runs a city or district ambulance fleet and works with partner hospitals. It connects three parties in one shared system: the person who reports an emergency (via a dispatcher), the ambulance that responds, and the hospital that receives the patient.

The application has four role-based interfaces (Admin, Dispatcher, Crew, Hospital Staff) and a live map. Its core is a **PostgreSQL + PostGIS database**: the schema, constraints, spatial indexes, stored functions, triggers, locking and analytical queries solve the main problems. The Flask API and Next.js frontend are deliberately thin layers on top.

## 2. Problem Statement

Manual dispatching (phone calls, paper logs, disconnected spreadsheets) causes four recurring problems:

| # | Problem | Consequence |
|---|---|---|
| P1 | No fast way to find the nearest available ambulance | Slower response, especially under time pressure |
| P2 | Ambulances sent to unsuitable hospitals | Patient routed to a hospital with no free beds or no relevant department, forcing a second transfer |
| P3 | Double-booking of ambulances | Two dispatchers assign the same ambulance to two incidents at once |
| P4 | No usable performance history | Response times, slow zones and station needs cannot be measured |

## 3. Goals and Success Metrics

### 3.1 Goals

| ID | Goal | Addresses |
|---|---|---|
| G1 | Find the nearest available, suitable ambulance in a single indexed query | P1 |
| G2 | Recommend a hospital that can actually take the patient (distance + required department + free beds) | P2 |
| G3 | Guarantee conflict-free ambulance and bed allocation under concurrent access | P3 |
| G4 | Keep a complete, automatic audit trail of every status change | P4 |
| G5 | Provide operational analytics using advanced SQL | P4 |
| G6 | Deliver a normalised (3NF) spatial schema with no redundancy | All |

### 3.2 Success metrics (measurable)

| ID | Metric | Target | How verified |
|---|---|---|---|
| M1 | Nearest-ambulance query uses the GiST index | `EXPLAIN ANALYZE` shows an index scan, not a sequential scan | Benchmark on seeded data |
| M2 | Speed-up from spatial index | Measurable reduction in execution time versus no index; results tabulated in the report | Benchmark with and without index |
| M3 | Double-bookings under concurrency | Zero, across N parallel dispatch attempts on the same ambulance | Two-session and scripted concurrency tests |
| M4 | Audit coverage | 100% of status transitions (incident, ambulance, assignment) appear in `StatusLog` | Trigger tests |
| M5 | Incident timeline reconstruction | Any incident's full timeline can be rebuilt from `StatusLog` alone | Sample query on seeded incident |
| M6 | Dataset size for benchmarking | At least 50,000 incidents, 500 ambulances, 30 hospitals | Seed script row counts |
| M7 | Role enforcement | Every endpoint rejects users whose role is not permitted | API test cases |

## 4. Target Users and Roles

| Role | Who they are | Primary goal |
|---|---|---|
| **Admin** | System owner at the EMS organisation | Manage users and master data, monitor performance, review audit history |
| **Dispatcher** | Dispatch-centre operator | Get the nearest suitable ambulance to an incident as fast as possible, with a hospital recommendation |
| **Crew (Responder)** | Ambulance driver or paramedic | See the assigned incident and report progress with minimal effort |
| **Hospital Staff** | Bed manager or reception at a partner hospital | Keep bed availability accurate and see incoming ambulances |

Each user has exactly one role. Users see and do only what their role permits.

## 5. Features

Priority tags: **Must** = needed for a working project, **Should** = expected for a complete project, **Could** = nice to have if time allows.

### 5.1 Authentication and access (all roles)

| ID | Feature | Priority |
|---|---|---|
| F-A1 | Log in with email and password (passwords stored hashed) | Must |
| F-A2 | Session or token-based authentication with logout | Must |
| F-A3 | Role-based access control on every API endpoint and frontend route | Must |
| F-A4 | Redirect each user to their role's home screen after login | Must |

### 5.2 Dispatcher

| ID | Feature | Priority |
|---|---|---|
| F-D1 | Register a new incident: location (map click or coordinates), incident type, severity (1 to 5) | Must |
| F-D2 | System auto-assigns the incident's zone from its location (dispatcher may override) | Should |
| F-D3 | View a ranked list of the nearest available ambulances whose type meets the incident type's minimum | Must |
| F-D4 | Trigger the dispatch operation: locks and assigns an ambulance in one transaction and recommends a hospital | Must |
| F-D5 | View a ranked hospital recommendation (distance, required department, free beds) with the score breakdown | Must |
| F-D6 | Mutual aid: if the home zone has no available ambulance, the search expands to neighbouring zones recursively | Must |
| F-D7 | Live map of active incidents, ambulances and hospitals with status-coloured markers | Must |
| F-D8 | List of all active incidents with their current status | Must |
| F-D9 | Cancel or close an incident (logged in audit trail) | Should |
| F-D10 | Re-dispatch if an ambulance becomes unavailable (for example, Out of Service) | Could |

### 5.3 Ambulance Crew

| ID | Feature | Priority |
|---|---|---|
| F-C1 | View current assignment: incident details, location on map, recommended hospital | Must |
| F-C2 | Update status: On Scene, Transporting, Arrived at Hospital | Must |
| F-C3 | Each status change stamps the matching assignment timestamp and is logged automatically by a trigger | Must |
| F-C4 | Update own ambulance's last known location (manual entry or simulated; no GPS hardware) | Should |
| F-C5 | Mark ambulance Available again after completing an assignment | Must |
| F-C6 | View history of own past assignments | Could |

### 5.4 Hospital Staff

| ID | Feature | Priority |
|---|---|---|
| F-H1 | View and update department-level bed counts (total and available) for their own hospital | Must |
| F-H2 | View ambulances currently en route to their hospital with incident type and severity | Must |
| F-H3 | Confirm patient arrival; this releases the bed reservation if no longer needed | Must |
| F-H4 | Atomic bed reservation when an ambulance is dispatched towards the hospital, so beds cannot be overbooked | Must |
| F-H5 | View reservations (active and released) for their hospital | Should |

### 5.5 Admin

| ID | Feature | Priority |
|---|---|---|
| F-M1 | Create, edit and deactivate user accounts for all roles | Must |
| F-M2 | Create and edit ambulances (type, registration, home zone, assigned crew) | Must |
| F-M3 | Create and edit hospitals and departments, and set which departments each hospital has | Must |
| F-M4 | Manage zones, including parent zone and neighbouring zones | Should |
| F-M5 | Analytics dashboard: response-time percentiles by zone and hour | Must |
| F-M6 | Analytics dashboard: hospital load ranking | Must |
| F-M7 | Analytics dashboard: incident hotspot detection (spatial clustering) | Must |
| F-M8 | Audit log viewer: filter by incident, ambulance, assignment, user or date range | Must |
| F-M9 | Manage incident types and their required department and minimum ambulance type | Should |

## 6. Role-Access Matrix

C = create, R = read/view, U = update, D = delete/deactivate, `own` = only records tied to the user (own ambulance, own hospital), `–` = no access.

| Resource / action | Admin | Dispatcher | Crew | Hospital Staff |
|---|---|---|---|---|
| Users | C R U D | – | R own | R own |
| Zones | C R U D | R | R | R |
| Ambulance types | C R U D | R | R | R |
| Ambulances | C R U D | R | R own, U own status and location | R |
| Hospitals | C R U D | R | R | R own, U own |
| Departments and hospital bed counts | C R U D | R | R | R, U own hospital |
| Incident types | C R U D | R | R | R |
| Incidents | R | C R U | R own assignment's incident | R incoming only |
| Dispatch (create assignment) | – | C | – | – |
| Assignments | R | R | R own, U own status | R incoming only |
| Bed reservations | R | R | – | R own hospital, U own hospital |
| Status log (audit) | R | R (own incidents) | – | – |
| Analytics dashboards | R | – | – | – |

Access control is enforced in the API on every endpoint, and each role check is validated against the `User.Role` column. Frontend routes are hidden or redirected by role, but the API is the real enforcement point.

## 7. Business Rules

| ID | Rule | Enforced by |
|---|---|---|
| BR1 | An ambulance can have at most one active assignment at a time | Partial unique index on `Assignment(AmbulanceID)` where status is active, plus `FOR UPDATE SKIP LOCKED` in the dispatch function |
| BR2 | An assignment references exactly one incident, one ambulance and one hospital | NOT NULL foreign keys |
| BR3 | `AvailableBeds` must never exceed `TotalBeds` and never go below 0 | CHECK constraint on `HospitalDepartment` |
| BR4 | The assigned ambulance's type level must be at least the incident type's minimum ambulance type level | Checked inside the dispatch function using `AmbulanceType.Level` |
| BR5 | The recommended hospital must have the incident type's required department with at least one free bed | Hospital ranking function filters on this |
| BR6 | Only ambulances with status Available can be dispatched | Dispatch function filter and row lock |
| BR7 | Every status change of an incident, ambulance or assignment is written to `StatusLog` | AFTER UPDATE triggers |
| BR8 | `StatusLog.EntityID` must refer to an existing row of the table named in `EntityType` | Trigger validation (polymorphic reference) |
| BR9 | A zone may have at most one parent zone and any number of neighbour zones | `ParentZoneID` foreign key and `ZoneNeighbour` table |
| BR10 | Mutual aid searches neighbouring zones only when the home zone has no suitable available ambulance | Recursive CTE in the search function |
| BR11 | Status values, roles and entity types are restricted to their allowed values | CHECK constraints |
| BR12 | A bed is reserved atomically inside dispatch; arrival confirmation releases the reservation record but keeps the bed consumed, while cancellation returns the bed | Bed claim inside `dispatch_ambulance`, status on `BedReservation` (implemented V1) |
| BR13 | Email and vehicle registration number are unique | UNIQUE constraints |
| BR14 | Valid status progressions: Assignment Dispatched → On Scene → Transporting → Arrived → Completed; no skipping or going backwards | Trigger validation |

## 8. Key User Flows

### 8.1 End-to-end emergency response

1. **Report.** Dispatcher registers an incident (location, type, severity). Status = Reported.
2. **Find.** System lists the nearest available, suitable ambulances. If none exist in the home zone, the search expands to neighbouring zones.
3. **Dispatch.** Dispatcher confirms. In one transaction the system locks the chosen ambulance, creates the assignment, recommends a hospital, reserves a bed, and sets the ambulance to Dispatched and the incident to Dispatched.
4. **Notify.** The Crew screen shows the new assignment. The Hospital screen shows an inbound ambulance.
5. **On scene.** Crew taps On Scene. Timestamp is recorded and the change is logged.
6. **Transport.** Crew taps Transporting. Timestamp is recorded and the change is logged.
7. **Arrive.** Crew taps Arrived. Hospital Staff confirm patient arrival.
8. **Release.** The bed reservation is released (or converted into an occupied bed, as decided in Architecture.md), the assignment is Completed, the ambulance returns to Available and the incident is Closed.
9. **Review.** Every step is visible in the audit log, and the timestamps feed the analytics.

### 8.2 Concurrent dispatch (no double-booking)

1. Dispatcher A and Dispatcher B dispatch for different incidents at the same instant, and both would pick the same nearest ambulance.
2. The first transaction locks the ambulance row.
3. The second transaction skips the locked row (`SKIP LOCKED`) and gets the next-nearest suitable ambulance.
4. Even if application code misbehaved, the partial unique index would reject a second active assignment for the same ambulance.

### 8.3 No ambulance available

1. The home zone search returns nothing.
2. The recursive search expands to neighbouring zones, then their neighbours, up to a defined depth limit.
3. If still nothing is found, the dispatcher sees a clear "no ambulance available" message, and the incident stays Reported.

### 8.4 No suitable hospital

1. No hospital has the required department with a free bed.
2. The dispatcher is told so and can pick a hospital manually, or retry after bed counts change.

## 9. Data Requirements

### 9.1 Entities

User, Zone, ZoneNeighbour, AmbulanceType, Ambulance, Hospital, Department, HospitalDepartment, IncidentType, Incident, Assignment, StatusLog, and **BedReservation** (new, see 9.2).

### 9.2 Resolved design decisions (changes to the original ER model)

The original synopsis and ER documents contained gaps and contradictions. These are resolved as follows, and this PRD supersedes the earlier documents.

| # | Issue found | Decision |
|---|---|---|
| D1 | `User` had no way to authenticate | Add `PasswordHash` to `User`; add `IsActive` flag |
| D2 | Hospital Staff "release the reserved bed record," but no reservation entity existed | Add a `BedReservation` table: `ReservationID`, `AssignmentID`, `HospitalID`, `DeptID`, `Status` (Reserved / Released / Cancelled), `ReservedAt`, `ReleasedAt` |
| D3 | Mutual aid depends on an ambulance's home zone, but `Ambulance` had no zone | Add `HomeZoneID` (FK to Zone) to `Ambulance` |
| D4 | Synopsis said GEOGRAPHY, entity document said GEOMETRY | Use **GEOGRAPHY(Point, 4326)** for all point locations (incident, ambulance, hospital), so distances are in metres. Zone boundaries use GEOMETRY(Polygon, 4326) or GEOGRAPHY, as decided in Architecture.md |
| D5 | The FD list contained `(AmbulanceID, Status) → AssignmentID` | Remove it from the functional dependencies. It is a conditional business rule (BR1), not an FD, and it is enforced by the partial unique index |
| D6 | The crew role had no link from user to ambulance | Add `CrewUserID` (FK to User) on `Ambulance`, or a `CrewMember` link table if several crew share a vehicle (decide in Architecture.md) |
| D7 | Hospital Staff had no link to a hospital | Add `HospitalID` (nullable FK to Hospital) on `User`, set only for Hospital Staff |
| D8 | `Incident` had no record of who reported or dispatched it | Add `ReportedBy` (FK to User) on `Incident`, and `AssignedBy` (FK to User) on `Assignment` |
| D9 | `Incident.Zone` could be derived from location | Keep it stored (explicit at registration, handles boundary cases); auto-fill it by `ST_Covers` and allow an override |

### 9.3 Reference rules

- Ambulance types: BLS (Level 1), ALS (Level 2), ICU (Level 3). A higher level can serve a lower-level need.
- Severity scale: 1 (minor) to 5 (critical).
- Status vocabularies:
  - Ambulance: Available, Dispatched, On Scene, Transporting, Out of Service
  - Incident: Reported, Dispatched, In Progress, Closed, Cancelled
  - Assignment: Dispatched, On Scene, Transporting, Arrived, Completed, Cancelled

## 10. Non-Functional Requirements

| Area | Requirement |
|---|---|
| **Correctness** | Business rules live in the database (constraints, functions, triggers), not only in application code |
| **Concurrency** | Dispatch and bed reservation are transactional and safe under parallel requests |
| **Performance** | Nearest-ambulance search uses the GiST index; benchmarked on 50k+ incidents and 500+ ambulances |
| **Auditability** | All status transitions logged by triggers; log is append-only for application users |
| **Security** | Passwords hashed (bcrypt or argon2), parameterised queries only, role check on every endpoint, no secrets in Git |
| **Usability** | Dispatcher can register an incident and dispatch in a few clicks; readable under pressure |
| **Responsiveness** | Responsive web UI for desktop and mobile browsers (crew will likely use phones) |
| **Reliability** | Clear, consistent error messages for no-ambulance, no-hospital, lock-conflict and validation failures |
| **Maintainability** | Numbered SQL migration files; schema changes recorded in Architecture.md and memory.md |
| **Portability** | Setup reproducible from the README (Docker Compose or documented local install) |

## 11. Analytics Requirements

| ID | Report | Question it answers | SQL techniques |
|---|---|---|---|
| AN1 | Response-time percentiles by zone and hour | Which zones and times of day are slow? | Window functions, `PERCENTILE_CONT`, `GROUP BY` |
| AN2 | Hospital load ranking | Which hospitals are most and least loaded? | Aggregation, `RANK()` |
| AN3 | Incident hotspots | Where do incidents cluster, to justify new stations? | `ST_ClusterDBSCAN` |
| AN4 | Incident timeline reconstruction | What happened to one incident, step by step? | Query over `StatusLog` ordered by `ChangedAt` |
| AN5 | Ambulance utilisation | How much time is each ambulance busy? | Window functions over `StatusLog` |

## 12. Scope

### 12.1 In scope

- Incident registration with location, type and severity
- Nearest suitable ambulance search with mutual aid
- Hospital recommendation (distance, department, free beds)
- Safe dispatch with locking, and atomic bed reservation
- Live status tracking with a complete audit history
- Hospital department and bed management
- Analytics reports (AN1 to AN5)
- Role-based login and access control for four roles
- Responsive web interface with a live map

### 12.2 Out of scope

| Excluded | Reason |
|---|---|
| Real GPS hardware integration | Locations are entered manually or simulated |
| Telephony or SMS notifications | Needs external telecom services; adds plumbing, not database concepts |
| Patient medical records | Privacy; only incident-level data (type, severity) is stored |
| Billing and payments | Adds gateway complexity without new database concepts |
| True road-distance routing | Needs a road dataset and routing engine (for example pgRouting); straight-line distance is used |
| Native mobile app | A responsive web interface is used instead |

## 13. Assumptions and Constraints

- "Nearest" means straight-line (geodesic) distance, not road distance. This is a documented simplification.
- Ambulance positions are manually entered or simulated by a script.
- Data is seeded and synthetic; no real patient or operational data is used.
- One organisation operates the whole system (single tenant).
- Stack is fixed: Next.js, Leaflet, Flask, Psycopg, PostgreSQL, PostGIS.
- Team of three, working in parallel on separate branches.

## 14. Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Schema changes after code is generated | Rework across DB, API and UI | Freeze the schema in Architecture.md before Phase 3; record every change in memory.md |
| Business logic leaking into Flask | Rules bypassed by other clients; marks lost on the database focus | Architecture.md's golden rule forbids it; code review checklist |
| Concurrency bugs hard to reproduce | False confidence in "no double-booking" | Scripted parallel tests plus the structural unique index |
| Benchmark not convincing on small data | Weak evidence for index benefit | Seed 50k+ incidents and 500+ ambulances; record `EXPLAIN ANALYZE` before and after |
| Scope creep | Unfinished project | Keep "Could" items last; out-of-scope list is binding |
| AI-generated code drifts from the design | Inconsistent codebase | One phase at a time, Architecture.md boundaries, memory.md read at the start of every session |

## 15. Acceptance Criteria (project is "done" when)

- [ ] All **Must** features in Section 5 work end to end for all four roles
- [ ] Schema is in 3NF with all constraints, indexes and the resolved decisions D1 to D9 applied
- [ ] Nearest-ambulance query shows an index scan, with before and after `EXPLAIN ANALYZE` results recorded
- [ ] Concurrency test proves zero double-bookings across parallel dispatches
- [ ] Triggers log every status change for incidents, ambulances and assignments
- [ ] Mutual-aid search works across at least two zone hops
- [ ] Analytics AN1 to AN3 return correct results on the seeded dataset
- [ ] Role-access matrix (Section 6) verified by tests
- [ ] README lets a new machine set up and run the system from scratch
- [ ] Final report and presentation reference real measured results

## 16. Glossary

| Term | Meaning |
|---|---|
| EMS | Emergency Medical Services |
| BLS / ALS / ICU | Basic Life Support / Advanced Life Support / Intensive Care ambulance classes |
| PostGIS | PostgreSQL extension for spatial data |
| GEOGRAPHY | PostGIS type storing positions on the Earth's surface; distances are in metres |
| GiST | Generalised Search Tree index, used for spatial queries |
| `FOR UPDATE SKIP LOCKED` | Row-locking clause that lets concurrent transactions skip rows already locked by another |
| Mutual aid | Borrowing an ambulance from a neighbouring zone when the home zone has none free |
| CTE | Common Table Expression; the recursive form is used for zone expansion |
| Audit log | The `StatusLog` table, written by triggers on every status change |
