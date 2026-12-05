from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.config import get_settings
from app.db.session import Base

settings = get_settings()

if settings.use_postgis:
    from geoalchemy2 import Geometry  # type: ignore

    def geom_col(geom_type: str = "POLYGON"):
        return mapped_column(Geometry(geom_type, srid=4326, spatial_index=True), nullable=True)
else:
    def geom_col(geom_type: str = "POLYGON"):
        return mapped_column(JSON, nullable=True)


class City(Base):
    __tablename__ = "cities"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    state: Mapped[str] = mapped_column(String(128), nullable=False)
    centroid: Mapped[dict] = mapped_column(JSON, nullable=False)  # [lon, lat]
    bbox: Mapped[list] = mapped_column(JSON, nullable=False)  # [minx, miny, maxx, maxy]
    zoom: Mapped[float] = mapped_column(Float, default=10.6)
    last_updated: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    wards: Mapped[list["Ward"]] = relationship(back_populates="city", cascade="all, delete-orphan")


class Ward(Base):
    __tablename__ = "wards"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    city_id: Mapped[str] = mapped_column(ForeignKey("cities.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    population: Mapped[int] = mapped_column(Integer, default=0)
    area_km2: Mapped[float] = mapped_column(Float, default=1.0)
    geometry: Mapped[dict | None] = geom_col("POLYGON")

    city: Mapped["City"] = relationship(back_populates="wards")
    metrics: Mapped[list["WardMetric"]] = relationship(back_populates="ward", cascade="all, delete-orphan")


class Run(Base):
    __tablename__ = "runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    city_id: Mapped[str] = mapped_column(ForeignKey("cities.id", ondelete="CASCADE"), index=True)
    season: Mapped[str] = mapped_column(String(32), nullable=False)
    period_start: Mapped[str] = mapped_column(String(32), nullable=False)
    period_end: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="success")  # success | failed
    scene_count: Mapped[int] = mapped_column(Integer, default=0)
    image_dates: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class WardMetric(Base):
    __tablename__ = "ward_metrics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ward_id: Mapped[str] = mapped_column(ForeignKey("wards.id", ondelete="CASCADE"), index=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), index=True)
    season: Mapped[str] = mapped_column(String(32), index=True)
    period: Mapped[str] = mapped_column(String(32), default="seasonal")
    lst_mean: Mapped[float] = mapped_column(Float, nullable=False)
    lst_max: Mapped[float] = mapped_column(Float, nullable=False)
    lst_p90: Mapped[float] = mapped_column(Float, nullable=False)
    ndvi_mean: Mapped[float] = mapped_column(Float, nullable=False)
    tree_cover_pct: Mapped[float] = mapped_column(Float, nullable=False)
    built_up_pct: Mapped[float] = mapped_column(Float, default=0.0)
    population_density: Mapped[float] = mapped_column(Float, default=0.0)
    vulnerable_sites: Mapped[int] = mapped_column(Integer, default=0)
    hotspot: Mapped[bool] = mapped_column(Boolean, default=False)
    priority_score: Mapped[float] = mapped_column(Float, default=0.0)
    trees_needed: Mapped[int] = mapped_column(Integer, default=0)
    confidence: Mapped[str] = mapped_column(String(32), default="high")  # high | medium | estimated
    data_source: Mapped[str] = mapped_column(String(32), default="s2")  # s2 | landsat | modis | s1_estimated

    ward: Mapped["Ward"] = relationship(back_populates="metrics")


class CityMetric(Base):
    __tablename__ = "city_metrics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    city_id: Mapped[str] = mapped_column(ForeignKey("cities.id", ondelete="CASCADE"), index=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), index=True)
    season: Mapped[str] = mapped_column(String(32), index=True)
    lst_mean: Mapped[float] = mapped_column(Float, nullable=False)
    rural_lst_mean: Mapped[float] = mapped_column(Float, nullable=False)
    uhi_intensity: Mapped[float] = mapped_column(Float, nullable=False)
    ndvi_mean: Mapped[float] = mapped_column(Float, nullable=False)
    hotspot_area_pct: Mapped[float] = mapped_column(Float, nullable=False)
    tree_cover_pct: Mapped[float] = mapped_column(Float, nullable=False)
    health_score: Mapped[int] = mapped_column(Integer, nullable=False)
    health_label: Mapped[str] = mapped_column(String(32), nullable=False)
    health_components: Mapped[dict] = mapped_column(JSON, default=dict)
    confidence: Mapped[str] = mapped_column(String(32), default="high")
    data_source: Mapped[str] = mapped_column(String(32), default="landsat")


class VulnerableSite(Base):
    __tablename__ = "vulnerable_sites"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ward_id: Mapped[str] = mapped_column(ForeignKey("wards.id", ondelete="CASCADE"), index=True)
    site_type: Mapped[str] = mapped_column(String(64), nullable=False)  # school | hospital | elderly_care
    name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    geometry: Mapped[dict | None] = geom_col("POINT")


class ApiCache(Base):
    __tablename__ = "api_cache"

    key: Mapped[str] = mapped_column(String(256), primary_key=True)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class AdminBoundary(Base):
    __tablename__ = "admin_boundaries"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    level: Mapped[str] = mapped_column(String(32), index=True)  # region | corporation | ward | locality
    parent_id: Mapped[str | None] = mapped_column(ForeignKey("admin_boundaries.id", ondelete="SET NULL"), index=True, nullable=True)
    source: Mapped[str] = mapped_column(String(128), nullable=False)
    license: Mapped[str] = mapped_column(String(128), default="ODbL / Open Data")
    dataset_date: Mapped[str] = mapped_column(String(32), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(128), nullable=False)
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    overlap_flagged: Mapped[bool] = mapped_column(Boolean, default=False)
    geometry: Mapped[dict | None] = geom_col("POLYGON")


class MonthlyTrend(Base):
    __tablename__ = "monthly_trends"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    city_id: Mapped[str] = mapped_column(ForeignKey("cities.id", ondelete="CASCADE"), index=True)
    year_month: Mapped[str] = mapped_column(String(16), index=True)  # YYYY-MM
    month_label: Mapped[str] = mapped_column(String(8), nullable=False)  # J, F, ...
    ndvi_mean: Mapped[float | None] = mapped_column(Float, nullable=True)
    lst_mean: Mapped[float | None] = mapped_column(Float, nullable=True)
    confidence: Mapped[str] = mapped_column(String(32), default="medium")
    data_source: Mapped[str] = mapped_column(String(64), default="modis+s2")


class Organisation(Base):
    __tablename__ = "organisations"

    organisation_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    organisation_name: Mapped[str] = mapped_column(String(256), nullable=False, index=True)
    organisation_type: Mapped[str] = mapped_column(String(64), nullable=False, default="NGO / Social Group", index=True)
    chairman_or_ceo: Mapped[str | None] = mapped_column(String(256), nullable=True)
    contact_person: Mapped[str | None] = mapped_column(String(256), nullable=True)
    address: Mapped[str | None] = mapped_column(Text, nullable=True)
    district: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    phone: Mapped[str | None] = mapped_column(String(128), nullable=True)
    email: Mapped[str | None] = mapped_column(String(256), nullable=True)
    website: Mapped[str | None] = mapped_column(String(512), nullable=True)
    work_area: Mapped[str | None] = mapped_column(Text, nullable=True)
    work_categories: Mapped[list] = mapped_column(JSON, default=list)
    bmc_association: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ward_department: Mapped[str | None] = mapped_column(String(128), nullable=True)
    source_url: Mapped[str] = mapped_column(String(512), nullable=False)
    source_page: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_verified: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    collaboration_requests: Mapped[list["CollaborationRequest"]] = relationship(
        back_populates="organisation", cascade="all, delete-orphan"
    )


class CollaborationRequest(Base):
    __tablename__ = "collaboration_requests"

    request_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("organisations.organisation_id", ondelete="CASCADE"), index=True
    )
    project_name: Mapped[str] = mapped_column(String(128), nullable=False, default="CHHAYA")
    project_location: Mapped[str] = mapped_column(String(256), nullable=False)
    activity_type: Mapped[str] = mapped_column(String(64), nullable=False)
    user_name: Mapped[str] = mapped_column(String(128), nullable=False)
    user_email: Mapped[str] = mapped_column(String(256), nullable=False)
    contact_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    request_status: Mapped[str] = mapped_column(String(32), nullable=False, default="Pending")
    email_status: Mapped[str] = mapped_column(String(64), nullable=False, default="not_sent")
    email_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    organisation: Mapped["Organisation"] = relationship(back_populates="collaboration_requests")


class FieldProject(Base):
    __tablename__ = "field_projects"

    project_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    organisation_id: Mapped[str] = mapped_column(
        ForeignKey("organisations.organisation_id", ondelete="CASCADE"), index=True
    )
    collaboration_request_id: Mapped[str | None] = mapped_column(
        ForeignKey("collaboration_requests.request_id", ondelete="SET NULL"), index=True, nullable=True
    )
    project_name: Mapped[str] = mapped_column(String(160), nullable=False)
    location: Mapped[str] = mapped_column(String(256), nullable=False)
    assigned_area_ha: Mapped[float] = mapped_column(Float, nullable=False)
    target_trees: Mapped[int] = mapped_column(Integer, nullable=False)
    start_date: Mapped[str] = mapped_column(String(32), nullable=False)
    expected_completion_date: Mapped[str] = mapped_column(String(32), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    submission_token_hash: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    token_revoked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    zones: Mapped[list["FieldZone"]] = relationship(back_populates="project", cascade="all, delete-orphan")
    updates: Mapped[list["FieldUpdate"]] = relationship(back_populates="project", cascade="all, delete-orphan")
    survival_checks: Mapped[list["SurvivalCheck"]] = relationship(
        back_populates="project", cascade="all, delete-orphan"
    )


class FieldZone(Base):
    __tablename__ = "field_zones"

    zone_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        ForeignKey("field_projects.project_id", ondelete="CASCADE"), index=True
    )
    zone_name: Mapped[str] = mapped_column(String(160), nullable=False)
    assigned_area_ha: Mapped[float] = mapped_column(Float, nullable=False)
    target_trees: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    project: Mapped["FieldProject"] = relationship(back_populates="zones")
    updates: Mapped[list["FieldUpdate"]] = relationship(back_populates="zone", cascade="all, delete-orphan")
    survival_checks: Mapped[list["SurvivalCheck"]] = relationship(
        back_populates="zone", cascade="all, delete-orphan"
    )


class FieldUpdate(Base):
    __tablename__ = "field_updates"

    update_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        ForeignKey("field_projects.project_id", ondelete="CASCADE"), index=True
    )
    zone_id: Mapped[str] = mapped_column(
        ForeignKey("field_zones.zone_id", ondelete="CASCADE"), index=True
    )
    trees_planted: Mapped[int] = mapped_column(Integer, nullable=False)
    plantation_date: Mapped[str] = mapped_column(String(32), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    photograph_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    review_status: Mapped[str] = mapped_column(String(32), nullable=False, default="Submitted", index=True)
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    project: Mapped["FieldProject"] = relationship(back_populates="updates")
    zone: Mapped["FieldZone"] = relationship(back_populates="updates")


class SurvivalCheck(Base):
    __tablename__ = "survival_checks"

    check_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        ForeignKey("field_projects.project_id", ondelete="CASCADE"), index=True
    )
    zone_id: Mapped[str | None] = mapped_column(
        ForeignKey("field_zones.zone_id", ondelete="SET NULL"), index=True, nullable=True
    )
    original_trees_planted: Mapped[int] = mapped_column(Integer, nullable=False)
    surviving_trees: Mapped[int] = mapped_column(Integer, nullable=False)
    survival_pct: Mapped[float] = mapped_column(Float, nullable=False)
    follow_up_date: Mapped[str] = mapped_column(String(32), nullable=False)
    photograph_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    project: Mapped["FieldProject"] = relationship(back_populates="survival_checks")
    zone: Mapped["FieldZone | None"] = relationship(back_populates="survival_checks")
