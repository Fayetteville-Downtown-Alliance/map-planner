# Cloudflare preview release

## Alpha.4 regional street limits

This prerelease adds citywide Fayetteville and Cumberland County street references, connected street stretches with named and map-selected limits, dated closure views, and local read-only MCP tools. Preview plans use browser-scoped synthetic workspaces. The GitHub release records the tagged revision, Worker version and verification. [Alpha.4 release](https://github.com/Fayetteville-Downtown-Alliance/map-planner/releases/tag/v0.1.0-alpha.4) · [Preview health](https://map-planner-preview.wemea-5ahhf.workers.dev/api/health)

## November 30, 2026 Published closures release

The preview served runtime revision `101238042c5265dc7df1e860c77a4b7f59dd416c` after the dated closure page deployed. It used the same browser workspace storage and signing key. A Hay Street practice publication created before deployment remained available at revision 2. Four hosted Worker checks passed, and the map and written list were inspected in desktop Chromium and iPhone-sized WebKit. The current runtime revision is available from [preview health](https://map-planner-preview.wemea-5ahhf.workers.dev/api/health). [Release verification](https://github.com/Fayetteville-Downtown-Alliance/map-planner/pull/41#issuecomment-7295618623) · [Main CI](https://github.com/Fayetteville-Downtown-Alliance/map-planner/actions/runs/46540045061)

## November 30, 2026 date-range release

The synthetic preview served main revision `5a1a546c9b985dacc8755fe533c8d7c173c61f2c` under Worker version `2e9bba7a-dbc6-43b9-adc9-8716023c3900`. The existing signing key and Durable Object binding preserved a pre-release synthetic event and its operation receipt. The four hosted Chromium and phone WebKit cases passed, including range reads, conditional HEAD, withdrawal, and workspace isolation. Hosted ETag checks compare the validator value because Cloudflare can weaken a strong validator on a compressed response. [Main CI](https://github.com/Fayetteville-Downtown-Alliance/map-planner/actions/runs/46532230770) · [Cloudflare ETag behavior](https://developers.cloudflare.com/cache/reference/etag-headers/)

## Initial preview

Live URL: [Map Planner preview](https://map-planner-preview.wemea-5ahhf.workers.dev/)

First deployed and verified November 9, 2026. Work branch: `planning/standalone-migration`. This is a synthetic demonstration with one browser workspace per signed cookie; workspaces expire after seven days. Publications remain inside that workspace. Production sign-in, shared organizational publishing, real City/business imports and outbound delivery are not enabled.

## Exact initial deployment

- Worker: `map-planner-preview`; own SQLite Durable Object class `PreviewWorkspace`.
- Application source: `8ed769a4abbd9ad7b5387af514da367e52d817aa`.
- Cloudflare version: `f199558f-c201-4f84-af91-94bc2ebd182b`.
- Health: `/api/health` returned 200, `isolated-synthetic-preview`, `0.1.0-alpha.3`, matching source revision and `outboundDelivery: false`.
- [CI 42739123306](https://github.com/Fayetteville-Downtown-Alliance/map-planner/actions/runs/42739123306) passed both jobs: 29 source tests, 21 loopback browser cases, four Workers-runtime/browser cases, and independent QGIS/PostGIS checks.
- The same four Workers cases passed against the real URL with valid public TLS: desktop Chromium and phone WebKit emulation, all three renderers under CSP, save/device-draft recovery/reload, publish/private projection/withdraw, separate workspace event/receipt denial, operation replay/body conflict, stale revision, origin/forged-cookie denial, blocked external metadata and missing-asset 404s.
- Reviewed the deployed phone screenshot. No physical-device, assistive-technology, enterprise identity, large-layer performance or GIS desktop-client acceptance is claimed.

The follow-up documentation commit is redeployed from a clean tree using the same secret and namespace; the alpha.3 annotated tag records the final revision/version/CI and persistence-check receipt. The actual implementation is unchanged by this receipt update. An existing synthetic event/operation was retained for the cross-version read-back check; no private cookie/key is stored in Git.

## Reproduce and operate

Read [ADR 003](adr-003-cloudflare-preview.md) for local HTTPS tests, `cf` commands, secret handling and limits. `npm run build:worker` captures current Git identity. Deploy the clean build with the pinned CLI and existing preview signing secret; verify the reported revision before declaring acceptance. CI has no deployment credentials or automatic production release.

The preview root, API and health are no-store; static assets are hashed. Worker logs avoid request bodies/cookies and query strings, with sampled traces. HMAC cookies use Secure/HttpOnly/host-only/SameSite=Lax. Per-IP issuance/API and per-workspace write/event limits bound the demo; they do not establish account-wide cost protection or production authorization. Each workspace's cleanup alarm is scheduled for expiry; an actual seven-day retention drill has not yet elapsed.

Issues [#28](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/28) (this preview), [#5](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/5) (production identity), [#18](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/18) (operational release gates), and [#27](https://github.com/Fayetteville-Downtown-Alliance/map-planner/issues/27) (PostGIS application adapter) distinguish preview completion from production acceptance.
