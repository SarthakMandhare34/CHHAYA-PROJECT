# CHHAYA --- Project Context & Technical Brief

> **Purpose of this document:** Give any developer, designer, teammate,
> evaluator, or AI assistant enough context to understand the CHHAYA
> project and continue working on it without relying on earlier
> conversations.
>
> **Document status:** Working project brief. It separates the core
> concept and explored work from proposed features and technologies that
> have not yet been confirmed or implemented.

------------------------------------------------------------------------

## 1. Project identity

**Project name:** CHHAYA

**Project domain:** Urban sustainability, climate resilience, geospatial
analysis, and green infrastructure planning.

**One-line description:**\
CHHAYA is a data-driven platform that helps cities identify urban heat
hotspots and vegetation gaps, prioritize areas for greening, locate
potentially suitable plantation spaces, and monitor plantation progress
and impact.

**Core idea:** Convert satellite and supporting geographic data into
practical, location-specific recommendations for improving urban green
cover and reducing heat exposure.

**Pilot geography discussed:** Selected areas of Mumbai, Maharashtra,
India. The exact pilot wards, boundaries, and study period are not yet
finalized.

------------------------------------------------------------------------

## 2. Problem statement

Rapid urbanization and concretization replace vegetation and permeable
surfaces with buildings, roads, pavements, and other heat-absorbing
materials. Reduced tree cover and green space can contribute to higher
land-surface temperatures, localized urban heat hotspots, lower
environmental comfort, and greater demand for cooling.

Plantation initiatives may not always be directed to the locations where
they could provide the greatest benefit. Decision-makers may lack a
unified, evidence-based view of:

-   Which locations experience relatively high surface temperatures.
-   Which locations have low or declining vegetation cover.
-   Which areas should receive priority for greening interventions.
-   Where plantation may be physically feasible.
-   Which native tree species may be appropriate for a location.
-   How plantation work, survival, and environmental impact can be
    monitored.

CHHAYA aims to connect environmental analysis with actionable planning
and monitoring.

### Problem statement (short version)

Urban concretization and declining green cover contribute to urban heat.
CHHAYA uses geospatial and environmental data to identify heat- and
vegetation-stressed areas, prioritize feasible greening opportunities,
and help track plantation outcomes.

------------------------------------------------------------------------

## 3. Goals and objectives

1.  **Map urban heat patterns:** Identify locations with relatively high
    land-surface temperature (LST).
2.  **Measure vegetation condition:** Use vegetation indices such as
    NDVI to understand green-cover patterns.
3.  **Identify priority areas:** Combine heat and vegetation information
    to rank locations for further investigation.
4.  **Find potential plantation locations:** Highlight open or
    potentially suitable spaces for field verification.
5.  **Support plantation planning:** Provide guidance on locally
    suitable/native tree species, subject to ecological and municipal
    validation.
6.  **Estimate resources:** Help estimate plantation quantities,
    indicative budgets, and maintenance requirements.
7.  **Coordinate implementation:** Provide a way to record responsible
    organizations, agencies, NGOs, or CSR partners if that module is
    adopted.
8.  **Monitor outcomes:** Track geo-tagged plantation records, progress,
    survival, and changes in environmental indicators over time.
9.  **Communicate findings:** Present maps, indicators, priorities, and
    reports in an understandable dashboard.

------------------------------------------------------------------------

## 4. Intended users and stakeholders

Potential users include:

-   Municipal corporations and urban-planning departments.
-   Environmental and sustainability teams.
-   NGOs and community-based organizations.
-   CSR teams and plantation partners.
-   Researchers, students, and environmental analysts.
-   Project administrators who record and monitor plantation activities.

The final user roles, permissions, and access levels still need to be
defined.

------------------------------------------------------------------------

## 5. Main system workflow

The intended end-to-end workflow is:

1.  **Choose an area:** Select a city, ward, neighborhood, or geographic
    boundary.
2.  **Collect data:** Obtain satellite imagery and relevant supporting
    datasets.
3.  **Process imagery:** Prepare imagery, calculate vegetation
    indicators, and derive or obtain surface-temperature information.
4.  **Analyze the area:** Compare heat patterns, vegetation condition,
    land use, and other available context.
5.  **Prioritize locations:** Rank grid cells or zones that may need
    greening attention.
6.  **Check feasibility:** Identify candidate open spaces and verify
    them using reliable land data and field inspection.
7.  **Plan interventions:** Recommend possible tree species, plantation
    quantities, and indicative costs after local validation.
8.  **Record implementation:** Store plantation activity, responsible
    organization, date, and geographic coordinates if implementation
    tracking is included.
9.  **Monitor:** Update progress, survival, maintenance, and
    environmental indicators.
10. **Report:** Show maps, priority areas, implementation status, and
    observed changes.

**Important:** A satellite-derived priority area is a planning lead, not
proof that a tree can or should be planted at that exact point. Land
ownership, underground utilities, road safety, building setbacks, soil,
water access, permissions, and local ecology must be checked.

------------------------------------------------------------------------

## 6. Environmental data and analysis

### 6.1 NDVI --- vegetation indicator

**NDVI** stands for **Normalized Difference Vegetation Index**. It is
calculated from the near-infrared (NIR) and red bands of satellite
imagery:

`NDVI = (NIR - Red) / (NIR + Red)`

For Sentinel-2: - Red is commonly represented by **Band 4 (B4)**. -
Near-infrared is commonly represented by **Band 8 (B8)** for the
standard 10 m NDVI workflow.

NDVI values generally range from -1 to +1. Higher positive values often
indicate greener, more actively vegetated surfaces; values near zero may
indicate bare soil or built surfaces; negative values can be associated
with water, cloud, shadow, or other non-vegetated features.
Interpretation depends on the surface, season, image quality, and
processing choices.

**Exploration already discussed:** Sentinel-2 imagery and NDVI
calculation were explored in Google Earth Engine. One sample regional
mean returned during that exploration was:

`NDVI = 0.2909842557225702`

This is a result from a particular analysis run, not a permanent
project-wide value. Its meaning depends on the selected region, date
range, cloud masking, and aggregation method.

### 6.2 Land Surface Temperature (LST)

LST represents the temperature of the land surface observed or estimated
by a satellite sensor. It is not the same as air temperature measured by
a weather station or the exact temperature experienced by a person at
street level.

Potential data source discussed: - Landsat 8/9 thermal imagery and
derived land-surface temperature products.

LST analysis should document: - Satellite/product and processing
method. - Acquisition date and local season. - Cloud and shadow
filtering. - Spatial resolution and any resampling. - Units and
conversion steps. - Limitations when interpreting surface temperature as
human heat exposure.

### 6.3 Supporting datasets

Potential supplementary layers include:

-   Land use / land cover.
-   Building density and impervious surfaces.
-   Roads and public spaces.
-   Parks and existing green spaces.
-   Population density and vulnerable populations, where reliable and
    appropriate data are available.
-   Meteorological observations.
-   Administrative boundaries and ward boundaries.
-   Water availability or other plantation feasibility information, if
    accessible.

These are candidate data sources, not all confirmed or acquired.

### 6.4 Heat and vegetation priority scoring

A possible approach is to normalize heat and vegetation-deficit measures
and combine them into a priority score.

Illustrative formula discussed:

`Priority Score = 0.6 × Heat Score + 0.4 × Vegetation Deficit Score`

Where: - **Heat Score:** normalized measure in which higher values
represent relatively hotter locations. - **Vegetation Deficit Score:**
normalized measure in which higher values represent lower vegetation
cover.

**The 0.6 / 0.4 weights are illustrative only. They have not been
validated or finalized.** The scoring method should be tested,
documented, and reviewed with domain experts. Other factors such as
population vulnerability, land availability, and feasibility may later
be included.

### 6.5 Candidate plantation-site identification

The analysis may highlight low-vegetation or high-priority areas and
overlay them with open-space or land-use information to find candidate
locations.

Do not treat low NDVI alone as evidence that a site is available for
plantation. A low-NDVI pixel may represent a road, building,
construction site, industrial land, or private property. Candidate sites
require additional spatial checks and field verification.

------------------------------------------------------------------------

## 7. Proposed product modules / pages

The following is a suggested information architecture for the web
application. It is a design proposal, not a statement that these pages
have already been built.

### 7.1 Landing page

-   Explain the urban heat and green-cover problem.
-   Introduce CHHAYA and its purpose.
-   Show a concise overview of the analysis process.
-   Display selected project indicators or example insights.
-   Provide clear navigation to the dashboard and map.

### 7.2 Dashboard

-   Summary indicators for the selected area.
-   Average or distribution of LST, with date and units.
-   NDVI summary and vegetation coverage indicators.
-   Number of identified priority zones.
-   Plantation activity and survival indicators, if monitoring data
    exists.
-   Charts showing comparisons across areas or dates.

### 7.3 Map and geospatial analysis

-   Interactive map with a selectable area or ward.
-   NDVI layer.
-   LST / heat layer.
-   Priority-zone layer.
-   Existing green-space and land-use layers where available.
-   Legend, layer controls, date selection, and area information.
-   Ability to inspect a selected location or grid cell.

### 7.4 Priority areas / plantation recommendations

-   Ranked list or map of priority zones.
-   Reason a zone is prioritized.
-   Supporting heat and vegetation indicators.
-   Candidate open spaces, clearly marked as requiring verification.
-   Possible native species guidance after local ecological validation.
-   Indicative resource or budget estimates if reliable inputs are
    available.

### 7.5 Plantation and implementation tracking

-   Record plantation activities.
-   Capture location, date, species, quantity, and implementing
    organization.
-   Add geo-tagged records or field updates.
-   Track maintenance and survival status.
-   Keep an audit trail of updates.

### 7.6 Reports

-   Generate area-wise summaries.
-   Export maps, charts, and key indicators.
-   Compare selected periods where comparable data exists.
-   Clearly show data dates, sources, assumptions, and limitations.

### 7.7 Administration (optional)

-   Manage users and roles.
-   Manage geographic areas and reference data.
-   Review submitted plantation records.
-   Maintain data-source and processing metadata.

------------------------------------------------------------------------

## 8. UI / UX direction

The interface should feel like a credible environmental analytics
product rather than a generic AI-generated dashboard.

**Preferred direction discussed:** - Light / lightish theme. - Clean,
professional, modern interface. - Easy to understand for both technical
and non-technical users. - Responsive across desktop, tablet, and
mobile. - Map and analysis views should remain readable on smaller
screens. - Use clear labels, units, legends, dates, and explanations. -
Avoid excessive gradients, decorative effects, crowded cards, and
unnecessary animation. - Use consistent spacing, typography, colors, and
reusable components.

Suggested visual direction: - Light neutral background. - White or
near-white content cards. - Green as the primary environmental accent. -
Dark slate text for readability. - Accessible contrast and clear status
indicators.

The final color palette, typography, component library, and Figma design
system are not yet locked.

------------------------------------------------------------------------

## 9. Technology stack

The project's final implementation stack has **not been confirmed**. The
following technologies have been discussed as possible choices and
should be treated as proposals until the team selects and implements
them.

  -----------------------------------------------------------------------
  Layer                   Possible technology     Potential role
  ----------------------- ----------------------- -----------------------
  UI / frontend           React.js                Responsive web
                                                  interface

  Styling                 CSS, Tailwind CSS, or a Layout and visual
                          component system        styling

  Mapping                 Leaflet with            Interactive maps and
                          OpenStreetMap           geographic layers

  Backend / API           Python with FastAPI     Application APIs and
                                                  business logic

  Data processing         Python, Pandas, NumPy   Tabular analysis and
                                                  calculations

  Geospatial processing   GeoPandas, Rasterio     Vector and raster
                                                  processing

  Machine learning        scikit-learn, if        Modeling or
                          justified               prioritization
                                                  experiments

  Visualization           Plotly                  Charts and interactive
                                                  plots

  Spatial database        PostgreSQL with PostGIS Store geographic and
                                                  application data

  Satellite analysis      Google Earth Engine     Access and process
                                                  supported satellite
                                                  datasets

  Prototyping / initial   Streamlit (optional)    Rapid analytical
  demo                                            prototype
  -----------------------------------------------------------------------

### Google services and cloud components

Google-related services have been raised as technologies to consider.
Their exact roles and adoption are still undecided.

Possible options, depending on architecture: - **Google Earth Engine:**
satellite imagery access and geospatial computation. - **Google Cloud
Console:** project, API, credentials, and cloud-resource management. -
**Google Maps Platform:** map services if its features and licensing are
needed; not required if using Leaflet and OpenStreetMap. - **Firebase
Authentication:** user sign-in if Firebase is selected. - **Firebase /
Firestore:** possible application data or real-time features for a
suitable architecture. - **Google Cloud Storage:** possible storage for
generated files, imagery outputs, or reports. - **Google Cloud Run:**
possible hosting for backend services.

Do not add all these services automatically. Select only the services
needed for the final architecture, and verify current pricing, quotas,
licensing, and data policies before deployment.

### Architecture principle

Keep the responsibilities separate: - Frontend handles user interaction
and visualization. - Backend handles application logic, validation, and
controlled data access. - Geospatial processing handles imagery and
spatial analysis. - Database stores application records and spatial
data. - External data providers supply satellite, map, weather, or
administrative datasets.

The exact deployment architecture and integrations remain open
decisions.

------------------------------------------------------------------------

## 10. Data model --- initial entities to consider

A possible starting point for database planning:

-   **User:** identity, role, and access permissions.
-   **Area:** city, ward, neighborhood, or study boundary.
-   **SatelliteObservation:** source, acquisition date, bands/product,
    processing metadata.
-   **AnalysisResult:** area/grid identifier, NDVI, LST, derived scores,
    and analysis date.
-   **PriorityZone:** geometry, score, ranking, and reasons for
    priority.
-   **CandidateSite:** geometry, possible land-use type, feasibility
    status, and verification notes.
-   **SpeciesReference:** species name, native status, ecological
    requirements, and trusted reference source.
-   **PlantationRecord:** location, species, quantity, date, and
    implementing organization.
-   **MonitoringUpdate:** survival status, maintenance, field
    observations, timestamp, and evidence.
-   **Organization:** agency, NGO, community group, or CSR partner.
-   **Report:** selected area, period, generated output, and metadata.

This is a conceptual model only. Fields, relationships, privacy
controls, and database design need to be finalized.

------------------------------------------------------------------------

## 11. Expected outputs

Depending on available data and completed modules, CHHAYA may produce:

-   NDVI maps and vegetation summaries.
-   Land-surface temperature maps.
-   Heat and vegetation-priority maps.
-   Ranked priority zones.
-   Candidate plantation-site maps for field verification.
-   Species and resource-planning guidance.
-   Indicative plantation budgets.
-   Implementation and organization-allocation records.
-   Geo-tagged plantation monitoring records.
-   Survival and progress summaries.
-   Downloadable reports and visual dashboards.

The system should distinguish measured data, derived estimates,
recommendations, and user-entered implementation records.

------------------------------------------------------------------------

## 12. Advantages / potential value

-   Helps make greening decisions more evidence-based.
-   Brings heat and vegetation information into one workflow.
-   Makes priority areas easier to communicate through maps.
-   Can help direct limited resources toward areas needing further
    attention.
-   Creates a potential link between analysis, planning, implementation,
    and monitoring.
-   Provides a repeatable way to compare environmental indicators over
    time, when comparable data is available.
-   Can improve transparency by recording sources, dates, assumptions,
    and implementation updates.

These are intended benefits. Actual impact must be evaluated through a
pilot and reliable outcome data.

------------------------------------------------------------------------

## 13. Limitations, risks, and safeguards

1.  **LST is not air temperature:** Satellite surface temperature must
    not be presented as exact street-level air temperature or personal
    heat exposure.
2.  **Clouds and image quality:** Clouds, shadows, haze, and missing
    observations can affect satellite analysis.
3.  **Temporal variation:** NDVI and LST vary by season, weather,
    acquisition time, and land conditions. Comparisons must use suitable
    dates and methods.
4.  **Spatial resolution:** A satellite pixel may contain a mixture of
    roads, buildings, trees, and soil. It does not always describe a
    single real-world site.
5.  **Plantation feasibility:** Satellite data cannot establish
    ownership, permission, underground utilities, soil condition, water
    access, or public safety.
6.  **Species suitability:** Tree recommendations require local
    ecological expertise and consideration of native status, root
    behavior, canopy, water needs, and maintenance.
7.  **Data availability:** Ward boundaries, population data, land-use
    data, and field records may be incomplete or outdated.
8.  **Model / score uncertainty:** Priority weights and thresholds need
    validation; a score is a decision-support aid, not an objective
    truth.
9.  **Implementation dependency:** Plantation success depends on
    permissions, funding, watering, maintenance, community
    participation, and responsible organizations.
10. **Impact attribution:** A change in NDVI or LST cannot automatically
    be attributed to a particular plantation activity without a careful
    evaluation design.

The platform should communicate uncertainty and avoid claiming that it
can independently guarantee temperature reduction or plantation success.

------------------------------------------------------------------------

## 14. Current progress and known decisions

Based on the project discussions so far:

### Discussed / explored

-   The project name **CHHAYA** has been adopted in the recent project
    discussion.
-   The core concept is an urban heat and green-infrastructure planning
    platform addressing concretization and declining green cover.
-   Sentinel-2 and NDVI calculation have been explored using Google
    Earth Engine.
-   A sample mean NDVI result of `0.2909842557225702` was observed for
    one selected analysis region.
-   The team has discussed identifying locations where plantation may be
    required.
-   A light, user-friendly, responsive web UI is preferred.
-   The team has discussed the frontend, backend, APIs, databases,
    Google services, advantages, and limitations for project
    documentation and presentation.

### Proposed, not confirmed as implemented

-   Landsat-based LST analysis.
-   Combined heat / vegetation priority scoring.
-   React frontend and FastAPI backend.
-   PostgreSQL/PostGIS database.
-   Leaflet / OpenStreetMap map interface.
-   NGO / CSR coordination module.
-   Native tree recommendations and budget estimation.
-   Geo-tagged plantation survival monitoring.
-   Mumbai pilot boundary and exact study area.

### Still unknown / decisions required

-   Final problem-statement wording and project scope.
-   Exact city, ward, or study boundary and analysis dates.
-   Whether LST processing is already implemented.
-   Final satellite products, preprocessing, cloud masking, and
    validation approach.
-   Final priority-scoring formula and weights.
-   How candidate plantation sites will be sourced and verified.
-   Final technology stack, hosting, and database.
-   Whether authentication, organization coordination, and monitoring
    are in the first release.
-   Team members, roles, implementation status, and delivery milestones.
-   Evaluation metrics and ground-truth validation plan.

------------------------------------------------------------------------

## 15. Recommended MVP scope

To keep the first working version achievable, consider delivering these
core capabilities first:

1.  Select one defined study area.
2.  Display a satellite basemap and area boundary.
3.  Calculate and display NDVI from a documented Sentinel-2 workflow.
4.  Add LST only after a reliable processing workflow is established.
5.  Display a simple, transparent priority layer based on validated
    inputs.
6.  Show why each area is flagged and when its data was collected.
7.  Mark potential plantation locations as **candidates requiring field
    verification**.
8.  Provide a basic summary dashboard and exportable report.

Defer complex organization coordination, advanced prediction, automated
species selection, and full survival monitoring until the core
geospatial workflow is reliable.

------------------------------------------------------------------------

## 16. Guidance for future AI assistants and contributors

When continuing this project:

-   Treat this file as the shared project context.
-   Do not claim that a proposed feature or technology has already been
    implemented.
-   Clearly label assumptions, recommendations, sample outputs, and
    verified results.
-   Do not invent data, accuracy scores, APIs, datasets, team details,
    or deployment status.
-   Ask for the study boundary and date range before producing
    location-specific environmental results if they are not supplied.
-   Explain NDVI and LST in simple language when writing for general
    users.
-   Keep the UI clean, light, responsive, accessible, and easy to
    navigate.
-   Use real data sources and document their dates, resolution,
    licensing, and processing.
-   Distinguish a satellite-derived priority zone from a verified
    plantation site.
-   Recommend field validation and local ecological review before
    real-world plantation decisions.
-   Prefer a small, demonstrable MVP over adding many unverified AI
    features.
-   When proposing code or architecture, explain where each component
    fits into the system.

### Useful next tasks

1.  Freeze the problem statement, pilot boundary, and MVP.
2.  Document the current Google Earth Engine NDVI script and its input
    dates / geometry.
3.  Decide and validate the LST workflow.
4.  Define the priority scoring method and validation plan.
5.  Create the Figma wireframes and responsive page designs.
6.  Confirm the implementation stack and data model.
7.  Build the first end-to-end flow from area selection to map and
    report.

------------------------------------------------------------------------

## 17. Short project summary for reuse

**CHHAYA is a data-driven urban heat and green infrastructure planning
platform. It uses satellite-derived vegetation information such as NDVI,
and potentially land-surface temperature and supporting geographic
datasets, to understand where urban areas may be experiencing heat and
vegetation stress. It aims to prioritize zones for further
investigation, identify candidate spaces for greening, support locally
validated plantation planning, and monitor implementation and outcomes.
Its purpose is to turn environmental data into practical, transparent,
and monitorable urban greening decisions.**

------------------------------------------------------------------------

## 18. Group Hackathon Implementation & Closure Status

**Status:** Completed Group Hackathon Prototype.

Implemented end-to-end across `backend/` (FastAPI, GEE, H3, SQLAlchemy) and `frontend/` (React, TypeScript, MapLibre GL, Tailwind CSS v4):

-   **Explore Your City (`/explore`):** Google Earth Engine Sentinel-2 NDVI, Landsat 8/9 LST, NASA GIBS scene layers, custom polygon/rectangle/circle/GeoJSON drawing, and source verification links.
-   **Priority & Plantation Zones (`/priority-zones`, `/plantation-zone`):** H3 priority scoring, Plantation Sustainability Scoring, Groq LLM Q&A with deterministic fallbacks, site-specific cooling recommendations, and GBIF-verified native tree recommendations with cost estimation.
-   **Organisation & Field Progress (`/organization`, `/ngo-submit/:token`):** BMC NGO Directory 2025, collaboration requests, project/zone tracking (`field_projects`, `field_zones`, `field_updates`, `survival_checks`), and tokenized public NGO update links with photo uploads.
-   **Responsive UI:** Unified iOS-style glassmorphism × neumorphism design system across mobile (`320px+`), tablet, and desktop breakpoints.
