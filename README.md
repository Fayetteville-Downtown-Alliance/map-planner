# Map Planner

Standalone street-closure planning and engineering GIS integration. The local app and hosted preview use synthetic plans with real Fayetteville and Cumberland County street references.

**[Open the hosted Map Planner preview](https://map-planner-preview.wemea-5ahhf.workers.dev/)** · **[Published closures](https://map-planner-preview.wemea-5ahhf.workers.dev/?view=closures)**

Publish a saved practice plan, then open Published closures in the same browser to see its map, written restrictions, upcoming dates, and dated GeoJSON. The hosted workspace expires after seven days.

Read the [roadmap](docs/roadmap.md) for DTA parity, downstream integration, and North Carolina and U.S. expansion. The [project direction](docs/planning/project-direction.md) records the current baseline and next work. Use the [co-coding skill](.agents/skills/map-planner-cocoding/SKILL.md) for GitHub issues, reviews and handoffs.

## Run locally

Requires Node 24–26 and npm. No credentials or external services are needed.

```sh
npm ci --ignore-scripts
npm run dev
```

Open **http://127.0.0.1:5178**. The local API runs at **http://127.0.0.1:8788**; `npm run dev` starts/stops both processes. Records persist in the ignored `.data/planner.sqlite`. `MAP_PLANNER_DB` can select another new local database. Do not point it at a DTA/other application database. `.env.example` documents variable names; the app does not automatically source credential files.

1. Open **Downtown Fayetteville practice plan**, or create an event in **Fayetteville city limits, NC** or **Cumberland County, NC**. Two synthetic regions are also available.
2. To see a restriction on the map, select **Hay St** near Market Square, choose **Add restriction**, review the hours, and save the draft.
3. Expand **Review and publish a saved plan**, check the review box, then publish.
4. Open **Published closures** and choose the restriction date to see the reviewed map and written list, upcoming dates, and dated GeoJSON. Later draft changes preserve the published snapshot; withdrawal removes it from subsequent reads.
5. **Data sources** shows the street catalog sources. Optional live ArcGIS schema inspection is available in local development.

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

The 2026 U.S. Census Bureau TIGER/Line catalogs contain **13,331 named road segments in Fayetteville city limits** and **24,046 in Cumberland County**, including Fayetteville. Create an event in the desired region, search for a street, and preview the affected segment before adding it. Try Wade Stedman Road in the county catalog. The broader catalogs support single segments and partial limits. [Source, coverage, and reproducible import](docs/implementation/cumberland-road-catalog.md)

Full City/OSM imports, network topology, genuine tenant authentication, scoped machine access, uploads, advanced exports, business/parcel joins, change subscriptions and production operations remain on the [GitHub roadmap](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/1).

GIS implementation research: [QGIS, OSM and current web GIS options](docs/research/2026-11-09-qgis-web-gis-options.md).

See the [planning index](docs/planning/README.md), [local decisions](docs/implementation/adr-001-local-sandbox.md) and [implementation status](docs/implementation/status.md). DTA remains the operational system; no DTA secrets, contacts, database exports, source uploads or resource bindings are copied here.

GIS work now includes source-bound partial-road limits and a renderer selector with OpenLayers as the local reference-limit editor and MapLibre/Geoman Free as comparison options. Use a curved/reversed synthetic location, add a restriction, select it under **Edit reference limits**, preview percentages and apply them to the draft before saving. Map gestures never save or publish automatically.

For engineers, `npm run fixtures:gis` generates typed synthetic public GeoJSON in `test-results/gis/`. The dedicated CI GIS job checks PyQGIS/GeoPackage interchange and isolated PostGIS spatial queries. See [the GIS contract and runnable checks](docs/implementation/adr-002-source-bound-gis.md). The GIS fixtures use synthetic records. Production GIS services remain on the roadmap.

The [regional GIS design](docs/planning/11-regional-road-reference.md) covers road catalog schema, source qualification, topology, and the second-region acceptance plan.

## Cloudflare Worker preview

Each browser gets a synthetic workspace that expires after seven days. Preview publications are visible within that workspace.

`npm run build:worker` creates Cloudflare Build Output; `npm run test:worker` exercises the real local Workers runtime over HTTPS. Deploy with the project-pinned `npx cf` and the existing preview signing secret so returning browsers retain their workspace access. See [preview architecture, deployment and verification](docs/implementation/adr-003-cloudflare-preview.md). The [deployment receipt](docs/implementation/cloudflare-preview-release.md) records the live URL, tested revision and verification scope.
