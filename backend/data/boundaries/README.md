# Ward Boundaries

Place city ward boundary GeoJSON files (in `EPSG:4326`) in this directory named `{city_id}.geojson` (lowercase), e.g.:
- `mumbai.geojson`
- `pune.geojson`
- `bengaluru.geojson`

## Where to Obtain Official Ward Boundaries
1. **Municipal Open Data Portals**:
   - Mumbai (BMC): MCGM GIS / OpenCity.in Mumbai Ward Boundaries
   - Pune (PMC): PMC Open Data Portal
   - Bengaluru (BBMP): OpenCity.in BBMP Ward Boundaries
2. **OpenStreetMap (Overpass API)**:
   Query `boundary=administrative` with `admin_level=9` or `10` inside the city bounding box and export as GeoJSON.
3. **DataMeet India**:
   Community-maintained municipal ward shapefiles/GeoJSONs (`github.com/datameet/Municipal_Spatial_Data`).

Each feature should include `properties.id` (or `ward_id`) and `properties.name`.
