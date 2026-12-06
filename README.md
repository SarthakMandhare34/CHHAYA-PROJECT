# CHHAYA

**CHHAYA** — *Climate & Habitat Health Analytics for Urban Adaptation*

> **Project Closure — Group Hackathon Submission**  
> This repository marks the completed **Group Hackathon** build of **CHHAYA** — an end-to-end geospatial urban heat-island, vegetation intelligence, native tree planning, and field-plantation tracking platform.

---

## Overview

Rapid urbanization replaces vegetation and permeable surfaces with heat-absorbing concrete and asphalt, intensifying urban heat islands. **CHHAYA** bridges satellite Earth observation with municipal and NGO plantation execution by turning live remote-sensing data into ranked greening zones, biodiversity-verified species plans, budget estimates, and trackable field projects.

---

## Core Implemented Modules

### 1. Overview & Printable Climate Report (`/`)
- Interactive landing experience explaining heat analysis (LST), vegetation mapping (NDVI), and smart plantation planning.
- Interactive **Sample Analysis Report** modal with print/PDF export.

### 2. Explore Your City (`/explore`)
- **Location-Centered Satellite Analysis** using Google Earth Engine (`COPERNICUS/S2_SR_HARMONIZED` NDVI, `LANDSAT/LC08` & `LC09` Land Surface Temperature, `ESA/WorldCover/v200`, `WorldPop/GP/100m/pop`).
- **NASA GIBS & Scene Inspector** with temporal date selection and swipe comparison.
- **Custom Area Drawing & Upload** (`Polygon`, `Rectangle`, `Circle`, or `GeoJSON` up to 2 MB) for live on-the-fly heat and vegetation metrics.
- **Data & Source Verification Card** linking directly to Copernicus, NASA Worldview, Open-Meteo, and Nominatim feeds.

### 3. Priority & Plantation Zones (`/priority-zones`, `/plantation-zone`)
- **H3 Hexagon Priority Scoring** combining Heat Anomaly (40%), Vegetation Deficit (30%), Population Exposure (20%), and Vulnerable Sites (10%) alongside **Plantation Sustainability Scoring**.
- **Grounded CHAAYA AI Advisor & Q&A** powered by Groq LLM with deterministic satellite-telemetry fallbacks.
- **Alternative Cooling Recommendations** tailored to local surface heat, moisture, and built-up density.
- **GBIF-Verified Native Tree Recommendation & Cost Estimator**: Native shade species matched to local biogeography and verified via the **GBIF Occurrence API**, paired with an interactive sapling count, tree-guard, and 3-year maintenance cost estimator.

### 4. Organisation Directory & Field Progress (`/organization`, `/ngo-submit/:token`)
- **BMC NGO Directory 2025**: Searchable, filterable directory with direct email/phone/website actions and collaboration outreach.
- **Field Progress Module**:
  - Create plantation projects linked to organisations (`field_projects`), divide projects into sub-zones (`field_zones`), log field updates (`field_updates`), and record survival checks (`survival_checks`).
  - **Tokenized Public NGO Update Links**: Shareable, revocable, login-free submission portal (`/ngo-submit/:token`) supporting zone progress updates, survival checks, and validated photo uploads.

### 5. Responsive iOS-Style Glassmorphism × Neumorphism UI
- Consistent frosted translucent panels/sheets, tactile neumorphic controls, dark/light theme support, and responsive layouts from `320px` mobile (with bottom navigation dock and safe-area insets) through `xl` dual-panel desktop views.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, MapLibre GL, Lucide React, React Router 7
- **Backend:** FastAPI, SQLAlchemy, Alembic, Pydantic Settings, Google Earth Engine (`earthengine-api`), H3, Shapely, Rasterio, Rio-Tiler, HTTPX
- **Database:** SQLite (`chhaya_local.db` for local/prototype runs) / PostgreSQL + PostGIS support

---

## Project Structure

```text
CHHAYA-PROJECT/
├── CHHAYA_Project_Context.md        # Project brief & hackathon implementation status
├── CHHAYA_Explore_Technical_Audit.docx
├── backend/
│   ├── alembic/                     # Database migrations
│   ├── app/
│   │   ├── api/v1/                  # Explore, priority-zone, org & field-progress routes
│   │   ├── db/                      # ORM models & session configuration
│   │   ├── pipeline/                # Earth Engine & raster pipelines
│   │   └── services/                # Cooling engine, AI Q&A, GBIF tree recommender, geocoder
│   ├── tests/                       # Pytest test suite
│   ├── .env.example                 # Sanitized backend environment template
│   └── pyproject.toml
├── frontend/
│   ├── public/                      # Static assets
│   ├── src/
│   │   ├── app/                     # Pages (Home, Explore, PriorityZones, Organization, NgoFieldSubmit)
│   │   ├── components/              # Maps, Nav, Charts, Field Progress, Tree & Cooling sections
│   │   ├── services/                # Typed API client
│   │   └── index.css                # Shared iOS-style glassmorphism x neumorphism tokens
│   ├── .env.example                 # Frontend environment template
│   └── package.json
└── README.md
```

---

## Running Locally

### 1. Configure Environment
Copy `backend/.env.example` to `backend/.env` and fill in your own keys (`GEE_PROJECT`, optional `GROQ_API_KEY`, optional `SMTP_*`). *(All `.env` templates in this repository are sanitized with no embedded secrets.)*

### 2. Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e .
uvicorn app.main:app --reload --port 8000
```

### 3. Frontend
```powershell
cd frontend
npm install
npm run dev
```

---

## Verification Summary (Final Hackathon Build)
- **Backend offline tests** (`pytest -m "not integration" -q`): `85 passed`
- **Backend critical lint** (`ruff check app --select E9,F`): `All checks passed`
- **Frontend TypeScript** (`npx tsc --noEmit`): `0 errors`
- **Frontend unit tests** (`npm test -- --run`): `12 passed`
- **Frontend production build** (`npm run build`): `2232 modules transformed`

---

## Contributors
Built collaboratively by **Sarthak Mandhare** (`SarthakMandhare34`) & **Shivam Yadav** (`Shivam98-cd`) for our **Group Hackathon** submission.
