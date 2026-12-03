# ER diagram guide

The authoritative draw.io export of the SmartRescue entity-relationship model is [`documents/ERD.html`](../documents/ERD.html). The corrected V1 schema description is in [`docs/v1/04-database.md`](v1/04-database.md).

## Opening the diagram

1. From the repository root, open `documents/ERD.html` in any modern browser:
   - **Windows:** double-click the file (it opens in your default browser), or right-click → **Open with** → Chrome/Edge/Firefox.
   - **macOS / Linux / WSL:** `xdg-open documents/ERD.html` (or drag the file onto a browser window).
2. The page embeds a draw.io viewer/editor. If the diagram does not render from `file://`, use the offline draw.io desktop app or <https://app.diagrams.net/> and choose **File → Open From → Device** to select `documents/ERD.html`.
3. No server or build step is required; the file is self-contained and can be viewed offline.

> A PNG export (`docs/er-diagram.png`) is **optional** — useful for README rendering or slide decks — but is not required to understand or maintain the model. The HTML/draw.io source is the canonical diagram.

## Mermaid overview of core tables

This condensed view matches `documents/Architecture.md` §4.1; the HTML export is the detailed source. `STATUS_LOG` uses a polymorphic reference (`entity_type` + `entity_id`), so it has no declarative foreign key — trigger T4 validates it.

```mermaid
erDiagram
    ZONE ||--o{ ZONE : "parent_of"
    ZONE ||--o{ ZONE_NEIGHBOUR : "neighbour_of"
    ZONE ||--o{ INCIDENT : "occurs_in"
    ZONE ||--o{ AMBULANCE : "home_zone"
    AMBULANCE_TYPE ||--o{ AMBULANCE : "is_of_type"
    AMBULANCE_TYPE ||--o{ INCIDENT_TYPE : "min_ambulance_type"
    DEPARTMENT ||--o{ INCIDENT_TYPE : "requires"
    INCIDENT_TYPE ||--o{ INCIDENT : "classified_as"
    HOSPITAL ||--o{ HOSPITAL_DEPARTMENT : "has_dept"
    DEPARTMENT ||--o{ HOSPITAL_DEPARTMENT : "has_dept"
    INCIDENT ||--o{ ASSIGNMENT : "has"
    AMBULANCE ||--o{ ASSIGNMENT : "performs"
    HOSPITAL ||--o{ ASSIGNMENT : "delivers_to"
    ASSIGNMENT ||--o| BED_RESERVATION : "reserves"
    HOSPITAL_DEPARTMENT ||--o{ BED_RESERVATION : "from"
    APP_USER ||--o{ INCIDENT : "reported_by"
    APP_USER ||--o{ ASSIGNMENT : "assigned_by"
    APP_USER ||--o{ STATUS_LOG : "changed_by"
    HOSPITAL ||--o{ APP_USER : "works_at"
    AMBULANCE ||--o{ APP_USER : "crewed_by"
```

### Key entities in plain language

| Entity | Role in the model |
|---|---|
| `app_user` | Login accounts for the four roles; crew link via nullable `ambulance_id`, staff via nullable `hospital_id` |
| `zone`, `zone_neighbour` | Service areas (polygons) and symmetric adjacency used for mutual-aid search |
| `ambulance`, `ambulance_type` | Fleet, status and last known location; type level gates incident compatibility |
| `incident`, `incident_type` | Reported emergency with location, severity and required department/minimum ambulance type |
| `assignment` | Links one incident to one ambulance and destination hospital; carries the response timestamps |
| `hospital`, `hospital_department`, `bed_reservation` | Destination capacity and atomic bed reservation lifecycle |
| `status_log` | Append-only audit trail for incident/ambulance/assignment status changes |

The SQL DDL is in `database/migrations/002_reference_tables.sql` and `003_core_tables.sql`; normalisation notes are in `documents/Architecture.md` §4.3.
