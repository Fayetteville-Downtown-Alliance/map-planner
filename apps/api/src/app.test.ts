import { afterEach, beforeEach, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createApp } from './app'
import { PlannerStore } from './store'
import { anchorFor, clippedGeometry, emptyPlan, regions, roadsFor, siteLayoutPresets, type Plan } from '@map-planner/domain'
let store: PlannerStore
let app: ReturnType<typeof createApp>
beforeEach(() => { store = new PlannerStore(':memory:'); app = createApp(store, { sandbox: true }) })
afterEach(() => store.close())
function request(path: string, method = 'GET', body?: unknown, id = randomUUID()) {
  return app.request(`http://127.0.0.1:8788/api/v1/${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': id }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
}
const input = { title: 'Synthetic test event', date: '2026-11-20', regionId: 'demo-east' }
const plan: Plan = { ...emptyPlan(), notes: 'PRIVATE NOTES', entries: [{ id: 'sample', label: 'Synthetic street', referenceId: '', geometry: { type: 'Point', coordinates: [-78.88, 35.052] }, impact: 'full', status: 'planned', direction: 'both', startsAt: '2026-11-20T10:00', endsAt: '2026-11-20T15:00', parkingStartsAt: '', sourceUrl: '', detour: '', accessNotes: 'PRIVATE ACCESS' }] }
it('persists save/publish/edit/withdraw with immutable public snapshots and no delivery transport', async () => {
  const created = await (await request('organizations/sandbox/events', 'POST', input)).json()
  const path = `organizations/sandbox/events/${created.id}`
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 0, plan })).status).toBe(200)
  expect((await request('public/sandbox/closures')).status).toBe(200)
  expect((await (await request('public/sandbox/closures')).json()).events).toEqual([])
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 1 })).status).toBe(200)
  const first = await request('public/sandbox/closures?format=geojson')
  const etag = first.headers.get('etag')!
  expect(first.headers.get('content-type')).toContain('application/geo+json')
  expect(await first.text()).not.toMatch(/PRIVATE|accessNotes|notes/)
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 2, plan: emptyPlan() })).status).toBe(200)
  const unchanged = await request('public/sandbox/closures?format=geojson')
  expect(unchanged.headers.get('etag')).toBe(etag)
  expect((await app.request('http://127.0.0.1:8788/api/v1/public/sandbox/closures?format=geojson', { headers: { 'If-None-Match': etag } })).status).toBe(304)
  expect((await request(`${path}/withdraw`, 'POST', { expectedRevision: 3 })).status).toBe(200)
  expect((await (await request('public/sandbox/closures')).json()).events).toEqual([])
})
it('reconciles retries by receipt and rejects changed content with reused operation IDs', async () => {
  const key = randomUUID()
  const first = await (await request('organizations/sandbox/events', 'POST', input, key)).json()
  const again = await (await request('organizations/sandbox/events', 'POST', input, key)).json()
  expect(again.id).toBe(first.id)
  expect((await (await request(`organizations/sandbox/operations/${key}`)).json()).id).toBe(first.id)
  expect((await request('organizations/sandbox/events', 'POST', { ...input, title: 'Different' }, key)).status).toBe(409)
  expect(store.list('sandbox')).toHaveLength(1)
})
it('atomically refuses stale plans and scopes all child lookups', async () => {
  const created = await (await request('organizations/sandbox/events', 'POST', input)).json()
  store.create('other-tenant', randomUUID(), input)
  expect((await request(`organizations/sandbox/events/${created.id}/plan`, 'PATCH', { expectedRevision: 0, plan })).status).toBe(200)
  const stale = await request(`organizations/sandbox/events/${created.id}/plan`, 'PATCH', { expectedRevision: 0, plan: emptyPlan() })
  expect(stale.status).toBe(409)
  expect(store.get('sandbox', created.id).plan.entries).toHaveLength(1)
  expect((await request(`organizations/other-tenant/events/${created.id}`)).status).toBe(404)
  expect(() => store.get('other-tenant', created.id)).toThrow()
})
it('enforces origin/host/header/body/query limits and fails closed outside the sandbox', async () => {
  expect(() => createApp(store, { sandbox: false })).toThrow(/Production/)
  expect((await app.request('http://evil.example/api/health')).status).toBe(403)
  expect((await app.request('http://127.0.0.1:8788/api/health', { headers: { Origin: 'https://evil.example' } })).status).toBe(403)
  expect((await app.request('http://127.0.0.1:8788/api/v1/organizations/sandbox/events', { method: 'POST', body: '{}' })).status).toBe(403)
  expect((await request('public/sandbox/closures?date=2026-02-30')).status).toBe(400)
  expect((await request('public/sandbox/closures?token=secret')).status).toBe(400)
  expect((await request('organizations/sandbox/events', 'POST', { ...input, notes: 'x'.repeat(140_000) })).status).toBe(413)
})
it('rejects invalid time windows without updating a saved revision', async () => {
  const created = store.create('sandbox', randomUUID(), input)
  const invalid = { ...plan, entries: [{ ...plan.entries[0], endsAt: plan.entries[0].startsAt }] }
  expect((await request(`organizations/sandbox/events/${created.id}/plan`, 'PATCH', { expectedRevision: 0, plan: invalid })).status).toBe(400)
  expect(store.get('sandbox', created.id).revision).toBe(0)
})
it('bounds repeated source inspections without accepting arbitrary URLs or making writes', async () => {
  let fetches = 0
  const metadataApp = createApp(store, { sandbox: true, fetcher: async () => {
    fetches++
    return Response.json({ name: 'Synthetic schema', geometryType: 'esriGeometryPoint', fields: [] })
  } })
  for (let i = 0; i < 20; i++) expect((await metadataApp.request('http://127.0.0.1:8788/api/v1/reference-sources/fayetteville-streets/metadata')).status).toBe(200)
  const limited = await metadataApp.request('http://127.0.0.1:8788/api/v1/reference-sources/fayetteville-streets/metadata')
  expect(limited.status).toBe(429)
  expect(limited.headers.get('Retry-After')).toBe('60')
  expect(fetches).toBe(20)
  expect(store.list('sandbox')).toEqual([])
})
it('rejects forged source geometry without an audit/version write and publishes flat source provenance', async () => {
  const road = roadsFor(regions[0]).find(r => r.id.endsWith('-curve'))!
  const reference = anchorFor(regions[0], road, .2, .8)
  const created = store.create('sandbox', randomUUID(), input)
  const path = `organizations/sandbox/events/${created.id}`
  const partial = { ...plan, entries: [{ ...plan.entries[0], referenceId: road.id, reference, geometry: clippedGeometry(road, reference) }] }
  const forged = { ...partial, entries: [{ ...partial.entries[0], geometry: road.geometry }] }
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 0, plan: forged })).status).toBe(400)
  expect(store.get('sandbox', created.id).revision).toBe(0)
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 0, plan: partial })).status).toBe(200)
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 1 })).status).toBe(200)
  const result = await (await request('public/sandbox/closures?format=geojson')).json()
  expect(result.features[0].properties).toMatchObject({ sourceId: 'synthetic-demo-east', startFraction: .2, endFraction: .8, geometryStatus: 'source-bound-synthetic', publicationVersion: 2 })
  expect(result.features[0].properties).not.toHaveProperty('reference')
})

it('scopes the regional catalogs and bounds name, viewport and exact reference lookups', async () => {
  const cityRoads = 'regions/fayetteville-city/roads'
  const countyRoads = 'regions/cumberland-county/roads'
  const city = await (await request(`${cityRoads}?search=Person+Street`)).json()
  expect(city.region.regionalRoads).toMatchObject({ count: 13331, edition: '2026' })
  expect(city.roads[0]).toMatchObject({ streetName: 'Person St', geometry: { type: 'LineString' } })

  const first = await (await request(`${countyRoads}?search=Wade+Stedman+Road`)).json()
  const second = await (await request(`${countyRoads}?search=Wade+Stedman+Rd&page=2`)).json()
  expect(first.region.regionalRoads.count).toBe(24046)
  expect(first).toMatchObject({ roads: expect.any(Array), nextPage: 2, truncated: true })
  expect(first.roads).toHaveLength(50)
  expect(second.roads).toHaveLength(2)
  expect(second.nextPage).toBeNull()
  expect(new Set([...first.roads, ...second.roads].map(road => road.id)).size).toBe(52)
  expect(await (await request(`${cityRoads}?search=Wade+Stedman+Rd`)).json()).toMatchObject({ roads: [] })
  const road = second.roads[0]
  expect(await (await request(`${countyRoads}?ids=${road.id}`)).json()).toMatchObject({ roads: [road] })
  expect(await (await request(`${cityRoads}?ids=${road.id}`)).json()).toMatchObject({ roads: [] })

  const viewport = await (await request(`${countyRoads}?bbox=-79.12,34.83,-78.49,35.27`)).json()
  expect(viewport).toMatchObject({ nextPage: null, truncated: true })
  expect(viewport.roads).toHaveLength(240)
  for (const query of ['bbox=-79,,-78,35', 'bbox=-81,34,-78,35', 'search=hay&ids=tiger-123', 'page=2', 'ids=' + Array(33).fill(road.id).join(',')]) {
    expect((await request(`${countyRoads}?${query}`)).status, query).toBe(400)
  }
  expect((await (await request('regions/fayetteville/roads')).json()).roads.length).toBeGreaterThan(175)
})

it('pins regional restrictions to a region and dataset through save and publication', async () => {
  const region = regions.find(candidate => candidate.id === 'cumberland-county')!
  const { roads: [road] } = await (await request('regions/cumberland-county/roads?search=Wade+Stedman+Road')).json()
  const reference = anchorFor(region, road, .25, .75)
  const geometry = clippedGeometry(road, reference)
  const entry = { ...plan.entries[0], label: road.label, referenceId: road.id, reference, geometry }
  const submit = (eventId: string, restriction: Plan['entries'][number]) => request(
    `organizations/sandbox/events/${eventId}/plan`, 'PATCH', { expectedRevision: 0, plan: { ...plan, entries: [restriction] } },
  )
  const city = store.create('sandbox', randomUUID(), { ...input, regionId: 'fayetteville-city' })
  expect((await submit(city.id, entry)).status).toBe(400)

  const county = store.create('sandbox', randomUUID(), { ...input, regionId: region.id })
  expect((await submit(county.id, { ...entry, reference: undefined })).status).toBe(400)
  expect((await submit(county.id, { ...entry, reference: { ...reference, datasetVersion: 'different-release' } })).status).toBe(400)
  expect((await submit(county.id, { ...entry, geometry: road.geometry })).status).toBe(400)
  expect(store.get('sandbox', county.id).revision).toBe(0)
  expect((await submit(county.id, entry)).status).toBe(200)
  expect((await request(`organizations/sandbox/events/${county.id}/publish`, 'POST', { expectedRevision: 1 })).status).toBe(200)
  const feed = await (await request('public/sandbox/closures?format=geojson')).json()
  expect(feed.features).toEqual([expect.objectContaining({ geometry, properties: expect.objectContaining({
    sourceId: 'us-census-tiger-roads', datasetVersion: 'tiger-2026-cumberland-v1', featureId: road.id,
    geometryStatus: 'source-bound-regional-reference', startFraction: .25, endFraction: .75, publicationVersion: 2,
  }) })])
})

it('returns one connected street or distinct verified sections and preserves route lineage', async () => {
  const path = 'regions/fayetteville-city/streets'
  const { streets } = await (await request(`${path}?search=Levenhall+Drive`)).json()
  expect(streets).toHaveLength(1)
  const { road, stops } = await (await request(`${path}/${streets[0].id}`)).json()
  expect(road.edgeIds).toEqual(['tiger-64216530', 'tiger-64218228', 'tiger-64216537'])
  expect(stops.map((stop: { label: string }) => stop.label)).toEqual([
    'Dead end', 'Murray Hill Rd (west junction)', 'Harlow Dr', 'Murray Hill Rd (east junction)',
  ])
  const { streets: harlow } = await (await request(`${path}?search=harlow`)).json()
  expect(harlow).toEqual([expect.objectContaining({ name: 'Harlow Dr', label: 'Harlow Dr' })])
  const { streets: branches } = await (await request(`${path}?search=Cliffdale+Road`)).json()
  expect(branches.filter((street: { name: string }) => street.name === 'Cliffdale Rd').length).toBeGreaterThan(1)
  const { streets: aliases } = await (await request('regions/cumberland-county/streets?search=US+401+Business')).json()
  expect(aliases).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'US Hwy 401 Bus' })]))
  const { streets: outside } = await (await request('regions/cumberland-county/streets?search=Wade+Stedman')).json()
  expect(outside.length).toBeGreaterThan(0)
  expect((await request(`${path}/${outside[0].id}`)).status).toBe(404)

  const region = regions.find(candidate => candidate.id === 'fayetteville-city')!
  const event = store.create('sandbox', randomUUID(), { ...input, regionId: region.id })
  const write = `organizations/sandbox/events/${event.id}`
  const reference = anchorFor(region, road, stops[1].fraction, stops[3].fraction)
  const geometry = clippedGeometry(road, reference)
  const restriction = { ...plan.entries[0], referenceId: road.id, reference, geometry }
  const submit = (candidate: Plan['entries'][number]) => request(`${write}/plan`, 'PATCH', {
    expectedRevision: 0, plan: { ...plan, entries: [candidate] },
  })
  expect((await submit({ ...restriction, reference: { ...reference, edgeIds: [...road.edgeIds].reverse() } })).status).toBe(400)
  expect((await submit({ ...restriction, geometry: road.geometry })).status).toBe(400)
  expect((await submit(restriction)).status).toBe(200)
  expect((await request(`${write}/publish`, 'POST', { expectedRevision: 1 })).status).toBe(200)
  const { features } = await (await request('public/sandbox/closures?format=geojson')).json()
  expect(features).toEqual([expect.objectContaining({ geometry, properties: expect.objectContaining({
    featureId: road.id, startFraction: stops[1].fraction, endFraction: 1, sourceEdgeIds: road.edgeIds,
  }) })])
  expect(await (await request(`regions/fayetteville-city/roads?ids=${road.id}`)).json()).toMatchObject({ roads: [road] })
})

it('saves vendor placements without changing closure snapshots and shares them only on reviewed publication', async () => {
  const created = store.create('sandbox', randomUUID(), input)
  const path = `organizations/sandbox/events/${created.id}`
  const publicPath = `public/sandbox/plans/${created.id}`
  const vendor = {
    id: 'booth-01', kind: 'vendor', label: 'Booth 01', location: 'North sidewalk near the corner', side: 'north',
    geometry: { type: 'Point', coordinates: [-78.879, 35.053] }, pinSource: 'operator',
    startsAt: '2026-11-20T08:00', endsAt: '2026-11-20T12:00',
  }
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 0, plan })).status).toBe(200)
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 1 })).status).toBe(200)
  const feeds = ['public/sandbox/closures?format=geojson', 'public/sandbox/closures?contract=dta&date=2026-11-20']
  const before = await Promise.all(feeds.map(async path => {
    const response = await request(path)
    return [response.headers.get('etag'), await response.text()]
  }))

  const mixed = { ...plan, version: 2, placements: [vendor] }
  const invalid = await request(`${path}/plan`, 'PATCH', { expectedRevision: 2, plan: {
    ...mixed, placements: [{ ...vendor, endsAt: '' }],
  } })
  expect(invalid.status).toBe(400)
  const added = await request(`${path}/plan`, 'PATCH', { expectedRevision: 2, plan: mixed })
  expect(added.status).toBe(200)
  expect((await added.json()).plan.placements).toEqual([vendor])
  for (const [index, feed] of feeds.entries()) {
    const response = await request(feed)
    expect([response.headers.get('etag'), await response.text()]).toEqual(before[index])
  }

  const legacyEdit = await request(`${path}/plan`, 'PATCH', { expectedRevision: 3, plan })
  expect(legacyEdit.status).toBe(409)
  expect((await legacyEdit.json()).error.code).toBe('plan_version_required')
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 3 })).status).toBe(409)
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 3, includeVendorLocations: false })).status).toBe(200)
  expect((await (await request(publicPath)).json()).items.map((item: { kind: string }) => item.kind)).toEqual(['restriction'])
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 4, includeVendorLocations: true })).status).toBe(200)

  const mixedPublication = await (await request(publicPath)).json()
  expect(mixedPublication.items).toMatchObject([
    { kind: 'restriction', id: plan.entries[0].id },
    { ...vendor, startsAtUtc: '2026-11-20T13:00:00Z' },
  ])
  expect(JSON.stringify(mixedPublication)).not.toMatch(/PRIVATE|accessNotes|notes/)
  expect(await (await request(feeds[0])).text()).not.toContain(vendor.label)
  expect((await request('public/other/plans/' + created.id)).status).toBe(404)
  expect((await request(`${path}/withdraw`, 'POST', { expectedRevision: 5 })).status).toBe(200)
  expect((await request(publicPath)).status).toBe(404)
})

it('saves v3 site layouts in the revisioned plan while keeping them out of public projections', async () => {
  const created = await (await request('organizations/sandbox/events', 'POST', input)).json()
  const path = `organizations/sandbox/events/${created.id}`
  const publicPath = `public/sandbox/plans/${created.id}`
  const layout = siteLayoutPresets[0].layout
  const planV3 = { ...plan, version: 3, placements: [], siteLayout: layout }

  const saved = await request(`${path}/plan`, 'PATCH', { expectedRevision: 0, plan: planV3 })
  expect(saved.status).toBe(200)
  expect((await saved.json()).plan).toMatchObject({ version: 3, siteLayout: layout })
  expect(store.get('sandbox', created.id).plan).toMatchObject({ version: 3, siteLayout: layout })

  const downgrade = await request(`${path}/plan`, 'PATCH', { expectedRevision: 1, plan: { ...plan, version: 2, placements: [] } })
  expect(downgrade.status).toBe(409)
  expect((await downgrade.json()).error.code).toBe('plan_version_required')
  expect(store.get('sandbox', created.id).plan).toMatchObject({ version: 3, siteLayout: layout })

  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 1, includeVendorLocations: false })).status).toBe(200)
  const publicPlan = await (await request(publicPath)).json()
  expect(publicPlan.items.map((item: { kind: string }) => item.kind)).toEqual(['restriction'])
  expect(JSON.stringify(publicPlan)).not.toContain('siteLayout')
  const closureFeed = await (await request('public/sandbox/closures?format=geojson')).text()
  expect(closureFeed).not.toContain('siteLayout')
  expect(closureFeed).not.toContain('Chess Park')

  // Including the site layout is an explicit choice; it publishes positions and vendors, never item notes.
  const withNotes = { ...planV3, siteLayout: { ...layout, items: layout.items.map(item => item.id === 'tent-1' ? { ...item, vendor: 'Synthetic Pottery', notes: 'PRIVATE load-in gate' } : item) } }
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 2, plan: withNotes })).status).toBe(200)
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 3, includeVendorLocations: false, includeSiteLayout: 'yes' })).status).toBe(400)
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 3, includeVendorLocations: false, includeSiteLayout: true })).status).toBe(200)
  const withSite = await (await request(publicPath)).json()
  expect(withSite.siteLayout.items).toHaveLength(layout.items.length)
  expect(withSite.siteLayout.items.find((item: { id: string }) => item.id === 'tent-1')).toMatchObject({ vendor: 'Synthetic Pottery' })
  expect(JSON.stringify(withSite)).not.toContain('PRIVATE')
  expect(await (await request('public/sandbox/closures?format=geojson')).text()).not.toContain('Synthetic Pottery')
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 4, includeVendorLocations: false, includeSiteLayout: false })).status).toBe(200)
  expect(await (await request(publicPath)).json()).not.toHaveProperty('siteLayout')
})

it('publishes a site layout without any road restriction', async () => {
  const created = await (await request('organizations/sandbox/events', 'POST', input)).json()
  const path = `organizations/sandbox/events/${created.id}`
  const planV3 = { ...emptyPlan(), version: 3, placements: [], siteLayout: siteLayoutPresets[0].layout }
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 0, plan: planV3 })).status).toBe(200)
  const refused = await request(`${path}/publish`, 'POST', { expectedRevision: 1, includeVendorLocations: false })
  expect(refused.status).toBe(400)
  expect((await refused.json()).error.message).toMatch(/site layout/)
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 1, includeVendorLocations: false, includeSiteLayout: true })).status).toBe(200)
  const published = await (await request(`public/sandbox/plans/${created.id}`)).json()
  expect(published.items).toEqual([])
  expect(published.siteLayout.name).toBe(siteLayoutPresets[0].layout.name)
})
