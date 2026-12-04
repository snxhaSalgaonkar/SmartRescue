"""Role matrix, CSRF and end-to-end dispatch-flow tests against the seeded DB."""
from __future__ import annotations

import uuid
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
SEED_CONFIG = yaml.safe_load((ROOT / "database/seed/seed_config.yaml").read_text(encoding="utf-8"))
DEMO_PASSWORD = SEED_CONFIG["credentials"]["default_password"]
NEW_PASSWORD = "ApiTestPass123!"


def login(app, email: str, password: str = DEMO_PASSWORD):
    client = app.test_client()
    response = client.post("/api/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.get_json()
    return client, {"X-CSRF-TOKEN": response.get_json()["data"]["csrf_token"]}


def test_health_and_unauthenticated_access(client):
    assert client.get("/api/health").status_code == 200
    response = client.get("/api/auth/me")
    assert response.status_code == 401
    assert response.get_json()["error"]["code"] == "UNAUTHORIZED"


def test_public_tracking_unknown_token_and_rate_limit(app):
    app.config["PUBLIC_RATE_LIMIT_PER_MIN"] = 1
    client = app.test_client()
    token = "unknown-" + ("x" * 64)

    first = client.get(f"/api/public/track/{token}")
    assert first.status_code == 404
    assert first.get_json()["error"]["code"] == "TOKEN_INVALID"

    second = client.get(f"/api/public/track/{token}")
    assert second.status_code == 429
    assert second.get_json()["error"]["code"] == "RATE_LIMITED"


def test_admin_routing_health(app):
    admin, headers = login(app, "admin@smartrescue.local")
    response = admin.get("/api/routing/health", headers=headers)
    assert response.status_code == 200, response.get_json()
    data = response.get_json()["data"]
    for key in (
        "routing_enabled", "graph_loaded", "edge_count",
        "vertex_count", "imported_at", "degraded",
    ):
        assert key in data
    assert isinstance(data["routing_enabled"], bool)
    assert isinstance(data["graph_loaded"], bool)
    assert isinstance(data["degraded"], bool)


def test_role_matrix(app):
    crew, crew_headers = login(app, "crew1@smartrescue.local")
    staff, staff_headers = login(app, "staff1@smartrescue.local")
    dispatcher, dispatcher_headers = login(app, "dispatcher1@smartrescue.local")

    assert crew.post(
        "/api/incidents", headers=crew_headers,
        json={"lon": 77.5, "lat": 13.0, "incident_type_id": 1, "severity": 3},
    ).status_code == 403
    assert staff.get("/api/admin/users", headers=staff_headers).status_code == 403
    assert dispatcher.get("/api/admin/audit", headers=dispatcher_headers).status_code == 403
    assert crew.get("/api/hospital/incoming", headers=crew_headers).status_code == 403


def test_csrf_required_for_mutations(app):
    client = app.test_client()
    assert client.post(
        "/api/auth/login", json={"email": "admin@smartrescue.local", "password": DEMO_PASSWORD}
    ).status_code == 200
    assert client.post("/api/auth/logout").status_code == 401


def test_admin_analytics_and_master_lists(app):
    admin, headers = login(app, "admin@smartrescue.local")
    for path in (
        "/api/admin/users", "/api/admin/ambulances", "/api/admin/hospitals", "/api/admin/departments",
        "/api/admin/zones", "/api/admin/incident-types",
        "/api/admin/analytics/response-times", "/api/admin/analytics/hospital-load",
        "/api/admin/analytics/hotspots?days=30&eps_m=1000&min_points=3&utm_srid=32643",
        "/api/admin/analytics/utilisation", "/api/admin/audit",
    ):
        response = admin.get(path, headers=headers)
        assert response.status_code == 200, (path, response.get_json())
        assert isinstance(response.get_json()["data"], list), path


def test_incident_detail_read_sections(app):
    dispatcher, headers = login(app, "dispatcher1@smartrescue.local")
    active = dispatcher.get("/api/incidents?status=active", headers=headers)
    assert active.status_code == 200, active.get_json()
    assert active.get_json()["data"]
    incident_id = active.get_json()["data"][0]["incident_id"]

    paths = (
        f"/api/incidents/{incident_id}",
        f"/api/incidents/{incident_id}/ambulance-candidates",
        f"/api/incidents/{incident_id}/hospital-recommendations",
        f"/api/incidents/{incident_id}/timeline",
    )
    for path in paths:
        response = dispatcher.get(path, headers=headers)
        assert response.status_code == 200, (path, response.get_json())


def test_map_snapshot_contains_full_fleet(app):
    admin, headers = login(app, "admin@smartrescue.local")
    fleet = admin.get("/api/admin/ambulances", headers=headers)
    snapshot = admin.get("/api/map/snapshot", headers=headers)
    assert fleet.status_code == 200, fleet.get_json()
    assert snapshot.status_code == 200, snapshot.get_json()
    map_rows = snapshot.get_json()["data"]["ambulances"]
    fleet_rows = fleet.get_json()["data"]
    assert len(map_rows) == len(fleet_rows)
    sources = {row["position_source"] for row in map_rows}
    assert sources <= {"gps", "manual", "stale", "home_zone"}
    map_by_id = {row["ambulance_id"]: row for row in map_rows}
    for ambulance in fleet_rows:
        marker = map_by_id[ambulance["ambulance_id"]]
        if marker["position_source"] in {"gps", "manual", "stale"}:
            assert marker["lon"] == pytest.approx(ambulance["lon"])
            assert marker["lat"] == pytest.approx(ambulance["lat"])


def test_admin_can_patch_password_hash(app):
    admin, admin_headers = login(app, "admin@smartrescue.local")
    suffix = uuid.uuid4().hex[:10]
    email = f"patch-test-{suffix}@test.local"
    created = admin.post(
        "/api/admin/users", headers=admin_headers,
        json={"name": "Patch Test", "email": email, "role": "dispatcher", "password": NEW_PASSWORD},
    )
    assert created.status_code == 201, created.get_json()
    user_id = created.get_json()["data"]["user_id"]

    patched = admin.patch(
        f"/api/admin/users/{user_id}", headers=admin_headers,
        json={"password": "PatchedPass123!"},
    )
    assert patched.status_code == 200, patched.get_json()

    assert app.test_client().post(
        "/api/auth/login", json={"email": email, "password": NEW_PASSWORD}
    ).status_code == 401
    assert app.test_client().post(
        "/api/auth/login", json={"email": email, "password": "PatchedPass123!"}
    ).status_code == 200


def test_full_dispatch_flow(app):
    admin, admin_headers = login(app, "admin@smartrescue.local")
    dispatcher, dispatcher_headers = login(app, "dispatcher1@smartrescue.local")

    types = dispatcher.get("/api/reference/incident-types", headers=dispatcher_headers).get_json()["data"]
    chest_pain = next(t for t in types if t["name"] == "Chest pain")
    suffix = uuid.uuid4().hex[:10]
    # Unique far-away point so this test's ambulance is unambiguously nearest.
    seed_num = int(suffix, 16)
    lon = 77.90 + (seed_num % 10000) / 1_000_000
    lat = 13.20 + ((seed_num >> 16) % 10000) / 1_000_000

    ambulance_response = admin.post(
        "/api/admin/ambulances", headers=admin_headers,
        json={
            "reg_no": f"TEST-{suffix}",
            "ambulance_type_id": 1,
            "home_zone_id": 1,
            "status": "available",
            "lon": lon,
            "lat": lat,
        },
    )
    assert ambulance_response.status_code == 201, ambulance_response.get_json()
    ambulance_id = ambulance_response.get_json()["data"]["ambulance_id"]

    crew_email = f"api-crew-{suffix}@test.local"
    crew_user = admin.post(
        "/api/admin/users", headers=admin_headers,
        json={
            "name": "API Test Crew", "email": crew_email,
            "role": "crew", "password": NEW_PASSWORD, "ambulance_id": ambulance_id,
        },
    )
    assert crew_user.status_code == 201, crew_user.get_json()

    incident_response = dispatcher.post(
        "/api/incidents", headers=dispatcher_headers,
        json={
            "lon": lon, "lat": lat, "incident_type_id": chest_pain["incident_type_id"],
            "severity": 3, "zone_id": 1,
        },
    )
    assert incident_response.status_code == 201, incident_response.get_json()
    incident_id = incident_response.get_json()["data"]["incident_id"]

    candidates = dispatcher.get(
        f"/api/incidents/{incident_id}/ambulance-candidates", headers=dispatcher_headers
    ).get_json()["data"]
    assert candidates["rank_source"] in ("road", "fallback")
    assert candidates["candidates"]
    assert candidates["candidates"][0]["ambulance_id"] == ambulance_id

    hospitals = dispatcher.get(
        f"/api/incidents/{incident_id}/hospital-recommendations", headers=dispatcher_headers
    ).get_json()["data"]
    assert hospitals["rank_source"] in ("road", "fallback")
    assert hospitals["recommendations"]

    tracking = dispatcher.get(
        f"/api/incidents/{incident_id}/tracking-link", headers=dispatcher_headers
    )
    assert tracking.status_code == 200, tracking.get_json()
    link = tracking.get_json()["data"]
    assert link["incident_id"] == incident_id
    assert len(link["token"]) >= 32
    assert link["url"].endswith("/track/" + link["token"])
    assert link["expires_at"] is None
    public_link = app.test_client().get(f"/api/public/track/{link['token']}")
    assert public_link.status_code == 200, public_link.get_json()
    public_data = public_link.get_json()["data"]
    assert public_data["incident_status"] == "reported"
    for key in (
        "incident_status", "ambulance_status", "target", "eta_seconds",
        "eta_text", "last_update", "degraded",
    ):
        assert key in public_data
    for private_key in ("name", "phone", "lon", "lat", "hospital_name", "crew_name"):
        assert private_key not in public_data

    dispatch_response = dispatcher.post(
        f"/api/incidents/{incident_id}/dispatch", headers=dispatcher_headers
    )
    assert dispatch_response.status_code == 200, dispatch_response.get_json()
    assignment = dispatch_response.get_json()["data"]
    assert assignment["ambulance_id"] == ambulance_id
    assert assignment["incident_id"] == incident_id
    assignment_id = assignment["assignment_id"]
    hospital_id = assignment["hospital_id"]

    duplicate = dispatcher.post(
        f"/api/incidents/{incident_id}/dispatch", headers=dispatcher_headers
    )
    assert duplicate.status_code == 409
    assert duplicate.get_json()["error"]["code"] == "INCIDENT_NOT_DISPATCHABLE"

    staff_email = f"api-staff-{suffix}@test.local"
    staff_user = admin.post(
        "/api/admin/users", headers=admin_headers,
        json={
            "name": "API Test Staff", "email": staff_email,
            "role": "hospital_staff", "password": NEW_PASSWORD, "hospital_id": hospital_id,
        },
    )
    assert staff_user.status_code == 201, staff_user.get_json()

    crew_client, crew_headers = login(app, crew_email, NEW_PASSWORD)
    current = crew_client.get("/api/crew/assignment", headers=crew_headers)
    assert current.status_code == 200
    assert current.get_json()["data"]["assignment_id"] == assignment_id

    route = crew_client.get("/api/crew/assignment/route", headers=crew_headers)
    assert route.status_code == 200, route.get_json()
    route_data = route.get_json()["data"]
    assert route_data["assignment_id"] == assignment_id
    assert route_data["target"] == "scene"
    assert route_data["rank_source"] in ("road", "fallback")
    assert "gps_fresh" in route_data

    for status in ("on_scene", "transporting", "arrived"):
        response = crew_client.post(
            f"/api/assignments/{assignment_id}/status", headers=crew_headers,
            json={"status": status},
        )
        assert response.status_code == 200, response.get_json()

    assert crew_client.get(
        "/api/crew/assignment/route", headers=crew_headers
    ).status_code == 204

    staff_client, staff_headers = login(app, staff_email, NEW_PASSWORD)
    incoming = staff_client.get("/api/hospital/incoming", headers=staff_headers)
    incoming_rows = incoming.get_json()["data"]
    assert any(row["assignment_id"] == assignment_id for row in incoming_rows)
    incoming_row = next(row for row in incoming_rows if row["assignment_id"] == assignment_id)
    for key in (
        "assignment_id", "incident_id", "ambulance_reg", "status", "eta_seconds",
        "road_distance_m", "hospital_prepared_at", "degraded",
    ):
        assert key in incoming_row

    ready = staff_client.post(
        f"/api/hospital/incoming/{assignment_id}/ready", headers=staff_headers
    )
    assert ready.status_code == 200, ready.get_json()
    assert ready.get_json()["data"]["assignment_id"] == assignment_id
    assert ready.get_json()["data"]["hospital_prepared_at"] is not None

    confirmed = staff_client.post(
        f"/api/assignments/{assignment_id}/confirm-arrival", headers=staff_headers
    )
    assert confirmed.status_code == 200, confirmed.get_json()

    incident = dispatcher.get(f"/api/incidents/{incident_id}", headers=dispatcher_headers)
    assert incident.get_json()["data"]["status"] == "closed"

    audit = admin.get(f"/api/admin/audit?incident_id={incident_id}", headers=admin_headers)
    assert audit.status_code == 200
    entries = audit.get_json()["data"]
    assert any(row["new_status"] == "arrived" for row in entries)
    assert any(row["new_status"] == "completed" for row in entries)
