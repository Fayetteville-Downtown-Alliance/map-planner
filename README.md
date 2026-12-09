# Map Planner

Standalone street-closure planning and engineering GIS integration. The local app and hosted preview use synthetic plans with real Fayetteville and Cumberland County street references.

**[Open the hosted Map Planner preview](https://map-planner-preview.wemea-5ahhf.workers.dev/)** · **[Published closures](https://map-planner-preview.wemea-5ahhf.workers.dev/?view=closures)**

Publish a saved practice plan, then open Published closures in the same browser to see its map, written restrictions, upcoming dates, and dated GeoJSON. The hosted workspace expires after seven days.

Read the [roadmap](docs/roadmap.md) for DTA parity, expansion across North Carolina and the U.S., and proposed support for vendor layouts, phased work, and running and cycling routes. The [project direction](docs/planning/project-direction.md) records the current baseline and next work. Use the [co-coding skill](.agents/skills/map-planner-cocoding/SKILL.md) for GitHub issues, reviews and handoffs.

## Run locally

Requires Node 24–26 and npm. No credentials or external services are needed.

```sh
npm ci --ignore-scripts
npm run dev
```

Open **http://127.0.0.1:5178**. The local API runs at **http://127.0.0.1:8788**; `npm run dev` starts/stops both processes. Records persist in the ignored `.data/planner.sqlite`. `MAP_PLANNER_DB` can select another new local database. Do not point it at a DTA/other application database. `.env.example` documents variable names; the app does not automatically source credential files.

1. Open **Downtown Fayetteville practice plan**, or create an event in **Fayetteville city limits, NC** or **Cumberland County, NC**. Two synthetic regions are also available.
2. Select **Hay St** near Market Square and choose **Add restriction**. Check the highlighted coverage on the **Draft map**, confirm the impact and hours, then **Save draft**. Expand **Advanced restriction options** for settings such as direction, early parking restrictions and notes.
3. Expand **Review and publish a saved plan**, check the review box, then publish.
4. Open **Published closures** and choose the restriction date to see the reviewed map and written list, upcoming dates, and dated GeoJSON. Later draft changes preserve the published snapshot; withdrawal removes it from subsequent reads.
5. **Data sources** shows the street catalog sources. Optional live ArcGIS schema inspection is available in local development.

For a market layout, choose **Add vendor location**. Search a downtown street block or describe the spot, choose its side if relevant, and use the draft map to place or move a pin. Set optional hours under **Vendor hours and options**. Save, then explicitly include vendor locations when reviewing a publication. **Open published plan** shows the reviewed map and written items in your browser workspace.

**Event site layout** below the street plan draws a site to scale in feet: tents, tables, food trucks, trash cans, seating, generators, extinguishers, performance or competition areas, restrooms, buildings, streets and keep-clear zones. Drag items or move them with the arrow keys, set a vendor per tent, table or truck, and use **Lay out a row of tents** for numbered tents with a set gap and a break every N tents. Spacing checks run against the 2018 NC Fire Code rule set (1,800 sq ft of open-sided tents side by side, 12 ft fire breaks and structure clearance, 20 ft from cooking and generators) and flag sidewalls, overlaps and keep-clear conflicts; the fire official still decides permits. Fayetteville-area events can start from the Arts Council lot behind 301 Hay St, which places 15 tents in groups of 8 and 7 with ten back-edge trash cans, keeps the dumpster and the walkway to Chess Park clear, and shows the Art Center front performance, the Chess Park mahjong area, Greg's Pottery, and public restrooms at the Art Center (until 6 PM) and Muse & Co. Its geometry is measured from imagery and OpenStreetMap (about ±5 ft); verify it on site. **Place site on the draft map** puts a sketch on the real map by its center, and **Drawing top faces** turns it about that center; tents, trucks, activity areas and keep-clear zones then show on the draft map beside the street plan. Select an item and choose **Place on the draft map** to drop it where you click, or click an item on the map to edit it. The layout saves privately with the revisioned draft and stays out of public plans and closure feeds unless the publisher checks **Include the site layout for vendors and visitors** when publishing. The review lists the vendor names that will be shown and any open spacing problems. The published plan then shows the map, a read-only drawing (tap a spot to see who is there), a vendor directory, and the activities and restrooms. Item notes, tent sides, table counts and cooking are never published, and closure feeds never carry the layout. The drawing frames the lot (turn on **Show surroundings** for nearby buildings and streets), zooms for phones, gives every tent at least a 44 px tap target, and marks the break between tent groups and the nearest building clearance. **Vendors** lists every tent, table and truck: type names inline, or **Paste vendor list** (one per line, or CSV with `spot,vendor`), preview, and assign in one step; **Download roster CSV** escapes spreadsheet formulas. **Undo** and **Redo** (Ctrl/⌘+Z) cover every layout change, including map placements. Shift+click adds items to a selection, and **Select tent group** picks a whole fire-code group to drag, nudge, turn or remove together. Mark a tent, table or truck **Parked at the curb** to place it on the street beside the site; the checks then ask for a parking restriction in the street plan but still measure its clearances. **Edit site outline** changes the lot shape with corner handles or numbers, and **Trace outline on the map** clicks it out on the draft map; outlines that cross themselves are refused. **Print site plan** prints a title block and the drawing on page 1, then the checks, vendors and inventory. Download SVG exports the drawing.

**Nearby development and permits** below the site layout lists City Technical Review Committee development reviews and County building, fire and temporary-power permits within 150, 300 or 600 m of the placed site, the first mapped restriction or the first vendor pin. Nothing is fetched until you choose **Check nearby**. The results are private to planners: they are not saved with the plan, published, or added to closure feeds or the MCP server, and both the local sandbox and the hosted preview offer the lookup. Both sources are public City and County records. The County permits service is stale (its newest application is from 2026-09-07); the panel says so and names its newest record, so an empty list there does not mean nothing is nearby. [Sources, privacy and contract](docs/planning/13-nearby-context.md)

**Permit checklist** lists the permits an event's plan calls for: the City special event permit (apply 30 days ahead to avoid the expedited fee), street closures, the Fire Marshal special event permit, a tent permit when the layout's spacing checks call for one, crowd managers, food vendor permits for food trucks or cooking tents, and generators. Each item names the office, what its own pages state, and links the sources; where no public page states a rule, it says to ask. **Look for permits on file** searches County permit records within 150 m and shows a matching special-event or tent fire permit applied in the 180 days before the event as possibly on file. The checklist is private and not saved. [Checklist sources](docs/planning/13-nearby-context.md#permit-checklist)

The server binds loopback, requires explicit sandbox mode and refuses production mode. There is no production sign-in or authorization provider; do not expose it through a tunnel/public proxy or store real private data. No notifications, AI calls or source uploads are implemented.

## Validate and run the built app

```sh
npm run check
# Install test browsers once if needed, then exercise the real local API and built client:
npx playwright install chromium webkit
npm run test:browser
# Optional manual built-app preview (loopback only):
npm run preview:sandbox
```

`npm run check` runs type checks, the unit/integration/client suite and web/API builds. Browser tests use their own synthetic database and block non-loopback network requests. Emulation/desktop WebKit does not establish physical-device acceptance. Use `npm run check:planning` for planning links/source hashes when the pinned DTA checkout is available.

## Implemented foundations

- Downtown Fayetteville street ranges and reviewed name-change continuations, citywide and countywide street segment search, and written limits. Times are validated in the event's local time zone and exported in UTC.
- SQLite persistence, transactional expected-revision saves, audit/version history and idempotent operation receipts.
- Device draft recovery, conflict comparison and explicit reviewed publication/withdrawal with public-field projection.
- JSON/GeoJSON snapshot API, ETags, and a limited API discovery document.
- Read-only bounded metadata inspection of three allowlisted ArcGIS layers.

## HTTP API and MCP

The local and hosted HTTP APIs serve published JSON and GeoJSON by date or range. The hosted API uses your browser's preview session. To try a date and upcoming reads while the local sandbox is running:

```sh
curl -fsS 'http://127.0.0.1:8788/api/v1/public/sandbox/closures?date=2026-11-19&include=upcoming'
```

[Closure API quickstart](docs/implementation/closure-api.md) covers the supported query combinations, DTA-style mode, OpenAPI discovery, and ETag handling.

Run `npm run dev:mcp` to start the read-only MCP Worker at `http://127.0.0.1:8791/mcp`. It exposes `list_regions` and `get_published_closures` over Streamable HTTP using a fixed synthetic fixture. `npm run test:mcp` checks actual tool calls against the same HTTP snapshots. Hosted MCP and scoped machine access remain open in [MCP issue #40](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/40). [MCP quickstart](docs/implementation/closure-api.md#mcp-quickstart) · [Architecture and schemas](docs/implementation/adr-004-api-and-mcp.md)

## Fayetteville and Cumberland County street references

The preview includes DTA's October 11, 2026 downtown snapshot of 175 blocks and 127 intersections. It preserves the original WGS84 coordinates and reference IDs from DTA commit `ca372d3d5bab849dd4aa71b53ad07dc32013eb1c`. The [City of Fayetteville ArcGIS layer](https://services.arcgis.com/j3zNT485kmwrBtMJ/arcgis/rest/services/Fay_streets/FeatureServer/0) is the source. The snapshot covers downtown, and its geometry is for reference. Plans and publication status in the preview are practice data.

The 2026 U.S. Census Bureau TIGER/Line catalogs contain **13,331 named road segments in Fayetteville city limits** and **24,046 in Cumberland County**, including Fayetteville. Create an event in the desired region, search for a street, and choose two cross streets or place both limits on the map. Try Harlow Drive in Fayetteville or Wade Stedman Road in the county. [Source, coverage, and reproducible import](docs/implementation/cumberland-road-catalog.md)

Full City/OSM imports, network topology, genuine tenant authentication, scoped machine access, uploads, advanced exports, business/parcel joins, change subscriptions and production operations remain on the [GitHub roadmap](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/1).

GIS implementation research: [QGIS, OSM and current web GIS options](docs/research/2026-11-09-qgis-web-gis-options.md).

See the [planning index](docs/planning/README.md), [local decisions](docs/implementation/adr-001-local-sandbox.md) and [implementation status](docs/implementation/status.md). DTA remains the operational system; no DTA secrets, contacts, database exports, source uploads or resource bindings are copied here.

**Draft map → Advanced map tools** contains source-bound partial limits and the renderer selector. Add a restriction with a mapped location, select it under **Edit reference limits**, then apply the previewed percentages to the draft before saving.

For engineers, `npm run fixtures:gis` generates typed synthetic public GeoJSON in `test-results/gis/`. The dedicated CI GIS job checks PyQGIS/GeoPackage interchange and isolated PostGIS spatial queries. See [the GIS contract and runnable checks](docs/implementation/adr-002-source-bound-gis.md). The GIS fixtures use synthetic records. Production GIS services remain on the roadmap.

The [regional GIS design](docs/planning/11-regional-road-reference.md) covers road catalog schema, source qualification, topology, and the second-region acceptance plan.

## Cloudflare Worker preview

Each browser gets a synthetic workspace that expires after seven days. Preview publications are visible within that workspace.

`npm run build:worker` creates Cloudflare Build Output; `npm run test:worker` exercises the real local Workers runtime over HTTPS. Deploy with the project-pinned `npx cf` and the existing preview signing secret so returning browsers retain their workspace access. See [preview architecture, deployment and verification](docs/implementation/adr-003-cloudflare-preview.md). The [deployment receipt](docs/implementation/cloudflare-preview-release.md) records the live URL, tested revision and verification scope.
