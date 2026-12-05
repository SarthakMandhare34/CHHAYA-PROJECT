from contextlib import asynccontextmanager
import logging
import logging.handlers
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from app.rate_limit import limiter

from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.api.v1.field_progress_routes import router as field_progress_router
from app.api.v1.local_routes import router as local_router
from app.api.v1.org_routes import router as org_router
from app.api.v1.routes import router as v1_router
from app.config import get_settings
from app.pipeline.gee_client import get_ee_status, init_ee
from app.scripts.import_ngos import ensure_organisations_seeded

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)

# Dedicated timing log: one JSON line per request/tile, written to data/timing.log
_timing_log_path = Path(__file__).resolve().parents[2] / "data" / "timing.log"
_timing_log_path.parent.mkdir(parents=True, exist_ok=True)
_timing_handler = logging.FileHandler(_timing_log_path, encoding="utf-8")
_timing_handler.setFormatter(logging.Formatter("%(message)s"))
_timing_logger = logging.getLogger("app.timing")
_timing_logger.setLevel(logging.INFO)
_timing_logger.addHandler(_timing_handler)
_timing_logger.propagate = False

@asynccontextmanager
async def lifespan(_app: FastAPI):
    startup_logger = logging.getLogger(__name__)
    try:
        ensure_organisations_seeded()
    except Exception as exc:
        startup_logger.warning("Organisation directory auto-seed skipped: %s", exc)
    try:
        init_ee()
    except Exception as exc:
        startup_logger.warning("GEE startup check: %s", exc)
    startup_logger.info("CHHAYA startup diagnostics — GEE status: %s", get_ee_status())
    yield
    startup_logger.info("CHHAYA backend shutting down cleanly.")


app = FastAPI(
    title="CHHAYA Geospatial API",
    version="0.1.0",
    description="Urban heat and greenery assistant — location-centred NDVI and temperature analysis",
    docs_url="/docs",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.frontend_origin.split(",") if o.strip()],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["*"],
)

app.include_router(v1_router)
app.include_router(local_router)
app.include_router(org_router)
app.include_router(field_progress_router)


@app.get("/")
@limiter.limit("60/minute")
def root(request: Request):
    return {"service": "chhaya-backend", "docs": "/docs", "health": "/api/v1/health"}
