# Nearby development and permits

Status: shipped (December 2026), in the local sandbox and the hosted preview. Owner of the contract: the integration session. Both sources are public City and County records; the owner confirmed their use on 2026-12-09 (Q12).

## Why

Events collide with construction: staging, dumpsters, crews, sign installs and new buildings. The City's Technical Review Committee (TRC) reviews development before it is built, and the County's EnerGov system records building, fire and temporary-power permits. Showing planners what is planned or permitted near an event lets them call the right people early, and checks whether an event's own fire or tent permit appears to be on file.

Ranked uses (decided with the owner on 2026-12-08):

1. **Search against it (this build):** a private "Nearby" panel per event lists development reviews, commercial permits and event permits around the event's site.
2. **Permit checklist template (next):** the site layout's tent-permit finding and an event's needs (special-event fire permit, tents, temporary power, street closure) checked against the County fire permits by address and date.
3. **Venue templates:** addresses that recur in special-event fire permits are candidates for measured presets like the Arts Council lot. A one-off analysis, not a feature.
4. **"Good to know" feed (later):** a weekly staff digest of new reviews and permits downtown. Deferred while the County layer is stale and the app sends no notifications.

## Sources

| Source id | Layer | What it holds | Currency (2026-12-08) |
|---|---|---|---|
| `fayetteville-trc` | `services.arcgis.com/j3zNT485kmwrBtMJ/arcgis/rest/services/Map/FeatureServer/0` (feeds the public "TRC Locations" dashboard) | 267 TRC cases since January 2025: case number, development name, address, use, review type, units, meeting date, point | Live: edited 2026-12-08 |
| `cumberland-permits` | `gis.co.cumberland.nc.us/server/rest/services/Planning/Permits/MapServer/1` | 83,756 EnerGov permits county-wide, Fayetteville included | **Stale: newest application 2026-09-07** |

Data quality to handle: TRC `USER_Status` is empty on 266 of 267 rows, so no lifecycle is shown; review types are inconsistent (`Prelim`/`Preliminary`, `Pre-App`/`Pre-application`, `Courtesy Review`/`TRC Courtesy Review`); some permit issue dates are impossible (`3021-03-30`, 2028–2029 on septic permits). Neither source states a license; both are public records published by the City and County, and the owner confirmed their use on 2026-12-09.

## Privacy and rights

- **Field allowlist, requested in `outFields`, never `*`:**
  - TRC: `OBJECTID, USER_Case__, USER_Name_of_Development, USER_Location, USER_Use, USER_Type_of_Review, USER_Units, USER_TRC_Date, USER_Status`.
  - Permits: `OBJECTID, PERMITNUMBER, STATUS, TYPE, WORK_CLASS, JURISDICTION, FULLADD, APPLYDATE, ISSUEDATE`.
  - Never `USER_Engineer`, `USER_PIN`, `ASSIGNED_TO`, `DESCRIPTION`, inspector names, or the Code Enforcement and Environmental Health layers.
- The result is planner-only context. It is not saved in plans, not published, not in closure feeds or the MCP server.
- The hosted preview serves the lookup too (owner decision 2026-12-09). It keeps the same bounds, allowlists and per-workspace limit, behind the preview's per-IP request limiter. Other external source inspection stays off there.
- Every source status carries `rights: 'public-record'` and the UI says "Public City and County records. Private to planners; never published."
- Tests and the browser suite use synthetic fixtures only (invented names and addresses). Never copy real rows into the repository.

## Contract

Domain (`packages/domain/src/nearby.ts`, done): `nearbyQuerySchema`, `nearbyResultSchema`, `nearbyItemSchema`, `nearbySourceStatusSchema`, `nearbyWindows(date)`, `distanceMeters`, `isStale`, `nearbyBounds`, `nearbyRadiusOptions` (150/300/600 m), `nearbyMaxRadiusM` (800).

GIS (`packages/gis/src/nearby.ts`): `nearbySources`, `lookupNearby(lookup, fetcher)`, `nearbyFixtureFetcher()`.

- **Queries** (verified live on 2026-12-08):
  - Both use `geometry=lon,lat`, `geometryType=esriGeometryPoint`, `inSR=4326`, `distance=<radius>`, `units=esriSRUnit_Meter`, `spatialRel=esriSpatialRelIntersects`, `outSR=4326`, `returnGeometry=true`, `resultRecordCount=50`, `f=json`.
  - TRC: `where=USER_TRC_Date >= DATE 'reviewsFrom' AND USER_TRC_Date <= DATE 'reviewsTo'`, ordered `USER_TRC_Date DESC`.
  - Permits: `where=APPLYDATE >= DATE 'permitsFrom' AND APPLYDATE <= DATE 'permitsTo' AND (TYPE LIKE '%(Commercial)' OR TYPE = 'Temporary Power' OR (TYPE = 'Fire' AND WORK_CLASS IN ('Special Event/Exhibit/Trade Show','Temporary Membrane Structures/Tents','Fireworks/Explosives')))`, ordered `APPLYDATE DESC`.
  - Dates come back as epoch milliseconds.
- **Freshness:** one statistics query per source, cached for an hour (`outStatistics` max of `USER_Pre_Application_Received` for TRC and of `APPLYDATE` for permits). Then `stale = isStale(newest, today)`.
- **Kinds:**
  - TRC rows are `development-review` with date label "Review meeting".
  - `Fire` special-event, tent and fireworks permits and `Temporary Power` are `event-permit`.
  - Other `(Commercial)` types are `building-permit`.
  - Permit date label: "Applied".
- **Normalization:**
  - Trim and cap strings to the schema limits.
  - Review types become one of Pre-application, Preliminary, Courtesy, Revision, Major site plan; anything else is kept as written.
  - Dates outside 1990-01-01 to today plus 2 years become `null`; future TRC meeting dates within the window are kept.
  - Empty statuses become `null`.
  - `detail` joins use, review type and units (TRC), or type and work class (permits), with " · ".
  - `distanceM` is computed with `distanceMeters` from the query point and rounded to whole metres.
  - Items are sorted by distance and capped at 150.
- **Network safety** (reuse the `inspectLayer` rules; share one capped reader):
  - Constant URLs only.
  - `redirect: 'manual'`, refusing any 3xx.
  - 10 s timeout.
  - 1 MiB response cap enforced while reading.
  - An HTTP-200 ArcGIS `{error}` counts as a failure.
  - Malformed features are skipped rather than trusted.

API (`apps/api`): `GET /api/v1/organizations/sandbox/nearby?lon=&lat=&radius=&date=`.
- Parse with `nearbyQuerySchema`; a bad query returns 400.
- The hosted preview serves it the same way (until 2026-12-09 it returned 403 `preview_disabled`).
- At most 20 lookups per minute, otherwise 429 with `Retry-After: 60`.
- Results are cached in memory for 10 minutes per query.
- Responds 200 with `nearbyResultSchema` even when one source fails. Returns 502 only when both fail, and never forwards upstream error text.
- `createApp` accepts `nearbyFetcher`. `server.ts` passes `nearbyFixtureFetcher()` when `MAP_PLANNER_NEARBY_SOURCE=fixture`, which the Playwright web server sets.

Web (`apps/web/src/NearbyPanel.tsx`), a collapsible "Nearby development and permits" section in the editor below the site layout:
- **Center:**
  - The site layout's outline centroid when the site is placed on the map.
  - Otherwise the midpoint of the first mapped restriction.
  - Otherwise the first mapped vendor pin.
  - Otherwise the button is disabled, with "Place the site or map a restriction first."
- **Controls:** a radius choice of 150, 300 or 600 m and a **Check nearby** button. Nothing is fetched until the button is pressed.
- **Results:**
  - Grouped as Development reviews, Event permits and Building permits, each item with distance, date label and date, address, reference and status.
  - Each source gets a line with when it was read. A stale source shows a warning naming its newest record date, so an empty list is never read as "nothing nearby".
  - A failed source shows its error, and "Public City and County records. Private to planners; never published." is always shown.
- **States:** loading, empty and error.
- Works at 320 px; buttons are at least 44 px.

## Verification

Unit tests for normalization, windows, staleness, allowlisted `outFields`, refusals (redirect, oversize, ArcGIS error), independent source failure and fixture coverage. API tests for bounds, the hosted preview, rate limit, cache and the both-failed 502. A web test for center choice and states. A browser test (desktop Chromium, phone Chromium, phone WebKit) using the fixture source, checking no horizontal overflow and that nothing reaches the public plan or closure feed.
