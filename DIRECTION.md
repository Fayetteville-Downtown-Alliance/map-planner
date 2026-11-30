# Direction: Map Planner

Map Planner will become the upstream system for planning, reviewing, and publishing the road closures displayed by DTA and other sites. Match DTA's road-closure workflows first. Make the workflow usable throughout North Carolina, then expand to additional U.S. jurisdictions as sources and operations are verified. [Product roadmap](docs/roadmap.md)

## What already exists

- `v0.1.0-alpha.3` is the runnable synthetic baseline. Its editor supports source-bound road limits, points, and written restrictions. It has revisioned saves, draft recovery, reviewed publication and withdrawal, and workspace-scoped JSON/GeoJSON. [App source and local setup](https://github.com/Fayetteville-Downtown-Alliance/map-planner/tree/v0.1.0-alpha.3) · [Hosted preview](https://map-planner-preview.wemea-5ahhf.workers.dev/)
- In a runnable checkout, look in `apps/web` for the editor, `apps/api` and `apps/worker` for the two runtimes, and `packages/domain` and `packages/gis` for the shared validation and spatial logic. Check existing tests before proposing a new surface. [Implementation status](https://github.com/Fayetteville-Downtown-Alliance/map-planner/blob/v0.1.0-alpha.3/docs/implementation/status.md)
- The shared development base is `main`. The runnable alpha includes date-range reads, the pinned DTA downtown Fayetteville street reference, and an opt-in DTA-style preview API. Use issue #30 to coordinate the next owners. [Baseline issue #30](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/30) · [Integration PR #35](https://github.com/Fayetteville-Downtown-Alliance/map-planner/pull/35) · [Date ranges PR #37](https://github.com/Fayetteville-Downtown-Alliance/map-planner/pull/37)

## Priorities

1. Coordinate the next owners in #30. The current direction continues the earlier proposal's decisions on independence, published versions, and the shadow pilot. [Prior direction proposal](https://github.com/Fayetteville-Downtown-Alliance/map-planner/pull/29)
2. Resolve pilot identity, storage, and source rights in #2. In parallel, choose a bounded synthetic parity slice with the other developer and record its acceptance criteria on the relevant issue. [Pilot decisions](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/2) · [GitHub backlog](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/1)
3. Verify a read-only DTA shadow pilot before adopting Map Planner as the upstream publisher for DTA and a second site. Qualify statewide road references and jurisdiction coverage before expanding nationwide. [Roadmap and acceptance criteria](docs/roadmap.md)

## Decisions and constraints

- Keep Map Planner's identity, storage, and deployments independent. DTA remains the editing authority for live events through the shadow pilot. Transfer authority once per adopted event after compatibility, rollback, and maintainer acceptance are recorded.
- Save drafts separately from reviewed, immutable public versions. Keep private sources and outbound notices behind their own explicit actions. Existing DTA routes and public contract remain compatibility requirements.
- Use synthetic plans in development and the hosted preview. Attribute the pinned downtown reference to the City of Fayetteville and DTA. Before copying upstream code or importing real data, pin the source and verify rights and attribution. Keep reference geometry, organizer publications, and external advisories distinguishable. [Decisions and risks](docs/planning/07-decisions-and-risks.md)

## Working with the other developer

- Read `AGENTS.md`, the co-coding skill, and the current issue and PR discussion before assigning or editing. Confirm the base SHA, who owns the slice, and which files or contracts it touches. Coordinate overlaps before parallel writes.
- Work in a focused branch or scratch worktree. Preserve the other developer's branch and local changes. Record the exact candidate, executed checks, and next owner in the handoff. Use reviewable PRs and follow the agreed merge and deployment authority. [Co-coding skill](.agents/skills/map-planner-cocoding/SKILL.md)
