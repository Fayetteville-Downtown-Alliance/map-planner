# Closure API quickstart

The HTTP API is available in the local sandbox and the hosted preview. It serves reviewed, synthetic closure publications. Fayetteville reference streets come from the pinned City catalog used by DTA. Map Planner's preview publications are practice data.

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
| `format=geojson` | A GeoJSON FeatureCollection. For a range, each matching restriction appears once and the bounds appear in `metadata`. Use Point, LineString, or null to distinguish mapped and written locations. |
| No query parameters | JSON with `date: null` and all current workspace publications. |
| `contract=dta` | Synthetic DTA-style envelope for Fayetteville and the Eastern demo region. JSON wraps results in `data` and includes upcoming dates on single-date requests. Defaults to today in America/New_York when dates are omitted. GeoJSON reports bounds and publisher in `metadata`. |

Dates use the event's time zone and include overlap from earlier parking restrictions. Public snapshots expose local wall clocks and resolved UTC instants through the documented representations. The DTA-style preview labels geometry provenance and returns empty parking-impact arrays pending inventory integration.

Send either `date` or both range bounds. `include=upcoming` requires a single-date JSON request and is rejected with GeoJSON or `contract=dta`. Invalid queries return 400. Conditional reads can reuse the previous representation when the server responds 304 to a matching `If-None-Match` validator. Match the same workspace and query. An empty successful response means there are no published restrictions for that selection. Treat 5xx responses as an unavailable feed.

A reviewed publication stays fixed while the draft changes. Withdrawal removes it from subsequent reads. The reader does not expose private draft or access notes. The OpenAPI discovery document covers health and publication reads. DTA-generated images, publisher URLs, parking inventory, cross-origin sharing, and broader machine access are tracked separately. [Public compatibility #11](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/11) · [Engineering API #23](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/23)

## MCP implementation

The selected design uses a stateless Cloudflare Worker with `createMcpHandler`, MCP SDK v2, and Streamable HTTP. The first tools are `list_regions` and `get_published_closures`. They will share input schemas, public projections, and authorization checks with the HTTP API. A local Worker prototype verified the transport and tool schema. Product tools and authenticated hosted access are tracked in [MCP issue #40](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/40). [Architecture and schemas](adr-004-api-and-mcp.md) · [Roadmap](../roadmap.md#api-and-mcp-from-the-start)
