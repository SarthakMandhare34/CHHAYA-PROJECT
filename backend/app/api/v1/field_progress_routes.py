"""FastAPI routes for CHHAYA Field Progress tracking and public NGO submission links."""

from __future__ import annotations

import hashlib
import io
import logging
import secrets
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.db.models import (
    CollaborationRequest,
    FieldProject,
    FieldUpdate,
    FieldZone,
    Organisation,
    SurvivalCheck,
)
from app.db.session import get_db
from app.rate_limit import limiter

logger = logging.getLogger(__name__)
router = APIRouter()

UPLOAD_ROOT = Path(__file__).resolve().parents[3] / "data" / "field_uploads"
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB
ALLOWED_IMAGE_FORMATS = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp"}

ReviewStatus = Literal["Submitted", "Under Review", "Reviewed", "Rejected"]


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _new_token() -> tuple[str, str]:
    raw = secrets.token_urlsafe(32)
    return raw, _hash_token(raw)


def _save_validated_photo(project_id: str, photo: UploadFile | None) -> str | None:
    if photo is None or not (photo.filename or "").strip():
        return None
    raw = photo.file.read(MAX_IMAGE_BYTES + 1)
    if len(raw) == 0:
        raise HTTPException(status_code=400, detail="Uploaded photograph file is empty.")
    if len(raw) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Photograph exceeds 5 MB maximum size.")
    try:
        with Image.open(io.BytesIO(raw)) as img:
            img.verify()
        with Image.open(io.BytesIO(raw)) as img2:
            fmt = (img2.format or "").upper()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid image file. Only JPG, PNG, and WEBP are supported.")

    ext = ALLOWED_IMAGE_FORMATS.get(fmt)
    if not ext:
        raise HTTPException(status_code=400, detail="Unsupported image format. Only JPG, PNG, and WEBP are allowed.")

    safe_proj = "".join(ch for ch in project_id if ch.isalnum() or ch in ("-", "_"))
    target_dir = UPLOAD_ROOT / safe_proj
    target_dir.mkdir(parents=True, exist_ok=True)
    fname = f"{uuid.uuid4().hex[:16]}{ext}"
    (target_dir / fname).write_bytes(raw)
    return f"{safe_proj}/{fname}"


def _photo_url(rel_path: str | None) -> str | None:
    if not rel_path:
        return None
    return f"/api/v1/field-uploads/{rel_path}"


class FieldProjectCreate(BaseModel):
    project_name: str = Field(..., min_length=2, max_length=160)
    organisation_id: str = Field(..., min_length=2, max_length=64)
    collaboration_request_id: str | None = Field(default=None, max_length=64)
    location: str = Field(..., min_length=2, max_length=256)
    assigned_area_ha: float = Field(..., gt=0, le=100000)
    target_trees: int = Field(..., ge=1, le=10_000_000)
    start_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    expected_completion_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    description: str = Field(default="", max_length=2000)

    @field_validator("project_name", "location", "description")
    @classmethod
    def _clean(cls, v: str) -> str:
        return v.strip()


class FieldZoneCreate(BaseModel):
    zone_name: str = Field(..., min_length=2, max_length=160)
    assigned_area_ha: float = Field(..., gt=0, le=100000)
    target_trees: int = Field(..., ge=1, le=10_000_000)

    @field_validator("zone_name")
    @classmethod
    def _clean(cls, v: str) -> str:
        return v.strip()


class FieldUpdateStatusPatch(BaseModel):
    review_status: ReviewStatus


class FieldZoneOut(BaseModel):
    zone_id: str
    project_id: str
    zone_name: str
    assigned_area_ha: float
    target_trees: int
    reported_trees: int
    reviewed_trees: int
    reported_progress_pct: float
    reviewed_progress_pct: float
    pending_updates: int


class FieldUpdateOut(BaseModel):
    update_id: str
    project_id: str
    zone_id: str
    zone_name: str
    trees_planted: int
    plantation_date: str
    description: str
    photograph_url: str | None
    review_status: str
    submitted_at: datetime


class SurvivalCheckOut(BaseModel):
    check_id: str
    project_id: str
    zone_id: str | None
    zone_name: str | None
    original_trees_planted: int
    surviving_trees: int
    survival_pct: float
    follow_up_date: str
    photograph_url: str | None
    description: str
    submitted_at: datetime


class FieldProjectOut(BaseModel):
    project_id: str
    organisation_id: str
    organisation_name: str
    collaboration_request_id: str | None
    project_name: str
    location: str
    assigned_area_ha: float
    target_trees: int
    start_date: str
    expected_completion_date: str
    description: str
    token_active: bool
    token_revoked: bool
    submission_token: str | None = None
    reported_trees: int
    reviewed_trees: int
    reported_progress_pct: float
    reviewed_progress_pct: float
    pending_updates: int
    remaining_target: int
    latest_survival_pct: float | None
    zones: list[FieldZoneOut]
    updates: list[FieldUpdateOut]
    survival_checks: list[SurvivalCheckOut]
    created_at: datetime


def _serialize_project(
    proj: FieldProject,
    org_name: str,
    plaintext_token: str | None = None,
) -> FieldProjectOut:
    zones_by_id = {z.zone_id: z for z in proj.zones}
    updates_sorted = sorted(proj.updates, key=lambda u: u.submitted_at, reverse=True)
    checks_sorted = sorted(proj.survival_checks, key=lambda c: c.submitted_at, reverse=True)

    zone_reported: dict[str, int] = {z.zone_id: 0 for z in proj.zones}
    zone_reviewed: dict[str, int] = {z.zone_id: 0 for z in proj.zones}
    zone_pending: dict[str, int] = {z.zone_id: 0 for z in proj.zones}

    total_reported = 0
    total_reviewed = 0
    total_pending = 0

    for u in updates_sorted:
        if u.review_status != "Rejected":
            total_reported += u.trees_planted
            if u.zone_id in zone_reported:
                zone_reported[u.zone_id] += u.trees_planted
        if u.review_status == "Reviewed":
            total_reviewed += u.trees_planted
            if u.zone_id in zone_reviewed:
                zone_reviewed[u.zone_id] += u.trees_planted
        if u.review_status in ("Submitted", "Under Review"):
            total_pending += 1
            if u.zone_id in zone_pending:
                zone_pending[u.zone_id] += 1

    target = max(1, proj.target_trees)
    reported_pct = min(100.0, round((total_reported / target) * 100.0, 1))
    reviewed_pct = min(100.0, round((total_reviewed / target) * 100.0, 1))
    remaining = max(0, proj.target_trees - total_reviewed)

    zones_out = [
        FieldZoneOut(
            zone_id=z.zone_id,
            project_id=z.project_id,
            zone_name=z.zone_name,
            assigned_area_ha=z.assigned_area_ha,
            target_trees=z.target_trees,
            reported_trees=zone_reported.get(z.zone_id, 0),
            reviewed_trees=zone_reviewed.get(z.zone_id, 0),
            reported_progress_pct=min(100.0, round((zone_reported.get(z.zone_id, 0) / max(1, z.target_trees)) * 100.0, 1)),
            reviewed_progress_pct=min(100.0, round((zone_reviewed.get(z.zone_id, 0) / max(1, z.target_trees)) * 100.0, 1)),
            pending_updates=zone_pending.get(z.zone_id, 0),
        )
        for z in sorted(proj.zones, key=lambda x: x.created_at)
    ]

    updates_out = [
        FieldUpdateOut(
            update_id=u.update_id,
            project_id=u.project_id,
            zone_id=u.zone_id,
            zone_name=zones_by_id[u.zone_id].zone_name if u.zone_id in zones_by_id else u.zone_id,
            trees_planted=u.trees_planted,
            plantation_date=u.plantation_date,
            description=u.description,
            photograph_url=_photo_url(u.photograph_path),
            review_status=u.review_status,
            submitted_at=u.submitted_at,
        )
        for u in updates_sorted
    ]

    checks_out = [
        SurvivalCheckOut(
            check_id=c.check_id,
            project_id=c.project_id,
            zone_id=c.zone_id,
            zone_name=zones_by_id[c.zone_id].zone_name if (c.zone_id and c.zone_id in zones_by_id) else None,
            original_trees_planted=c.original_trees_planted,
            surviving_trees=c.surviving_trees,
            survival_pct=c.survival_pct,
            follow_up_date=c.follow_up_date,
            photograph_url=_photo_url(c.photograph_path),
            description=c.description,
            submitted_at=c.submitted_at,
        )
        for c in checks_sorted
    ]

    latest_survival = checks_out[0].survival_pct if checks_out else None

    return FieldProjectOut(
        project_id=proj.project_id,
        organisation_id=proj.organisation_id,
        organisation_name=org_name,
        collaboration_request_id=proj.collaboration_request_id,
        project_name=proj.project_name,
        location=proj.location,
        assigned_area_ha=proj.assigned_area_ha,
        target_trees=proj.target_trees,
        start_date=proj.start_date,
        expected_completion_date=proj.expected_completion_date,
        description=proj.description,
        token_active=bool(proj.submission_token_hash and not proj.token_revoked),
        token_revoked=bool(proj.token_revoked),
        submission_token=plaintext_token,
        reported_trees=total_reported,
        reviewed_trees=total_reviewed,
        reported_progress_pct=reported_pct,
        reviewed_progress_pct=reviewed_pct,
        pending_updates=total_pending,
        remaining_target=remaining,
        latest_survival_pct=latest_survival,
        zones=zones_out,
        updates=updates_out,
        survival_checks=checks_out,
        created_at=proj.created_at,
    )


def _resolve_project_by_token(token: str, db: Session) -> FieldProject:
    clean = (token or "").strip()
    if len(clean) < 16:
        raise HTTPException(status_code=404, detail="Invalid or expired submission link.")
    h = _hash_token(clean)
    proj = (
        db.query(FieldProject)
        .filter(FieldProject.submission_token_hash == h, FieldProject.token_revoked == False)  # noqa: E712
        .first()
    )
    if not proj:
        raise HTTPException(status_code=404, detail="Submission link is invalid or has been revoked.")
    return proj


@router.get("/api/v1/field-projects", response_model=list[FieldProjectOut])
def list_field_projects(db: Session = Depends(get_db)):
    projects = db.query(FieldProject).order_by(FieldProject.created_at.desc()).all()
    org_ids = {p.organisation_id for p in projects}
    orgs = (
        {o.organisation_id: o.organisation_name for o in db.query(Organisation).filter(Organisation.organisation_id.in_(org_ids)).all()}
        if org_ids
        else {}
    )
    return [_serialize_project(p, orgs.get(p.organisation_id, p.organisation_id)) for p in projects]


@router.post("/api/v1/field-projects", response_model=FieldProjectOut, status_code=201)
def create_field_project(payload: FieldProjectCreate, db: Session = Depends(get_db)):
    org = db.get(Organisation, payload.organisation_id)
    if not org:
        raise HTTPException(status_code=404, detail="Assigned organisation was not found.")

    if payload.collaboration_request_id:
        collab = db.get(CollaborationRequest, payload.collaboration_request_id)
        if not collab:
            raise HTTPException(status_code=404, detail="Linked collaboration request was not found.")
        if collab.organisation_id != org.organisation_id:
            raise HTTPException(status_code=400, detail="Collaboration request does not belong to the selected organisation.")

    if payload.expected_completion_date < payload.start_date:
        raise HTTPException(status_code=400, detail="Expected completion date cannot be earlier than start date.")

    raw_token, token_hash = _new_token()
    proj = FieldProject(
        project_id=f"fp-{uuid.uuid4().hex[:12]}",
        organisation_id=org.organisation_id,
        collaboration_request_id=payload.collaboration_request_id,
        project_name=payload.project_name,
        location=payload.location,
        assigned_area_ha=payload.assigned_area_ha,
        target_trees=payload.target_trees,
        start_date=payload.start_date,
        expected_completion_date=payload.expected_completion_date,
        description=payload.description,
        submission_token_hash=token_hash,
        token_revoked=False,
        created_at=datetime.now(timezone.utc),
    )
    db.add(proj)
    db.commit()
    db.refresh(proj)
    return _serialize_project(proj, org.organisation_name, plaintext_token=raw_token)


@router.get("/api/v1/field-projects/{project_id}", response_model=FieldProjectOut)
def get_field_project(project_id: str, db: Session = Depends(get_db)):
    proj = db.get(FieldProject, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Field project not found.")
    org = db.get(Organisation, proj.organisation_id)
    return _serialize_project(proj, org.organisation_name if org else proj.organisation_id)


@router.post("/api/v1/field-projects/{project_id}/zones", response_model=FieldZoneOut, status_code=201)
def add_field_zone(project_id: str, payload: FieldZoneCreate, db: Session = Depends(get_db)):
    proj = db.get(FieldProject, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Field project not found.")
    zone = FieldZone(
        zone_id=f"fz-{uuid.uuid4().hex[:12]}",
        project_id=proj.project_id,
        zone_name=payload.zone_name,
        assigned_area_ha=payload.assigned_area_ha,
        target_trees=payload.target_trees,
        created_at=datetime.now(timezone.utc),
    )
    db.add(zone)
    db.commit()
    db.refresh(zone)
    return FieldZoneOut(
        zone_id=zone.zone_id,
        project_id=zone.project_id,
        zone_name=zone.zone_name,
        assigned_area_ha=zone.assigned_area_ha,
        target_trees=zone.target_trees,
        reported_trees=0,
        reviewed_trees=0,
        reported_progress_pct=0.0,
        reviewed_progress_pct=0.0,
        pending_updates=0,
    )


@router.patch("/api/v1/field-updates/{update_id}/status", response_model=FieldUpdateOut)
def update_field_update_status(
    update_id: str,
    payload: FieldUpdateStatusPatch,
    db: Session = Depends(get_db),
):
    upd = db.get(FieldUpdate, update_id)
    if not upd:
        raise HTTPException(status_code=404, detail="Field update not found.")
    upd.review_status = payload.review_status
    db.commit()
    db.refresh(upd)
    zone = db.get(FieldZone, upd.zone_id)
    return FieldUpdateOut(
        update_id=upd.update_id,
        project_id=upd.project_id,
        zone_id=upd.zone_id,
        zone_name=zone.zone_name if zone else upd.zone_id,
        trees_planted=upd.trees_planted,
        plantation_date=upd.plantation_date,
        description=upd.description,
        photograph_url=_photo_url(upd.photograph_path),
        review_status=upd.review_status,
        submitted_at=upd.submitted_at,
    )


@router.post("/api/v1/field-projects/{project_id}/token/regenerate")
def regenerate_submission_token(project_id: str, db: Session = Depends(get_db)):
    proj = db.get(FieldProject, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Field project not found.")
    raw_token, token_hash = _new_token()
    proj.submission_token_hash = token_hash
    proj.token_revoked = False
    db.commit()
    return {"project_id": proj.project_id, "submission_token": raw_token, "token_active": True}


@router.post("/api/v1/field-projects/{project_id}/token/revoke")
def revoke_submission_token(project_id: str, db: Session = Depends(get_db)):
    proj = db.get(FieldProject, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Field project not found.")
    proj.submission_token_hash = None
    proj.token_revoked = True
    db.commit()
    return {"project_id": proj.project_id, "token_active": False, "token_revoked": True}


@router.get("/api/v1/ngo/submit/{token}")
@limiter.limit("60/minute")
def get_public_ngo_project(request: Request, token: str, db: Session = Depends(get_db)):
    proj = _resolve_project_by_token(token, db)
    org = db.get(Organisation, proj.organisation_id)
    return {
        "project_name": proj.project_name,
        "organisation_name": org.organisation_name if org else proj.organisation_id,
        "location": proj.location,
        "assigned_area_ha": proj.assigned_area_ha,
        "target_trees": proj.target_trees,
        "start_date": proj.start_date,
        "expected_completion_date": proj.expected_completion_date,
        "description": proj.description,
        "zones": [
            {
                "zone_id": z.zone_id,
                "zone_name": z.zone_name,
                "assigned_area_ha": z.assigned_area_ha,
                "target_trees": z.target_trees,
            }
            for z in sorted(proj.zones, key=lambda x: x.created_at)
        ],
    }


@router.post("/api/v1/ngo/submit/{token}/updates", response_model=FieldUpdateOut, status_code=201)
@limiter.limit("20/minute")
def submit_public_ngo_update(
    request: Request,
    token: str,
    zone_id: str = Form(...),
    trees_planted: int = Form(..., ge=1, le=1_000_000),
    plantation_date: str = Form(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    description: str = Form(..., min_length=3, max_length=2000),
    photo: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
):
    proj = _resolve_project_by_token(token, db)
    zone = db.get(FieldZone, zone_id)
    if not zone or zone.project_id != proj.project_id:
        raise HTTPException(status_code=400, detail="Selected zone does not belong to this project.")

    rel_photo = _save_validated_photo(proj.project_id, photo)
    upd = FieldUpdate(
        update_id=f"fu-{uuid.uuid4().hex[:12]}",
        project_id=proj.project_id,
        zone_id=zone.zone_id,
        trees_planted=trees_planted,
        plantation_date=plantation_date,
        description=description.strip(),
        photograph_path=rel_photo,
        review_status="Submitted",
        submitted_at=datetime.now(timezone.utc),
    )
    db.add(upd)
    db.commit()
    db.refresh(upd)
    return FieldUpdateOut(
        update_id=upd.update_id,
        project_id=upd.project_id,
        zone_id=upd.zone_id,
        zone_name=zone.zone_name,
        trees_planted=upd.trees_planted,
        plantation_date=upd.plantation_date,
        description=upd.description,
        photograph_url=_photo_url(upd.photograph_path),
        review_status=upd.review_status,
        submitted_at=upd.submitted_at,
    )


@router.post("/api/v1/ngo/submit/{token}/survival-checks", response_model=SurvivalCheckOut, status_code=201)
@limiter.limit("20/minute")
def submit_public_survival_check(
    request: Request,
    token: str,
    zone_id: str | None = Form(default=None),
    original_trees_planted: int = Form(..., ge=1, le=1_000_000),
    surviving_trees: int = Form(..., ge=0, le=1_000_000),
    follow_up_date: str = Form(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    description: str = Form(..., min_length=3, max_length=2000),
    photo: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
):
    proj = _resolve_project_by_token(token, db)
    if surviving_trees > original_trees_planted:
        raise HTTPException(status_code=400, detail="Surviving trees cannot exceed original trees planted.")

    resolved_zone: FieldZone | None = None
    if zone_id and zone_id.strip():
        resolved_zone = db.get(FieldZone, zone_id.strip())
        if not resolved_zone or resolved_zone.project_id != proj.project_id:
            raise HTTPException(status_code=400, detail="Selected zone does not belong to this project.")

    rel_photo = _save_validated_photo(proj.project_id, photo)
    survival_pct = min(100.0, round((surviving_trees / max(1, original_trees_planted)) * 100.0, 1))
    chk = SurvivalCheck(
        check_id=f"sc-{uuid.uuid4().hex[:12]}",
        project_id=proj.project_id,
        zone_id=resolved_zone.zone_id if resolved_zone else None,
        original_trees_planted=original_trees_planted,
        surviving_trees=surviving_trees,
        survival_pct=survival_pct,
        follow_up_date=follow_up_date,
        photograph_path=rel_photo,
        description=description.strip(),
        submitted_at=datetime.now(timezone.utc),
    )
    db.add(chk)
    db.commit()
    db.refresh(chk)
    return SurvivalCheckOut(
        check_id=chk.check_id,
        project_id=chk.project_id,
        zone_id=chk.zone_id,
        zone_name=resolved_zone.zone_name if resolved_zone else None,
        original_trees_planted=chk.original_trees_planted,
        surviving_trees=chk.surviving_trees,
        survival_pct=chk.survival_pct,
        follow_up_date=chk.follow_up_date,
        photograph_url=_photo_url(chk.photograph_path),
        description=chk.description,
        submitted_at=chk.submitted_at,
    )


@router.get("/api/v1/field-uploads/{project_id}/{filename}")
def serve_field_upload(project_id: str, filename: str):
    safe_proj = "".join(ch for ch in project_id if ch.isalnum() or ch in ("-", "_"))
    safe_name = "".join(ch for ch in filename if ch.isalnum() or ch in (".", "-", "_"))
    target = (UPLOAD_ROOT / safe_proj / safe_name).resolve()
    root_resolved = UPLOAD_ROOT.resolve()
    if not target.is_relative_to(root_resolved) or not target.is_file():
        raise HTTPException(status_code=404, detail="Uploaded photograph not found.")
    return FileResponse(target)
