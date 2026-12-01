@AGENTS.md

## GIS and regional expansion

Use the [regional road reference design](docs/planning/11-regional-road-reference.md) for ingestion, topology, and closure location changes. Use [ADR 002](docs/implementation/adr-002-source-bound-gis.md) for the implemented Fayetteville fixture and its test limits. Read [the co-coding workflow](.agents/skills/map-planner-cocoding/SKILL.md) before taking or handing off shared GIS work. Record the exact catalog, CRS operation, fixture and API behavior tested in the handoff.

The [Cumberland catalog implementation](docs/implementation/cumberland-road-catalog.md) records the county and city sources, checksums, and reproduction command. Verify both region scopes and the published source fields when extending the import.
