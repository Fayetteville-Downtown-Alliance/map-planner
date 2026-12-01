---
name: map-planner-cocoding
description: Coordinate Map Planner development with another developer or coding agent through GitHub. Use for taking or splitting an issue, coordinating overlapping edits, reviewing a PR, handing off work, or reconciling the development branch with the hosted preview.
---

# Map Planner co-coding

Work in `Fayetteville-Downtown-Alliance/map-planner`. Read the [project direction](../../../docs/planning/project-direction.md) for the current development baseline. Use [roadmap issue #1](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/1) to find feature work and dependencies. Issue threads hold work status and decisions. PR threads hold feedback on a specific change.

## Before editing

- Check the checkout and remote refs, then read the relevant issue, recent comments, active PRs and branches. Confirm the agreed base before branching. If the default branch lags the runnable app, check the baseline tracking issue linked from the project direction. Record the actual base and full SHA in the handoff.
- Check the issue for an active owner. For new work, reuse an issue with matching acceptance criteria or create one when authorized. State the proposed owner, deliverable, touched areas and dependencies. An unassigned issue can still have an active contributor. Agree on a split before editing overlapping files or changing a shared domain, API, storage or renderer contract.
- Use a focused branch and a separate worktree when changes are concurrent. Preserve another developer's dirty work and published history. Resolve changes to shared contracts early and review the dependent changes against the agreed revision.

- For GIS work, use the [regional road reference design](../../../docs/planning/11-regional-road-reference.md). Agree on the source release, graph/version contract and who owns ingestion, restriction validation and public export before splitting the work.

## Review and handoff

- Read the issue and PR conversation, submitted reviews and inline review threads. Verify the current base, head SHA and CI result before reviewing or resuming. Check which revision each run tested. Refresh after new commits or updates from the other developer.
- For runnable app changes, use `npm run check` and the `quality` workflow as the shared evidence. For editor changes, review the affected interactions on the built app with `npm run test:browser` and report browser and device coverage. Include `npm run build:worker` and `npm run test:worker` for hosted-runtime changes. For GIS handoff, include the source and graph versions, CRS operation, any ambiguous matches and the API or export compatibility evidence. Inspect the GIS job results and fixtures. Preserve draft recovery, revision checks, write reconciliation and reviewed publication when changing those flows.
- Keep one concise thread update at a meaningful handoff or blocker. Include who is acting, the issue and PR, base and full head SHA, what changed, executed checks and gaps, remaining acceptance items, and the next owner and action. Use inline comments for line-specific findings and record shared decisions on the issue. Post only within the user's authorization and keep private records, credentials and local paths out of the public repo.
- Use precise states such as local, pushed, in review, merged and deployed. Verify the hosted revision through `/api/health` when reporting a deployment. For a write with an uncertain result, check the current issue, PR or Git ref before retrying. A handoff records the next action. The user or project maintainer authorizes merges, deployments and live integrations separately.
