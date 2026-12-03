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
    assert candidates and candidates[0]["ambulance_id"] == ambulance_id

    hospitals = dispatcher.get(
        f"/api/incidents/{incident_id}/hospital-recommendations", headers=dispatcher_headers
    ).get_json()["data"]
    assert hospitals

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

    for status in ("on_scene", "transporting", "arrived"):
        response = crew_client.post(
            f"/api/assignments/{assignment_id}/status", headers=crew_headers,
            json={"status": status},
        )
        assert response.status_code == 200, response.get_json()

    staff_client, staff_headers = login(app, staff_email, NEW_PASSWORD)
    incoming = staff_client.get("/api/hospital/incoming", headers=staff_headers)
    assert any(row["assignment_id"] == assignment_id for row in incoming.get_json()["data"])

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
