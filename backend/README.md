# CHHAYA Backend

Geospatial FastAPI backend for urban heat (LST), vegetation (NDVI), hotspot wards, and tree-planting planning across Indian cities.

## Quick Start (Local SQLite Fallback)
```bash
cd backend
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
cp .env.example .env
python -m app.scripts.seed
uvicorn app.main:app --reload
```
OpenAPI docs: `http://localhost:8000/docs`

## Docker (PostgreSQL + PostGIS)
```bash
cd backend
docker compose up --build
```

## Google Earth Engine Setup
1. Create a Google Cloud Project and enable the **Earth Engine API**.
2. **Local dev:** run `earthengine authenticate` and set `GEE_PROJECT=<your-project-id>` in `.env`.
3. **Server/CI:** create a Service Account with Earth Engine permissions, download the JSON key (never commit it), and set `GEE_SERVICE_ACCOUNT` and `GEE_KEY_FILE` in `.env`.

## Running the Satellite Pipeline
```bash
python -m app.pipeline run --city Mumbai --season summer
```

## Adding a New City
1. Add `{city_id}.geojson` (EPSG:4326) to `backend/data/boundaries/`.
2. Register the city metadata in `CITY_META` in `app/scripts/seed.py` and run `python -m app.scripts.seed`.
3. Run the pipeline: `python -m app.pipeline run --city <CityId> --season summer`.

## Tuning Priority Weights
Adjust `PRIORITY_WEIGHT_LST`, `PRIORITY_WEIGHT_NDVI`, `PRIORITY_WEIGHT_POP`, and `PRIORITY_WEIGHT_VULNERABLE` in `.env` (default: `0.40 / 0.30 / 0.20 / 0.10`).
