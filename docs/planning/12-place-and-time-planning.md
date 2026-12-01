# Planning places, work, routes and restrictions

**Proposed, December 1, 2026.** Map Planner should let an organizer coordinate what happens, where it happens, and when. One plan can hold a market layout, a cleanup or construction schedule, or a course and its actual traffic impacts. DTA closure parity and North Carolina reference coverage continue as parallel work. [Tracking issue #55](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/55)

## What people can plan

| Item | Basic workflow | Details available when needed |
| --- | --- | --- |
| Vendor or event location | Drop a pin or choose a named block and side. Give the spot a number or label and set its time. | Booth dimensions or footprint, setup and load-out windows, staff-only vendor assignments. The same placement tool can mark an aid station or staging spot. |
| Cleanup or construction work | Mark a point, street stretch, or work area. Set its hours or choose a named phase. | Work boundaries and notes, overlapping crew windows, and links to separately scheduled sidewalk, parking, lane or road impacts. |
| Running or cycling route | Select Run or Cycle, then draw or import a course and review it on the map. | Ordered legs, direction, laps, start/finish, checkpoints and start waves. Associate a route leg with a restriction only when traffic is actually affected. |
| Traffic restriction | Choose the road, its limits, impact and hours using the existing editor. | Direction, parking start, detour, evidence, private instructions and reviewed publication. |

Keep the map visible in the basic editor. Use one **Add to plan** action for a mixed plan, with **Location**, **Work area**, **Route**, and **Street restriction** choices. The most common controls are label, place, and time. Keep the existing street-first workflow for closure-only plans. Add a simple list that follows the map filter, accepts keyboard and written locations, and jumps to items on the map. Add a phase filter when phases exist. Use distinct symbols and text labels so an occupied booth, a route, and a restriction remain distinguishable without color.

## Proposed domain contract

Reuse the event workspace, draft revision and operation receipts, publication review, time validation, and source catalog. The current v1 plan contains only restrictions, enforces their required time windows and impact, and uses that shape for closure projections. Add a versioned, typed item model so each kind keeps its own validation. [Current plan schema and validation](../../packages/domain/src/index.ts) · [Road topology and linear references](11-regional-road-reference.md)

| Concept | Proposed contract |
| --- | --- |
| Plan revision | Keep organization and event identity, region and IANA timezone, schema version, expected revision, items, named phases, and private plan notes. Give each item and phase a stable ID. Reject unknown item types and broken references. |
| Item | Share ID, kind, label, location, lifecycle, optional schedule, and source metadata. Use a discriminated union for placement, work, route, and restriction. A restriction retains all of its existing required fields and validation. Kind-specific fields belong on their own schema. |
| Location | Support a pin, a line, an area, or a written location, with permitted geometry by kind. Store operator-drawn geometry and source-bound geometry with explicit provenance. A road-bound restriction continues to use its pinned, canonical road limits. |
| Street-side placement | Store an actual pin and a written address or block label. When known, record a relation to a versioned block, an along-block measure, and the side relative to the reference direction. A map pin beside a street is an operator placement. Independently sourced curb or sidewalk geometry can be reviewed and linked later. Preserve the pin when an updated centerline fails to match. |
| Schedule and phases | Store named phases with local start/end, timezone, and resolved instants. An item either uses an explicit interval or inherits a named phase interval. Show inherited times on the item. Split distinct uses into separate schedule entries so disjoint windows stay disjoint. Store dates across midnight explicitly. Untimed placements and routes can be saved as drafts. Timed restrictions still require valid intervals. |
| Route | Keep travel mode, ordered legs and direction, reviewed geometry, and stable checkpoint IDs. Preserve loops, deliberate retracing, and disconnected segments as reviewable cases. Bind to a source edge where supported or retain a reviewed manual path. |
| Related items | Link by typed relation and stable ID, such as a construction phase affecting a lane or an aid station belonging to a course. Links help review and filtering. Creating or moving an item does not create a restriction or grant permission to use the site. |

Use GeoJSON WGS 84 longitude/latitude at exchange boundaries, with bounded coordinates and geometry sizes. Keep the existing projected measurement model for source-bound limits, and declare the method for distances and footprint dimensions. Join versioned sidewalks, curbs, trails and greenways only when coverage, rights, direction, and topology are known. First support manual placement and reviewed routes. Test an east or west side selection on a reversed source edge and a path crossing a roadway at a different level. [GeoJSON RFC 7946](https://www.rfc-editor.org/rfc/rfc7946.html) · [Regional reference design](11-regional-road-reference.md)

### Versions and publication

- Read existing v1 saved plans and compatible device drafts through a normalization adapter. Preserve item IDs, road bindings, parking windows and saved revision semantics. Keep historical publications readable and never regenerate one during an upgrade. A v1 client attempting to replace a mixed revision must receive an explicit compatibility error, while its unsent edits remain recoverable.
- Keep DTA, existing closure endpoints, and the current closure MCP tools on the closure projection. Include only explicitly authored, reviewed restrictions. Keep closure IDs, day/range and parking overlap, withdrawal and cache behavior. The no-road-restrictions confirmation applies to restrictions only and can coexist with scheduled work or routes.
- Give wider plan publications their own reviewed projection and feature allowlists. Staff-only assignments, contacts, source files, and operational notes stay private. Preview exactly which items and fields will be published. Review the consequences of cancelling or withdrawing a published item across all associated representations.
- Use shared application operations and Zod schemas for browser, versioned HTTP/OpenAPI, and MCP. Start with published reads on an isolated fixture, then add separately scoped staff reads or revisioned draft writes when authorized. Define a mixed-item read with bounds by plan, date, and kind before adding tools. Exercise result parity, cancellation, revocation, and cross-workspace isolation. DTA compatibility stays at the existing HTTP boundary. [HTTP and MCP decision](../implementation/adr-004-api-and-mcp.md)
- Evaluate GPX for reviewed route and checkpoint exchange after the route model is tested. Treat WZDx and Connected Work Zone as interchange for eligible, approved traffic impacts. [GPX 1.1 schema](https://www.topografix.com/GPX/1/1/) · [USDOT WZDx](https://www.transportation.gov/av/data/wzdx) · [USDOT work-zone feed registry](https://data.transportation.gov/Roadways-and-Bridges/Work-Zone-Data-Feed-Registry/69qe-yiui)

## Delivery and acceptance

| Order | Deliverable | Evidence required |
| --- | --- | --- |
| 1 | **Synthetic market layout.** Place, label, move, and time one numbered stand on a named block alongside a closure. Use a point first and keep the exact footprint optional. | See both items in the same draft, recover and reopen them, use a written fallback, and verify the map/list on a phone and with the keyboard. Freeze legacy v1 closure output for the fixture, then add the booth and compare the closure projection. Prove the mixed publication returns the same sanitized snapshot through HTTP and MCP. |
| 2 | **Phased cleanup and construction.** Add named time windows and work locations. Link an actual restriction where the crew needs it. | Plan overlapping work and traffic windows, including a shift across midnight and a DST edge case. Shift one phase, review affected items and prove independent items keep their times. Check that uncoupled road and sidewalk work does not appear as a road closure. |
| 3 | **Running and cycling courses.** Review a manually drawn path, direction and checkpoints. Add route import/export after path review works. | Preserve order on a loop and a greenway connector with no verified road edge. Cover a missing connector, separate vehicle impact and course publication, and prove the same behavior in a second region. |

A separate planner for each activity would duplicate maps, review, and scheduling and make it harder to see overlaps. A freeform geometry layer could prototype layouts quickly but would leave schedules, impact semantics, and closure exports to convention. A small typed union allows mixed plans while letting individual workflows evolve. The first fixture should show whether the shared model can stay small. Revisit the design after the market fixture and a walkthrough with an organizer and the other developer.

## Shared implementation handoff

Review the item schema, legacy adapter, and synthetic fixture on [issue #55](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/55) before parallel changes. Split ownership after review. One developer owns domain validation, HTTP/MCP projections, and contract fixtures. The other owns the editor, map and list, and browser acceptance. Coordinate phase behavior with [editor issue #8](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/8) and API authorization with [issue #23](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/23) and [issue #40](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/40). Compare the plan against real operator workflows before committing to vendor assignment imports, true sidewalk footprints, or automatic route generation.
