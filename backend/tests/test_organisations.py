from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.db.models import CollaborationRequest, Organisation
from app.db.session import SessionLocal
from app.main import app
from app.scripts.import_ngos import BMC_2025_SOURCE_URL, ensure_organisations_seeded
from app.services.email_service import EmailDeliveryResult

client = TestClient(app)


def test_organisations_seeded_and_searchable():
    count = ensure_organisations_seeded()
    assert count >= 311

    res = client.get("/api/v1/organisations?page=1&page_size=12")
    assert res.status_code == 200
    body = res.json()
    assert body["total"] >= 311
    assert len(body["items"]) == 12
    assert "Environment" in body["filters"]["work_areas"]

    first = body["items"][0]
    assert first["source_url"] == BMC_2025_SOURCE_URL
    assert isinstance(first["source_page"], int) and first["source_page"] >= 3

    # Search & combined filters
    env_res = client.get("/organisations?work_area=Environment&district=Mumbai%20City")
    assert env_res.status_code == 200
    env_data = env_res.json()
    assert env_data["total"] >= 1
    assert all("Environment" in item["work_categories"] for item in env_data["items"])
    assert all(item["district"] == "Mumbai City" for item in env_data["items"])


def test_get_organisation_detail_and_404():
    res = client.get("/organisations/bmc-2025-0001")
    assert res.status_code == 200
    org = res.json()
    assert org["organisation_name"] == "Aadhar Samajik Vikas Seva Sahkar Sanstha"
    assert org["source_page"] == 3

    missing = client.get("/organisations/does-not-exist")
    assert missing.status_code == 404


def test_collaboration_validation_and_email_outcomes():
    # Invalid email rejected
    bad = client.post(
        "/api/v1/collaboration-requests",
        json={
            "organisation_id": "bmc-2025-0001",
            "project_name": "CHHAYA",
            "project_location": "Dharavi, Mumbai",
            "activity_type": "Tree Plantation",
            "user_name": "Test User",
            "user_email": "not-an-email",
            "message": "Interested in planting shade trees.",
        },
    )
    assert bad.status_code == 422

    # 1) SMTP success
    with patch(
        "app.api.v1.org_routes.send_collaboration_email",
        return_value=EmailDeliveryResult(status="sent", recipient="a@example.org", error=None),
    ):
        ok = client.post(
            "/api/v1/collaboration-requests",
            json={
                "organisation_id": "bmc-2025-0001",
                "project_name": "CHHAYA",
                "project_location": "Dharavi, Mumbai",
                "activity_type": "Tree Plantation",
                "user_name": "Asha Rao",
                "user_email": "asha.test@example.org",
                "contact_number": "9876543210",
                "message": "We would like to collaborate on 50 native shade saplings in Dharavi.",
            },
        )
    assert ok.status_code == 201
    ok_data = ok.json()
    assert ok_data["request_status"] == "Pending"
    assert ok_data["email_status"] == "sent"
    req_id_ok = ok_data["request_id"]

    # 2) SMTP failure retains DB row
    with patch(
        "app.api.v1.org_routes.send_collaboration_email",
        return_value=EmailDeliveryResult(status="failed", recipient="a@example.org", error="Connection refused"),
    ):
        fail_res = client.post(
            "/collaboration-requests",
            json={
                "organisation_id": "bmc-2025-0001",
                "project_name": "CHHAYA",
                "project_location": "Kurla, Mumbai",
                "activity_type": "Urban Greening",
                "user_name": "Asha Rao",
                "user_email": "asha.test@example.org",
                "message": "Coordinating urban greening survey for Kurla ward.",
            },
        )
    assert fail_res.status_code == 201
    fail_data = fail_res.json()
    assert fail_data["request_status"] == "Pending"
    assert fail_data["email_status"] == "failed"
    assert "failed" in fail_data["notice"].lower()
    req_id_fail = fail_data["request_id"]

    # Verify GET by ID and list
    get_res = client.get(f"/collaboration-requests/{req_id_ok}")
    assert get_res.status_code == 200
    assert get_res.json()["project_location"] == "Dharavi, Mumbai"

    list_res = client.get("/api/v1/collaboration-requests?user_email=asha.test@example.org")
    assert list_res.status_code == 200
    ids = {r["request_id"] for r in list_res.json()}
    assert req_id_ok in ids and req_id_fail in ids

    # Cleanup test rows so database stays clean
    with SessionLocal() as db:
        db.query(CollaborationRequest).filter(
            CollaborationRequest.request_id.in_([req_id_ok, req_id_fail])
        ).delete(synchronize_session=False)
        db.commit()


def test_malformed_pdf_email_handled_honestly():
    # bmc-2025-0003 has raw malformed email 'janhavi@456@gmail.com' in the 2025 PDF
    res = client.post(
        "/api/v1/collaboration-requests",
        json={
            "organisation_id": "bmc-2025-0003",
            "project_name": "CHHAYA",
            "project_location": "Kalachowki, Mumbai",
            "activity_type": "Community Participation",
            "user_name": "Test Coordinator",
            "user_email": "coord.test@example.org",
            "message": "Testing malformed recipient email handling cleanly.",
        },
    )
    assert res.status_code == 201
    data = res.json()
    assert data["request_status"] == "Pending"
    assert data["email_status"] == "no_recipient_email"
    assert data["direct_contact"]["phone"] is not None

    with SessionLocal() as db:
        db.query(CollaborationRequest).filter(
            CollaborationRequest.request_id == data["request_id"]
        ).delete(synchronize_session=False)
        db.commit()
