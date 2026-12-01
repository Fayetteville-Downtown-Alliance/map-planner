# Closure API quickstart

The HTTP API is available in the local sandbox and the hosted preview. It serves reviewed, synthetic closure publications. Downtown Fayetteville uses the pinned City catalog used by DTA. Fayetteville city limits and Cumberland County use Census TIGER/Line reference data. [Regional road catalogs](cumberland-road-catalog.md)

## Run a query

Start the app from a clean checkout with `npm ci --ignore-scripts` and `npm run dev`. The planner runs at `http://127.0.0.1:5178`, and the API listens on loopback at port `8788`.

For an example with results, add the Hay Street restriction to the **Downtown Fayetteville practice plan**, save the draft, and publish the reviewed version. Use the date of the restriction when querying. The seeded practice event starts on November 20, 2026.

```sh
base=http://127.0.0.1:8788
closures="$base/api/v1/public/sandbox/closures"

curl -fsS "$closures?date=2026-11-20"
curl -fsS "$closures?date=2026-11-19&include=upcoming"
curl -fsS "$closures?from=2026-11-19&to=2026-11-21&format=geojson"
curl -fsS "$closures?contract=dta&date=2026-11-20"
curl -fsS "$base/api/v1/openapi.json"
```

On the [hosted preview](https://map-planner-preview.wemea-5ahhf.workers.dev/), **Published closures** offers a date picker, written restrictions, a map, upcoming dates and a GeoJSON link. Use the Developer API tab or run this same-origin request in that preview tab's console to read the same workspace.

```js
const response = await fetch('/api/v1/public/sandbox/closures?date=2026-11-20');
if (!response.ok) throw new Error(`Closure request failed (${response.status})`);
await response.json();
```

The hosted preview requires its signed browser workspace session for closure reads and OpenAPI discovery. Visiting the preview in another browser or a private window creates a separate workspace. Sessions expire after seven days. A request without a valid session receives 401. The `/api/health` endpoint reports the deployed revision without a session, so developers can check which release they are using. [Live preview health](https://map-planner-preview.wemea-5ahhf.workers.dev/api/health)

## Query formats

| Query | Result |
| --- | --- |
| `date=YYYY-MM-DD` | JSON with `date` and matching `events`. |
| `date=YYYY-MM-DD&include=upcoming` | Day JSON plus up to six later dates with published restrictions. Empty future dates are skipped. |
| `from=YYYY-MM-DD&to=YYYY-MM-DD` | JSON with one entry in `days` for every date in the inclusive range, including empty dates. A query can span up to 31 dates. |
| `format=geojson` | A GeoJSON FeatureCollection. The native contract returns one feature per restriction, using Point, LineString, MultiLineString, or null. Range bounds appear in `metadata`. |
| No query parameters | JSON with `date: null` and all current workspace publications. |
| `contract=dta` | Synthetic DTA-style envelope for Downtown Fayetteville and the Eastern demo region. JSON wraps results in `data` and includes upcoming dates on single-date requests. Defaults to today in America/New_York when dates are omitted. GeoJSON reports bounds and publisher in `metadata`. |

Dates use the event's time zone and include overlap from earlier parking restrictions. Public snapshots expose local wall clocks and resolved UTC instants through the documented representations. The DTA-style preview labels geometry provenance and returns empty parking-impact arrays pending inventory integration.

Send either `date` or both range bounds. `include=upcoming` requires a single-date JSON request and is rejected with GeoJSON or `contract=dta`. Invalid queries return 400. Conditional reads can reuse the previous representation when the server responds 304 to a matching `If-None-Match` validator. Match the same workspace and query. An empty successful response means there are no published restrictions for that selection. Treat 5xx responses as an unavailable feed.

A reviewed publication stays fixed while the draft changes. Withdrawal removes it from subsequent reads. The reader does not expose private draft or access notes. The OpenAPI discovery document covers health and publication reads. DTA-generated images, publisher URLs, parking inventory, cross-origin sharing, and broader machine access are tracked separately. [Public compatibility #11](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/11) · [Engineering API #23](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/23)

For a reviewed continuation, `reference.blockIds` in native JSON and `sourceBlockIds` in native GeoJSON identify the ordered City blocks of the source reference. These IDs describe the complete source reference. Use the geometry for the covered limits after trimming a line. Approaches-only and whole-roundabout coverage can use a native MultiLineString. The DTA JSON preview keeps one closure record. DTA GeoJSON emits each component as a LineString with a stable `:part-N` feature ID suffix and the same `closure_id` for grouping.

## Street reference lookup

`GET /api/v1/regions/{region}/streets?search=Harlow` returns up to 25 named stretches per page. Pass `page` when the response includes `nextPage`. Results match published feature names including route aliases. `GET /api/v1/regions/{region}/streets/{streetId}` returns the canonical line and its named limits, with coordinates and fractions along the stored orientation. Resolve a previously saved ID with the exact lookup below. Native publication exposes `reference.edgeIds` in JSON and `sourceEdgeIds` in GeoJSON for these stretches. The fractions and feature geometry give the exact covered limits.

`GET /api/v1/regions/{region}/roads` supports bounded lookups for `fayetteville-city` and `cumberland-county`. The hosted endpoint uses the browser's preview session.

```sh
curl -fsS "$base/api/v1/regions/cumberland-county/roads?search=Wade+Stedman+Road&page=2"
```

| Query | Result |
| --- | --- |
| `search` with optional `page` | Matches a 2–100 character street query, including common suffix abbreviations. Returns up to 50 segments per page with `nextPage` when more are available. |
| `bbox` | Pass `west,south,east,north` in longitude/latitude, with both spans at most two degrees. Returns up to 240 segments whose bounding boxes overlap the viewport, with `truncated` indicating omitted matches. |
| `ids` | Resolves up to 32 comma-separated reference IDs within the selected region. Unknown IDs are omitted. |
| No query parameters | Returns a bounded reference window around the region's starting map center. |

Choose one lookup mode. Results include `region` with source, version and coverage metadata, plus `source`, `roads`, `nextPage`, and `truncated`. Native closure GeoJSON reports `geometryStatus=source-bound-regional-reference` and flat source fields for these segments. Store the region, dataset version, and source feature ID together when linking a restriction. [Regional road catalog decisions](cumberland-road-catalog.md)

## MCP quickstart

From the repository root, run `npm ci --ignore-scripts` and `npm run dev:mcp`. Connect a Streamable HTTP client to `http://127.0.0.1:8791/mcp`. The MCP SDK v2 client is included as a development dependency.

```sh
node --input-type=module <<'JS'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

const client = new Client({ name: 'map-planner-example', version: '1.0.0' })
await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:8791/mcp')))
try {
  const { tools } = await client.listTools()
  console.log(tools.map(tool => tool.name))
  const result = await client.callTool({
    name: 'get_published_closures',
    arguments: { date: '2030-06-15' },
  })
  console.log(result.isError ? result.content : result.structuredContent)
} finally {
  await client.close()
}
JS
```

- `list_regions` takes an empty object and reports versioned street reference coverage and regional time zones.
- `get_published_closures` takes `date` or inclusive `from` and `to` for up to 31 dates. Use `includeUpcoming: true` for single-day JSON or `format: "geojson"` for geometry. Results carry `schemaVersion: "1.0"`, the synthetic mode, an ETag, and the native HTTP response in `data`.
- A fixed Fayetteville practice publication is present June 15, 2030. Its parking window begins June 14. Use `http://127.0.0.1:8791/api/v1/public/sandbox/closures?date=2030-06-15` to compare the same fixture over HTTP. The MCP sandbox uses no browser session or planner database.
- The Worker limits request bodies and MCP snapshot data to 128 KiB. Tool errors distinguish invalid selection, oversized results and unavailable reads from successful empty snapshots. Use a shorter query if the result is too large.

Build with `npm run build:mcp` and run `npm run test:mcp` for loopback protocol and HTTP parity checks. The sandbox runs on the Cloudflare Vite Worker runtime and has its own typed config. Hosting the integration with scoped OAuth is the next acceptance step in [MCP issue #40](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/40). [Architecture and schemas](adr-004-api-and-mcp.md)

## Reviewed market plans

`GET /api/v1/public/sandbox/plans/{eventId}` returns one reviewed workspace snapshot with a versioned `items` list. Items have `kind: "restriction"` or `kind: "vendor"`. A booth can have an operator pin, an approximate pin, or a written location. Vendor schedules include local times and resolved UTC instants when supplied. The response has a content ETag and returns 404 after withdrawal. The hosted preview requires the same signed browser workspace as closure reads.

A closure-only draft keeps plan version 1. A plan with vendor locations uses version 2, retains `entries` for restrictions and adds `placements`. Save through the existing revisioned plan command and operation receipt. A version 2 publication requires an explicit boolean `includeVendorLocations`. Use `true` in the reviewed publication command to share saved vendor locations. Both versions keep the native and DTA closure feeds scoped to restrictions. The mixed public response excludes private notes and internal block linkage.

The local MCP Worker exposes read-only `get_published_plan` with `{ "eventId": "fixture-june" }`. Its `data` and `etag` match the loopback HTTP plan response for the same fixture. The hosted browser preview serves HTTP. Hosted machine identity and MCP are tracked in [issue #40](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/40).
