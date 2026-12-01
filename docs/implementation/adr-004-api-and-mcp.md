# ADR 004 | HTTP API and Cloudflare-hosted MCP

**Accepted November 30, 2026.** This records the implementation direction for the early integration work in [#23](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/23) and [#40](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/40). The HTTP API works in the synthetic workspace today. The first two tools run in a loopback Worker against an isolated synthetic fixture. Hosted machine access is implementation work.

## Decision

Use a stateless Cloudflare Worker for `/mcp` over Streamable HTTP. Build it with `createMcpHandler` from `agents/mcp/server` and `McpServer` from `@modelcontextprotocol/server`. Use the existing `cf` CLI, Vite plugin, and typed `cloudflare.config.ts` workflow. The transport creates a server per request. App data stays in the existing authoritative storage behind the shared operations. [Cloudflare handler APIs](https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/) · [Remote MCP guide](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/)

Start with a loopback Worker and synthetic fixture, using the same HTTP transport and tool definitions planned for hosting. At the hosted stage, deploy a dedicated integration Worker with verified issuer and audience on the MCP resource. Use `OAuthResourceServer` for protocol discovery and token validation, plus the organization/project authorization from [#5](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/5). Prefer a narrowly scoped Service Binding for calls to the authoritative publication reader. Recheck the principal and scope at the data boundary. The OAuth issuer and login/consent configuration are part of the identity work. The browser preview cookie stays specific to its own browser workspace. [Cloudflare MCP authorization](https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/) · [Workers Service Bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)

| Option | Decision |
| --- | --- |
| Stateless Agents SDK handler | Adopt. It matches requests that read a versioned snapshot and supplies Worker origin/host checks and OAuth context. |
| Direct MCP SDK handler | Viable. Prefer Cloudflare's wrapper for its Worker transport and auth integration. Keep tool schemas and operations free of Worker types. |
| `McpAgent` and transport Durable Objects | Skip for initial tools. The older server path is deprecated, and published reads have no session state to persist. |
| Cloudflare One MCP portals and Access | A possible internal aggregation and policy layer once the Map Planner server exists. Application tenant permissions still apply. |
| Code Mode and Workers AI function calling | Defer. The first tools are individually discoverable, narrowly scoped reads. They need no generated code execution or hosted model. |

[Cloudflare MCP APIs](https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/) · [MCP portals](https://developers.cloudflare.com/cloudflare-one/access-controls/ai-controls/mcp-portals/) · [Code Mode](https://developers.cloudflare.com/agents/model-context-protocol/guides/build-codemode-mcp-server/) · [Workers AI function calling](https://developers.cloudflare.com/workers-ai/features/function-calling/)

## Shared contract and first tools

Keep request validation, published-field allowlists, available-region metadata, and date overlap in shared TypeScript operations. Use the same Zod schemas to derive OpenAPI 3.1 and MCP JSON Schema. The HTTP route translates query strings and MCP translates structured tool parameters. Neither adapter defines its own publication projection. DTA's existing compatibility envelope remains at its HTTP boundary.

| Tool | Input | Structured success output |
| --- | --- | --- |
| `list_regions` | Empty object. The server derives allowed coverage from the verified principal or explicit local fixture. | `schemaVersion`, `mode`, and `regions`. A region has `id`, `name`, `timeZone`, and reference coverage with dataset version, source attribution and known bounds when available. |
| `get_published_closures` | `date` or inclusive `from` and `to`. `includeUpcoming` is valid for single-day JSON. Optional `format` defaults to `json` and accepts `geojson`. | `schemaVersion`, `mode`, `etag`, and `data`. The `data` value is the corresponding HTTP v1 day, upcoming, range, or GeoJSON response. |

Both inputs are objects with `additionalProperties: false`. Date values are real ISO calendar dates. Reject missing or conflicting bounds and ranges over 31 dates using the existing shared validator. Derive region/time-zone overlap from publisher data, including parking starts, local wall clocks and resolved UTC instants. Preserve stable event and restriction IDs, publication versions, status, WGS84 Point, LineString, MultiLineString or null, and source provenance. Keep a hard response-size limit and return an explicit error with a smaller-query recovery path when exceeded. Include structured success data and a brief text result for clients that render text.

Use wire schema version `1.0` for the initial tool envelope. Advertise read-only tool hints and enforce permissions in code. Do not take a tenant ID, storage key, credential or URL in tool arguments. A successful empty snapshot is distinct from invalid input, insufficient scope, rate limits and unavailable storage. Tool failures use MCP error semantics and stable application codes with a request ID. The HTTP route continues to use its published status codes and ETag behavior. [MCP tool schemas and errors](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

## Implementation gates

1. Prove `list_regions` and `get_published_closures` in loopback Workers. Test client handshake, discovery, schema validation, and HTTP/MCP result parity against the same isolated fixture. Cover published versus unsaved drafts, planned status, parking overlap, redaction, withdrawal, unavailable versus empty, and oversized requests.
2. Before hosting, test metadata discovery, audience/issuer validation, expiry, scope checks, revocation, origin rejection and cross-organization isolation. A declared `requiredScopes` value advertises the scope. Enforce it at the handler and at application authorization. Require `published:read` for these tools. Verify actual clients before the DTA shadow pilot. [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
3. Evaluate authorized project reads and draft writes after published read parity. Draft writes require explicit scope, expected revision, idempotency and receipts. Keep publication, notification, and private sources behind their own separately approved capabilities.

## Evidence

- The deployed browser preview returns HTTP 200 for same-workspace DTA-style reads and 401 without a workspace session. It has no `/mcp` route. Existing application Durable Objects isolate browser workspaces.
- In a separate synthetic Worker, `cf` 1.0.0-beta.28 ran the existing Vite Worker toolchain with Agents 0.34.1, MCP client/server 2.4.0 and Zod 4.6.7. The build passed. An actual SDK client negotiated MCP `2025-11-25`, discovered a strict read-only tool and its input/output schemas, received its structured result, and got an error for an extra input field. A foreign browser Origin returned HTTP 403. No MCP session storage or model binding was configured.
- The published OAuth provider 1.4.0 exports `OAuthResourceServer` and `OAuthAuthorizationServer`. The local transport proof did not exercise hosted OAuth, cross-tenant permissions, or Map Planner's real publication reader. Those remain release checks.

The loopback Worker and HTTP fixture are available through [the MCP quickstart](closure-api.md#mcp-quickstart). The root preview deployment and the local MCP Worker have separate typed configurations.
