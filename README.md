# CHHAYA

**CHHAYA** — *Climate & Habitat Health Analytics for Urban Adaptation*.

> **Project Closure Note (Group Hackathon):**  
> This repository marks the completed **Group Hackathon** build of CHHAYA — a working full-stack urban heat-island, greening, and plantation-tracking prototype built collaboratively by our hackathon team.

---

## Implemented Features & Current Updates

1. **Overview & Sample Report (`/`)**
   - Interactive landing page introducing urban heat-island analysis, vegetation mapping, and printable/exportable sample neighborhood climate reports.
2. **Explore Your City (`/explore`)**
   - Location-centered satellite & GIS workspace powered by Google Earth Engine (`Sentinel-2` NDVI, `Landsat 8/9` Land Surface Temperature, `ESA WorldCover`, `WorldPop`), NASA GIBS overlays, and custom polygon/rectangle/circle/GeoJSON area drawing.
3. **Priority & Plantation Zones (`/priority-zones`, `/plantation-zone`)**
   - H3 hexagon priority scoring combining heat anomaly, vegetation deficit, population exposure, and vulnerable sites, plus Plantation Sustainability Scoring.
   - **Grounded AI Justification & Q&A**: Zone-level explanations and interactive Q&A backed by Groq LLM with deterministic telemetry fallbacks.
   - **Alternative Cooling Recommendations**: Site-specific non-tree cooling interventions derived from local heat, moisture, and built-up conditions.
   - **GBIF-Verified Native Tree Recommendation & Cost Estimator**: Native shade species recommendations verified against the GBIF Occurrence API, paired with an interactive plantation & 3-year maintenance cost estimator.
4. **Organisation Directory & Field Progress (`/organization`, `/ngo-submit/:token`)**
   - Searchable BMC NGO Directory 2025 with direct contact options and collaboration outreach workflows.
   - **Field Progress Tracking**: Create plantation projects linked to organisations, split projects into zones, record survival checks, and generate/revoke token-based public NGO update links (supporting photo uploads without NGO login).
5. **Responsive iOS-Style Glassmorphism × Neumorphism UI**
   - Unified light/dark design system (`frontend/src/index.css`) with frosted translucent panels/sheets, tactile neumorphic buttons/inputs, mobile bottom navigation dock, and responsive breakpoints (`320px+` mobile through `xl` desktop).

---

## Project Structure

```text
CHHAYA-PROJECT/
├── CHHAYA_Project_Context.md        # Shared project context & technical brief
├── backend/                         # FastAPI + SQLAlchemy + GEE/GIS services
│   ├── alembic/                     # Database migrations
│   ├── app/
│   │   ├── api/v1/                  # Local, priority-zone, org & field-progress routes
│   │   ├── db/                      # Models & session setup
│   │   ├── pipeline/                # Earth Engine & raster/COG pipelines
│   │   └── services/                # Cooling engine, AI interpreter, GBIF tree recommender
│   ├── tests/                       # Pytest suite
│   └── pyproject.toml
├── frontend/                        # React + TypeScript + Vite + Tailwind CSS v4
│   ├── public/                      # Static assets and imagery
│   ├── src/
│   │   ├── app/                     # Pages (Home, Explore, PriorityZones, Organization, NgoFieldSubmit)
│   │   ├── components/              # Map, nav, charts, Field Progress, Tree & Cooling sections
│   │   ├── services/                # Typed backend API client
│   │   └── index.css                # Shared iOS-style glassmorphism x neumorphism tokens
│   └── package.json
└── README.md
```

---

## Running Locally

### Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e .
uvicorn app.main:app --reload --port 8000
```

### Frontend

```powershell
cd frontend
npm install
npm run dev
```

To create a production build:

```powershell
cd frontend
npm run build
```
