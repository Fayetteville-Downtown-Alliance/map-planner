# Map Planner

- Start with [DIRECTION.md](DIRECTION.md) for product priorities, the current work base, and shared ownership. Use the [project direction](docs/planning/project-direction.md) for the implementation evidence and pilot status.
- For shared issues, concurrent edits, review or handoff, use `map-planner-cocoding` by reading [the repository skill](.agents/skills/map-planner-cocoding/SKILL.md).
- Use synthetic fixtures for development and preview work. DTA remains the operational system through the proposed shadow pilot. See the [source inventory](docs/planning/02-source-inventory.md) and [open decisions](docs/planning/07-decisions-and-risks.md) before work involving upstream code, data or live integrations.

## Regional GIS work

- Read the [regional road reference design](docs/planning/11-regional-road-reference.md) before changing road sources, topology, route selection or geometry storage. Keep region-specific names, continuations, CRS and source precedence in versioned catalog data. Verify a second region using configuration and data.
- Use the [Cumberland import](docs/implementation/cumberland-road-catalog.md) to reproduce or extend the first bundled regional catalogs. Keep broad-area geometry server-side and serve bounded lookups. Reconcile city and county fixtures, source rights, and archived edition compatibility before a catalog refresh.
- Pin source and graph versions on mapped restrictions. Keep ordered coverage parts, exact limits and reviewed publication geometry reproducible through refreshes. Require explicit coverage at ambiguous junctions and preserve written limits when geometry is unresolved.
- Check the catalog, API/MCP, and native/DTA export contracts together when changing geometry or identity. Test version transitions, CRS and units, grade separation, and rollback against synthetic or approved fixtures.
