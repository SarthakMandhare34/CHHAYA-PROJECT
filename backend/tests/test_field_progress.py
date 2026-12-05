import io
from PIL import Image
from fastapi.testclient import TestClient

from app.db.models import Organisation
from app.db.session import Base, SessionLocal, engine
from app.main import app


def _ensure_test_org(org_id: str = "test-org-fp") -> str:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        if not db.get(Organisation, org_id):
            db.add(
                Organisation(
                    organisation_id=org_id,
                    organisation_name="Test Urban Greening Trust",
                    organisation_type="NGO",
                    source_url="https://example.org/bmc.pdf",
                    work_categories=["Tree Plantation"],
                )
            )
            db.commit()
    return org_id


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), color=(30, 90, 65)).save(buf, format="PNG")
    return buf.getvalue()


def test_field_progress_end_to_end_flow():
    org_id = _ensure_test_org()
    client = TestClient(app)

    # 1. Create project
    proj_resp = client.post(
        "/api/v1/field-projects",
        json={
            "project_name": "Kopar Avenue Shade",
            "organisation_id": org_id,
            "location": "Kopar",
            "assigned_area_ha": 2.0,
            "target_trees": 100,
            "start_date": "2026-12-01",
            "expected_completion_date": "2027-06-01",
            "description": "Native shade saplings",
        },
    )
    assert proj_resp.status_code == 201
    proj = proj_resp.json()
    project_id = proj["project_id"]
    token = proj["submission_token"]
    assert token and len(token) >= 20
    assert proj["reported_trees"] == 0
    assert proj["reviewed_trees"] == 0

    # 2. Add zone
    z_resp = client.post(
        f"/api/v1/field-projects/{project_id}/zones",
        json={"zone_name": "Zone North", "assigned_area_ha": 1.0, "target_trees": 50},
    )
    assert z_resp.status_code == 201
    zone_id = z_resp.json()["zone_id"]

    # 3. Public NGO link read (no admin ops exposed)
    pub_resp = client.get(f"/api/v1/ngo/submit/{token}")
    assert pub_resp.status_code == 200
    assert pub_resp.json()["project_name"] == "Kopar Avenue Shade"
    assert len(pub_resp.json()["zones"]) >= 1

    # 4. Reject invalid non-image upload
    bad_upload = client.post(
        f"/api/v1/ngo/submit/{token}/updates",
        data={
            "zone_id": zone_id,
            "trees_planted": "20",
            "plantation_date": "2026-12-05",
            "description": "Invalid file test",
        },
        files={"photo": ("evil.txt", b"not-an-image", "text/plain")},
    )
    assert bad_upload.status_code == 400

    # 5. Valid NGO plantation update with PNG photo
    upd_resp = client.post(
        f"/api/v1/ngo/submit/{token}/updates",
        data={
            "zone_id": zone_id,
            "trees_planted": "120",  # > target 100 to verify percentage capping at 100%
            "plantation_date": "2026-12-05",
            "description": "Planted 120 native saplings along walkway",
        },
        files={"photo": ("site.png", _png_bytes(), "image/png")},
    )
    assert upd_resp.status_code == 201
    upd = upd_resp.json()
    assert upd["review_status"] == "Submitted"
    assert upd["photograph_url"]

    # Reported = 120 (100% capped), Reviewed = 0 (0%)
    dash1 = client.get(f"/api/v1/field-projects/{project_id}").json()
    assert dash1["reported_trees"] == 120
    assert dash1["reported_progress_pct"] == 100.0
    assert dash1["reviewed_trees"] == 0
    assert dash1["reviewed_progress_pct"] == 0.0
    assert dash1["pending_updates"] == 1

    # 6. Mark update Reviewed -> reviewed_trees updates
    rev_resp = client.patch(
        f"/api/v1/field-updates/{upd['update_id']}/status",
        json={"review_status": "Reviewed"},
    )
    assert rev_resp.status_code == 200
    dash2 = client.get(f"/api/v1/field-projects/{project_id}").json()
    assert dash2["reviewed_trees"] == 120
    assert dash2["reviewed_progress_pct"] == 100.0
    assert dash2["remaining_target"] == 0

    # 7. Survival check
    surv_resp = client.post(
        f"/api/v1/ngo/submit/{token}/survival-checks",
        data={
            "zone_id": zone_id,
            "original_trees_planted": "100",
            "surviving_trees": "84",
            "follow_up_date": "2026-12-05",
            "description": "Healthy foliage on 84 saplings",
        },
    )
    assert surv_resp.status_code == 201
    assert surv_resp.json()["survival_pct"] == 84.0

    # 8. Revoke token -> public submission blocked; regenerate -> works again
    assert client.post(f"/api/v1/field-projects/{project_id}/token/revoke").status_code == 200
    assert client.get(f"/api/v1/ngo/submit/{token}").status_code == 404

    regen = client.post(f"/api/v1/field-projects/{project_id}/token/regenerate").json()
    new_token = regen["submission_token"]
    assert new_token != token
    assert client.get(f"/api/v1/ngo/submit/{new_token}").status_code == 200
