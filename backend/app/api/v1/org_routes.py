"""FastAPI routes for CHHAYA Organisation Directory and Collaboration Requests."""

from __future__ import annotations

import logging
import math
import re
import uuid
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.db.models import CollaborationRequest, Organisation
from app.db.session import get_db
from app.services.email_service import extract_valid_email, send_collaboration_email

logger = logging.getLogger(__name__)

# Expose both /api/v1/... (for Vite /api proxy) and root /organisations /collaboration-requests
router = APIRouter()

ALLOWED_ACTIVITY_TYPES = (
    "Tree Plantation",
    "Urban Greening",
    "Green Infrastructure",
    "Environmental Awareness",
    "Community Participation",
    "Other",
)

_EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")


class OrganisationOut(BaseModel):
    organisation_id: str
    organisation_name: str
    organisation_type: str
    chairman_or_ceo: str | None = None
    contact_person: str | None = None
    address: str | None = None
    district: str | None = None
    phone: str | None = None
    email: str | None = None
    valid_email: str | None = None
    website: str | None = None
    work_area: str | None = None
    work_categories: list[str] = Field(default_factory=list)
    bmc_association: str | None = None
    ward_department: str | None = None
    source_url: str
    source_page: int | None = None
    last_verified: str | None = None


class OrganisationFiltersMeta(BaseModel):
    districts: list[str]
    work_areas: list[str]
    organisation_types: list[str]


class OrganisationListResponse(BaseModel):
    items: list[OrganisationOut]
    total: int
    page: int
    page_size: int
    total_pages: int
    filters: OrganisationFiltersMeta


class CollaborationCreateRequest(BaseModel):
    organisation_id: str = Field(..., min_length=1, max_length=64)
    project_name: str = Field(default="CHHAYA", min_length=1, max_length=128)
    project_location: str = Field(..., min_length=2, max_length=256)
    activity_type: Literal[
        "Tree Plantation",
        "Urban Greening",
        "Green Infrastructure",
        "Environmental Awareness",
        "Community Participation",
        "Other",
    ]
    user_name: str = Field(..., min_length=2, max_length=128)
    user_email: str = Field(..., min_length=5, max_length=256)
    contact_number: str | None = Field(default=None, max_length=64)
    message: str = Field(..., min_length=10, max_length=4000)

    @field_validator("project_location", "user_name", "message", "project_name")
    @classmethod
    def _strip_non_empty(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned

    @field_validator("user_email")
    @classmethod
    def _validate_email(cls, v: str) -> str:
        cleaned = v.strip()
        if not _EMAIL_RE.match(cleaned):
            raise ValueError("Please enter a valid email address.")
        return cleaned

    @field_validator("contact_number")
    @classmethod
    def _clean_phone(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        return cleaned or None


class CollaborationOut(BaseModel):
    request_id: str
    organisation_id: str
    organisation_name: str
    project_name: str
    project_location: str
    activity_type: str
    user_name: str
    user_email: str
    contact_number: str | None = None
    message: str
    request_status: str
    email_status: str
    email_error: str | None = None
    notice: str | None = None
    direct_contact: dict[str, str | None] | None = None
    created_at: datetime


def _to_org_out(org: Organisation) -> OrganisationOut:
    return OrganisationOut(
        organisation_id=org.organisation_id,
        organisation_name=org.organisation_name,
        organisation_type=org.organisation_type,
        chairman_or_ceo=org.chairman_or_ceo,
        contact_person=org.contact_person,
        address=org.address,
        district=org.district,
        phone=org.phone,
        email=org.email,
        valid_email=extract_valid_email(org.email),
        website=org.website,
        work_area=org.work_area,
        work_categories=list(org.work_categories or []),
        bmc_association=org.bmc_association,
        ward_department=org.ward_department,
        source_url=org.source_url,
        source_page=org.source_page,
        last_verified=org.last_verified,
    )


def _delivery_notice(email_status: str, email_error: str | None) -> str:
    if email_status == "sent":
        return "Collaboration request saved and email notification sent to the organisation."
    if email_status == "no_recipient_email":
        return (
            "Collaboration request saved. No valid email address is listed for this organisation—"
            "please use the direct phone or address details shown below."
        )
    if email_status == "smtp_not_configured":
        return (
            "Collaboration request saved in the database. Automated email delivery is not configured "
            "on this server yet—please reach out using the direct contact options below."
        )
    return (
        f"Collaboration request saved, but email delivery failed ({email_error or 'SMTP error'}). "
        "Please use the direct contact details below."
    )


def _to_collab_out(req: CollaborationRequest, org: Organisation | None) -> CollaborationOut:
    return CollaborationOut(
        request_id=req.request_id,
        organisation_id=req.organisation_id,
        organisation_name=org.organisation_name if org else req.organisation_id,
        project_name=req.project_name,
        project_location=req.project_location,
        activity_type=req.activity_type,
        user_name=req.user_name,
        user_email=req.user_email,
        contact_number=req.contact_number,
        message=req.message,
        request_status=req.request_status,
        email_status=req.email_status,
        email_error=req.email_error,
        notice=_delivery_notice(req.email_status, req.email_error),
        direct_contact={
            "phone": org.phone if org else None,
            "email": org.email if org else None,
            "valid_email": extract_valid_email(org.email) if org else None,
            "contact_person": org.contact_person if org else None,
            "address": org.address if org else None,
        },
        created_at=req.created_at,
    )


@router.get("/api/v1/organisations", response_model=OrganisationListResponse)
@router.get("/organisations", response_model=OrganisationListResponse)
def list_organisations(
    search: str | None = Query(default=None, max_length=160),
    district: str | None = Query(default=None, max_length=128),
    work_area: str | None = Query(default=None, max_length=128),
    organisation_type: str | None = Query(default=None, max_length=64),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=24, ge=1, le=200),
    db: Session = Depends(get_db),
):
    all_orgs = db.query(Organisation).order_by(Organisation.organisation_name.asc()).all()

    # Build available filter facets strictly from imported records
    districts = sorted({o.district for o in all_orgs if o.district})
    org_types = sorted({o.organisation_type for o in all_orgs if o.organisation_type})
    work_cats = sorted({cat for o in all_orgs for cat in (o.work_categories or []) if cat})

    q_search = search.strip().lower() if search and search.strip() else None
    q_district = district.strip().lower() if district and district.strip() else None
    q_work = work_area.strip().lower() if work_area and work_area.strip() else None
    q_type = organisation_type.strip().lower() if organisation_type and organisation_type.strip() else None

    filtered: list[Organisation] = []
    for org in all_orgs:
        if q_search:
            haystack = " ".join(
                filter(
                    None,
                    [
                        org.organisation_name,
                        org.address,
                        org.work_area,
                        org.ward_department,
                        org.contact_person,
                    ],
                )
            ).lower()
            if q_search not in haystack:
                continue
        if q_district and (org.district or "").lower() != q_district:
            continue
        if q_type and (org.organisation_type or "").lower() != q_type:
            continue
        if q_work:
            cats_lower = [c.lower() for c in (org.work_categories or [])]
            if q_work not in cats_lower and q_work not in (org.work_area or "").lower():
                continue
        filtered.append(org)

    total = len(filtered)
    total_pages = max(1, math.ceil(total / page_size))
    safe_page = min(page, total_pages)
    start_idx = (safe_page - 1) * page_size
    page_items = filtered[start_idx : start_idx + page_size]

    return OrganisationListResponse(
        items=[_to_org_out(o) for o in page_items],
        total=total,
        page=safe_page,
        page_size=page_size,
        total_pages=total_pages,
        filters=OrganisationFiltersMeta(
            districts=districts,
            work_areas=work_cats,
            organisation_types=org_types,
        ),
    )


@router.get("/api/v1/organisations/{organisation_id}", response_model=OrganisationOut)
@router.get("/organisations/{organisation_id}", response_model=OrganisationOut)
def get_organisation(organisation_id: str, db: Session = Depends(get_db)):
    org = db.get(Organisation, organisation_id)
    if not org:
        raise HTTPException(status_code=404, detail="Organisation not found.")
    return _to_org_out(org)


@router.post("/api/v1/collaboration-requests", response_model=CollaborationOut, status_code=201)
@router.post("/collaboration-requests", response_model=CollaborationOut, status_code=201)
async def create_collaboration_request(
    payload: CollaborationCreateRequest,
    db: Session = Depends(get_db),
):
    org = db.get(Organisation, payload.organisation_id)
    if not org:
        raise HTTPException(status_code=404, detail="Selected organisation was not found.")

    request_id = f"req-{uuid.uuid4().hex[:12]}"
    req = CollaborationRequest(
        request_id=request_id,
        organisation_id=org.organisation_id,
        project_name=payload.project_name,
        project_location=payload.project_location,
        activity_type=payload.activity_type,
        user_name=payload.user_name,
        user_email=payload.user_email,
        contact_number=payload.contact_number,
        message=payload.message,
        request_status="Pending",
        email_status="pending",
        created_at=datetime.now(timezone.utc),
    )
    db.add(req)
    db.commit()
    db.refresh(req)

    # Attempt SMTP delivery in threadpool; retain saved DB row even if delivery fails
    delivery = await run_in_threadpool(
        send_collaboration_email,
        organisation_name=org.organisation_name,
        organisation_email=org.email,
        project_name=req.project_name,
        project_location=req.project_location,
        activity_type=req.activity_type,
        user_name=req.user_name,
        user_email=req.user_email,
        contact_number=req.contact_number,
        message=req.message,
        request_id=req.request_id,
    )
    req.email_status = delivery.status
    req.email_error = delivery.error
    db.commit()
    db.refresh(req)

    return _to_collab_out(req, org)


@router.get("/api/v1/collaboration-requests", response_model=list[CollaborationOut])
@router.get("/collaboration-requests", response_model=list[CollaborationOut])
def list_collaboration_requests(
    user_email: str | None = Query(default=None, max_length=256),
    db: Session = Depends(get_db),
):
    query = db.query(CollaborationRequest).order_by(CollaborationRequest.created_at.desc())
    if user_email and user_email.strip():
        query = query.filter(func.lower(CollaborationRequest.user_email) == user_email.strip().lower())
    rows = query.limit(100).all()
    org_ids = {r.organisation_id for r in rows}
    orgs_by_id = (
        {o.organisation_id: o for o in db.query(Organisation).filter(Organisation.organisation_id.in_(org_ids)).all()}
        if org_ids
        else {}
    )
    return [_to_collab_out(r, orgs_by_id.get(r.organisation_id)) for r in rows]


@router.get("/api/v1/collaboration-requests/{request_id}", response_model=CollaborationOut)
@router.get("/collaboration-requests/{request_id}", response_model=CollaborationOut)
def get_collaboration_request(request_id: str, db: Session = Depends(get_db)):
    req = db.get(CollaborationRequest, request_id)
    if not req:
        raise HTTPException(status_code=404, detail="Collaboration request not found.")
    org = db.get(Organisation, req.organisation_id)
    return _to_collab_out(req, org)


class CollaborationStatusUpdate(BaseModel):
    request_status: Literal["Pending", "Contacted", "Accepted", "Rejected"]


@router.patch("/api/v1/collaboration-requests/{request_id}/status", response_model=CollaborationOut)
@router.patch("/collaboration-requests/{request_id}/status", response_model=CollaborationOut)
def update_collaboration_status(
    request_id: str,
    payload: CollaborationStatusUpdate,
    db: Session = Depends(get_db),
):
    """Prototype endpoint to update collaboration status (no user auth in current version)."""
    req = db.get(CollaborationRequest, request_id)
    if not req:
        raise HTTPException(status_code=404, detail="Collaboration request not found.")
    req.request_status = payload.request_status
    db.commit()
    db.refresh(req)
    org = db.get(Organisation, req.organisation_id)
    return _to_collab_out(req, org)
