"""Region-aware analysis periods.

India uses meteorological seasons. Elsewhere the UI offers last 90 days
and last 12 months. Callers may still request India season names for any
lat/lng; those windows stay calendar-based.
"""

from datetime import datetime, timedelta, timezone

# min lon, min lat, max lon, max lat — coarse envelope of the Indian subcontinent
INDIA_BBOX = (68.0, 6.5, 97.5, 37.5)

INDIA_SEASONS: dict[str, tuple[int, int]] = {
    "summer": (3, 5),  # Mar–May
    "monsoon": (6, 9),  # Jun–Sep
    "winter": (10, 2),  # Oct–Feb
}

INDIA_PERIODS = ("summer", "monsoon", "winter")
ELSEWHERE_PERIODS = ("last_90_days", "last_12_months")


def in_india(lat: float, lng: float) -> bool:
    min_lon, min_lat, max_lon, max_lat = INDIA_BBOX
    return min_lon <= lng <= max_lon and min_lat <= lat <= max_lat


def periods_for_location(lat: float, lng: float) -> tuple[str, ...]:
    return INDIA_PERIODS if in_india(lat, lng) else ELSEWHERE_PERIODS


def default_period(lat: float, lng: float) -> str:
    periods = periods_for_location(lat, lng)
    return periods[0]


def resolve_period_dates(
    period: str,
    year: int | None = None,
    lat: float | None = None,
    lng: float | None = None,
) -> tuple[str, str]:
    now = datetime.now(timezone.utc)
    yr = year or now.year
    p = (period or "").lower().replace(" ", "_")

    if lat is not None and lng is not None and not in_india(lat, lng):
        if p in ("summer", "monsoon", "winter"):
            p = "last_90_days"

    if p in ("year", "last_12_months", "last12months"):
        return (now - timedelta(days=365)).strftime("%Y-%m-%d"), now.strftime("%Y-%m-%d")
    if p in ("last_90_days", "last90days", "90d"):
        return (now - timedelta(days=90)).strftime("%Y-%m-%d"), now.strftime("%Y-%m-%d")
    if p == "summer":
        if year is None and now.month < 3:
            yr -= 1
        return f"{yr}-03-01", f"{yr}-05-31"
    if p == "monsoon":
        if year is None and now.month < 6:
            yr -= 1
        return f"{yr}-06-01", f"{yr}-09-30"
    if p == "winter":
        return f"{yr - 1}-10-01", f"{yr}-02-28"
    return (now - timedelta(days=90)).strftime("%Y-%m-%d"), now.strftime("%Y-%m-%d")
