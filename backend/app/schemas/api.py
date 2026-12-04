from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ResponseMeta(BaseModel):
    period: str | None = None
    season: str = "summer"
    period_start: str | None = None
    period_end: str | None = None
    image_dates: list[str] | dict[str, Any] | None = None
    satellites: list[str] = Field(default_factory=list)
    scene_count: int | None = None
    generated_at: datetime
    confidence: str = "unavailable"
    clean_obs_mean: float | None = None
    cloud_free_fraction: float | None = None
    obs3_fraction: float | None = None
    clean_obs_share: float | None = None
    lst_confidence: str = "unavailable"
    lst_clean_obs_mean: float | None = None
    lst_cloud_free_fraction: float | None = None
    lst_obs3_fraction: float | None = None
    lst_clean_obs_share: float | None = None
    data_source: str = "none"
    stale: bool = False


class CityOut(BaseModel):
    id: str
    name: str
    state: str
    centroid: list[float]
    bbox: list[float]
    zoom: float
    last_updated: datetime | None = None


class CitiesResponse(BaseModel):
    meta: ResponseMeta
    cities: list[CityOut]


class CitySummaryResponse(BaseModel):
    meta: ResponseMeta
    city_id: str
    lst_mean: float
    rural_lst_mean: float
    uhi_intensity: float
    ndvi_mean: float
    hotspot_area_pct: float
    tree_cover_pct: float
    health_score: int
    health_label: str
    health_components: dict[str, float]


class WardDetailResponse(BaseModel):
    meta: ResponseMeta
    ward_id: str
    name: str
    city_id: str
    lst_celsius: float
    mean_ndvi: float
    hotspot: bool
    priority_score: float
    trees_needed: int
    tree_cover_pct: float
    population_density: float
    vulnerable_sites: int
    city_avg_lst: float
    city_avg_ndvi: float
    recommendation: str
    series_12m: list[dict[str, Any]]


class HotspotItem(BaseModel):
    ward_id: str
    name: str
    lst_celsius: float
    mean_ndvi: float
    priority_score: float
    trees_needed: int
    confidence: str
    data_source: str


class HotspotsResponse(BaseModel):
    meta: ResponseMeta
    items: list[HotspotItem]


class PriorityZoneItem(BaseModel):
    ward_id: str
    name: str
    priority_score: float
    lst_celsius: float
    mean_ndvi: float
    trees_needed: int
    vulnerable_sites: int
    confidence: str
    data_source: str


class PriorityZonesResponse(BaseModel):
    meta: ResponseMeta
    total: int
    limit: int
    offset: int
    items: list[PriorityZoneItem]


class TrendPoint(BaseModel):
    month: str
    ndvi: float
    temp: float
    confidence: str = "medium"
    data_source: str = "modis"


class TrendResponse(BaseModel):
    meta: ResponseMeta
    city_id: str
    available: bool = False
    note: str | None = None
    points: list[TrendPoint]


class MethodResponse(BaseModel):
    meta: ResponseMeta
    datasets: list[dict[str, str]]
    priority_formula: str
    priority_weights: dict[str, float]
    tree_assumptions: dict[str, float]
    limitations: list[str]


def make_local_meta(
    period: str,
    *,
    confidence: str = "unavailable",
    clean_obs_mean: float | None = None,
    cloud_free_fraction: float | None = None,
    obs3_fraction: float | None = None,
    clean_obs_share: float | None = None,
    lst_confidence: str = "unavailable",
    lst_clean_obs_mean: float | None = None,
    lst_cloud_free_fraction: float | None = None,
    lst_obs3_fraction: float | None = None,
    lst_clean_obs_share: float | None = None,
    data_source: str = "none",
    satellites: list[str] | None = None,
    scene_count: int = 0,
    image_dates: list[str] | dict[str, Any] | None = None,
    period_start: str | None = None,
    period_end: str | None = None,
    stale: bool = False,
) -> ResponseMeta:
    from datetime import timezone

    return ResponseMeta(
        period=period,
        season=period,
        period_start=period_start,
        period_end=period_end,
        image_dates=image_dates or [],
        satellites=satellites or [],
        scene_count=scene_count,
        generated_at=datetime.now(timezone.utc),
        confidence=confidence,
        clean_obs_mean=clean_obs_mean,
        cloud_free_fraction=cloud_free_fraction,
        obs3_fraction=obs3_fraction,
        clean_obs_share=clean_obs_share,
        lst_confidence=lst_confidence,
        lst_clean_obs_mean=lst_clean_obs_mean,
        lst_cloud_free_fraction=lst_cloud_free_fraction,
        lst_obs3_fraction=lst_obs3_fraction,
        lst_clean_obs_share=lst_clean_obs_share,
        data_source=data_source,
        stale=stale,
    )


class LocalSummaryResponse(BaseModel):
    meta: ResponseMeta
    lat: float
    lng: float
    radius_km: float
    name: str | None = None
    suburb_name: str | None = None
    cache_key: str
    h3_res: int
    periods: list[str]
    ndvi_mean: float | None = None
    ndvi_min: float | None = None
    ndvi_max: float | None = None
    tree_cover_pct: float | None = None
    bare_or_built_pct: float | None = None
    tree_cover_goal_pct: float = 33.0
    lst_mean: float | None = None
    lst_min: float | None = None
    lst_p90: float | None = None
    lst_max: float | None = None
    water_dominated: bool = False
    water_fraction: float | None = None
    notice: str | None = None
    hotspot_share: float | None = None
    health_score: int | None = None
    health_components: dict[str, Any] = Field(default_factory=dict)
    vs_surroundings: dict[str, Any] = Field(default_factory=dict)
    units_count: int = 0
    monsoon_notice: str | None = None


class LocalHotspotsResponse(BaseModel):
    meta: ResponseMeta
    items: list[dict[str, Any]] = Field(default_factory=list)
    note: str | None = "Hotspot detection is filled in Stage 3."


class LocalPriorityZonesResponse(BaseModel):
    meta: ResponseMeta
    total: int = 0
    items: list[dict[str, Any]] = Field(default_factory=list)
    note: str | None = "Priority planting zones are filled in Stage 4."


class LocalCorrelationResponse(BaseModel):
    meta: ResponseMeta
    points: list[dict[str, Any]] = Field(default_factory=list)
    trend: dict[str, Any] | None = None
    r: float | None = None
    r_squared: float | None = None
    note: str | None = "NDVI vs LST correlation is filled in Stage 3."
