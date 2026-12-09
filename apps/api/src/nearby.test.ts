import { afterEach, beforeEach, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createApp } from './app'
import { PlannerStore } from './store'
import { emptyPlan, nearbyResultSchema, nearbyWindows, type Plan } from '@map-planner/domain'
import type { NearbyLookup, NearbyLookupResult, NearbySourceRecord } from '@map-planner/gis'
let store: PlannerStore
let lookups: NearbyLookup[]
let answer: (lookup: NearbyLookup) => Promise<NearbyLookupResult>
beforeEach(() => { store = new PlannerStore(':memory:'); lookups = []; answer = async () => synthetic() })
afterEach(() => store.close())
const makeApp = (options: { hostedPreview?: boolean; nearbyCacheLimit?: number } = {}) => createApp(store, { sandbox: true, ...options,
  nearbyLookup: lookup => { lookups.push(lookup); return answer(lookup) } })
const get = (app: ReturnType<typeof createApp>, query: string) => app.request(`http://127.0.0.1:8788/api/v1/organizations/sandbox/nearby?${query}`)
const easternToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const status = (sourceId: NearbySourceRecord['sourceId'], extra: Partial<NearbySourceRecord> = {}): NearbySourceRecord => ({
  sourceId, name: `Synthetic ${sourceId}`, url: `https://example.invalid/${sourceId}`, retrievedAt: new Date().toISOString(),
  newestRecord: '2026-09-07', stale: sourceId === 'cumberland-permits', rights: 'public-record', ...extra })
const synthetic = (errors: { trc?: string; permits?: string } = {}): NearbyLookupResult => ({
  items: [
    ...(errors.trc ? [] : [{ id: 'fayetteville-trc:TRC-SYN-01', kind: 'development-review' as const, sourceId: 'fayetteville-trc' as const,
      reference: 'TRC-SYN-01', title: 'Synthetic Hay Street Lofts', address: '210 Synthetic Hay St', detail: 'Residential · Preliminary · 12 units',
      date: '2026-12-02', dateLabel: 'Review meeting' as const, status: null, lon: -78.8807, lat: 35.0531, distanceM: 80 }]),
    ...(errors.permits ? [] : [{ id: 'cumberland-permits:FIRE-SYN-0001', kind: 'event-permit' as const, sourceId: 'cumberland-permits' as const,
      reference: 'FIRE-SYN-0001', title: 'Fire', address: '301 Synthetic Hay St', detail: 'Fire · Special Event/Exhibit/Trade Show',
      date: '2026-08-20', dateLabel: 'Applied' as const, status: 'Scheduled', lon: -78.8812, lat: 35.053, distanceM: 30 }]),
  ],
  sources: [status('fayetteville-trc', errors.trc ? { error: errors.trc } : {}), status('cumberland-permits', errors.permits ? { error: errors.permits } : {})],
})
const lot = 'lon=-78.8815&lat=35.053&radius=300&date=2026-12-12'

it('refuses queries outside Cumberland County, unsupported radii, bad dates and unknown fields before any lookup', async () => {
  const app = makeApp()
  for (const query of ['lon=-80.1&lat=35.05&date=2026-12-12', 'lon=-78.88&lat=36.2&date=2026-12-12', 'lon=-78.88&lat=35.05&radius=900&date=2026-12-12',
    'lon=-78.88&lat=35.05&radius=10&date=2026-12-12', 'lon=-78.88&lat=35.05&radius=300.5&date=2026-12-12', 'lon=-78.88&lat=35.05&date=tomorrow',
    'lon=-78.88&lat=35.05&date=2026-02-30', 'lon=-78.88&lat=35.05', 'lat=35.05&date=2026-12-12', `${lot}&outFields=*`]) {
    const response = await get(app, query)
    expect(response.status, query).toBe(400)
    const body = await response.json()
    expect(body.error.code, query).toBe('validation')
    expect(body.error.message, query).toEqual(expect.any(String))
  }
  expect(lookups).toEqual([])
  expect((await app.request(`http://127.0.0.1:8788/api/v1/organizations/other/nearby?${lot}`)).status).toBe(404)
  expect(lookups).toEqual([])
})

it('serves the hosted preview with the same validation and lookup as the local sandbox', async () => {
  const app = makeApp({ hostedPreview: true })
  const refused = await get(app, 'lon=-80&lat=1&radius=900')
  expect(refused.status).toBe(400)
  expect((await refused.json()).error.code).toBe('validation')
  expect(lookups).toEqual([])
  const response = await get(app, lot)
  expect(response.status).toBe(200)
  expect(lookups).toHaveLength(1)
  expect((await response.json()).sources.map((s: { rights: string }) => s.rights)).toEqual(['public-record', 'public-record'])
})

it('returns a validated private result with event-date windows and no-store caching', async () => {
  const response = await get(makeApp(), 'lon=-78.881504&lat=35.0530004&radius=150&date=2026-12-12')
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  const body = await response.json()
  expect(nearbyResultSchema.safeParse(body).success).toBe(true)
  expect(body).toMatchObject({ center: { lon: -78.8815, lat: 35.053 }, radiusM: 150, windows: nearbyWindows('2026-12-12') })
  expect(body.items.map((item: { reference: string }) => item.reference)).toEqual(['TRC-SYN-01', 'FIRE-SYN-0001'])
  expect(lookups).toEqual([{ lon: -78.8815, lat: 35.053, radiusM: 150, today: easternToday(), windows: nearbyWindows('2026-12-12') }])
  await get(makeApp(), 'lon=-78.8815&lat=35.053&date=2026-12-12')
  expect(lookups[1].radiusM).toBe(300)
})

it('serves repeated queries from the cache, normalizing coordinates to five decimals', async () => {
  const app = makeApp()
  const first = await (await get(app, lot)).json()
  expect(await (await get(app, 'lon=-78.881500004&lat=35.053000004&radius=300&date=2026-12-12')).json()).toEqual(first)
  expect(lookups).toHaveLength(1)
  await get(app, 'lon=-78.8815&lat=35.053&radius=600&date=2026-12-12')
  await get(app, 'lon=-78.8815&lat=35.053&radius=300&date=2026-12-13')
  expect(lookups).toHaveLength(3)
})

it('does not cache when the nearby cache limit is zero', async () => {
  const app = makeApp({ nearbyCacheLimit: 0 })
  expect((await get(app, lot)).status).toBe(200)
  expect((await get(app, lot)).status).toBe(200)
  expect(lookups).toHaveLength(2)
}, 2000)

it('limits upstream lookups to 20 per minute while still serving cached results', async () => {
  const app = makeApp()
  for (let i = 0; i < 20; i++) expect((await get(app, `lon=${(-78.88 - i / 1000).toFixed(3)}&lat=35.05&date=2026-12-12`)).status).toBe(200)
  const limited = await get(app, 'lon=-78.95&lat=35.05&date=2026-12-12')
  expect(limited.status).toBe(429)
  expect(limited.headers.get('Retry-After')).toBe('60')
  expect((await limited.json()).error.code).toBe('source_rate_limit')
  expect(lookups).toHaveLength(20)
  expect((await get(app, 'lon=-78.880&lat=35.05&date=2026-12-12')).status).toBe(200)
  expect(lookups).toHaveLength(20)
})

it('returns the other source when one fails, and 502 without upstream text when both fail', async () => {
  answer = async () => synthetic({ permits: 'Cumberland County permits could not be read (HTTP 503).' })
  const app = makeApp()
  const partial = await get(app, lot)
  expect(partial.status).toBe(200)
  const body = await partial.json()
  expect(nearbyResultSchema.safeParse(body).success).toBe(true)
  expect(body.items.map((item: { sourceId: string }) => item.sourceId)).toEqual(['fayetteville-trc'])
  expect(body.sources[1]).toMatchObject({ sourceId: 'cumberland-permits', error: 'Cumberland County permits could not be read (HTTP 503).', rights: 'public-record' })
  expect(body.sources[0]).not.toHaveProperty('error')

  const upstream = 'UPSTREAM-SECRET Invalid token at https://gis.example.invalid/arcgis?token=abc'
  answer = async () => synthetic({ trc: upstream, permits: upstream })
  for (let attempt = 0; attempt < 2; attempt++) {
    const failed = await get(app, 'lon=-78.88&lat=35.05&date=2026-12-12')
    expect(failed.status).toBe(502)
    const text = await failed.text()
    expect(text).not.toMatch(/UPSTREAM|token|arcgis/)
    expect(JSON.parse(text).error.code).toBe('source_unavailable')
  }
  expect(lookups).toHaveLength(3)
})

it('answers 502 when the lookup throws or returns fields outside the contract, without leaking them', async () => {
  const app = makeApp()
  answer = async () => { throw new Error('UPSTREAM-SECRET connection reset by gis.example.invalid') }
  const thrown = await get(app, lot)
  expect(thrown.status).toBe(502)
  expect(await thrown.text()).not.toContain('UPSTREAM')
  answer = async () => { const result = synthetic(); return { ...result, items: [{ ...result.items[1], ASSIGNED_TO: 'PRIVATE-FIXTURE inspector' } as never] } }
  const extra = await get(app, lot)
  expect(extra.status).toBe(502)
  expect(await extra.text()).not.toContain('PRIVATE')
  answer = async () => ({ items: [], sources: [] })
  expect((await get(app, lot)).status).toBe(502)
})

it('keeps nearby results out of saved plans, the public plan and the closure feeds', async () => {
  const app = makeApp()
  const request = (path: string, method = 'GET', body?: unknown) => app.request(`http://127.0.0.1:8788/api/v1/${path}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': randomUUID() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const plan: Plan = { ...emptyPlan(), entries: [{ id: 'sample', label: 'Synthetic street', referenceId: '', geometry: { type: 'Point', coordinates: [-78.8815, 35.053] }, impact: 'full', status: 'planned', direction: 'both', startsAt: '2026-12-12T10:00', endsAt: '2026-12-12T15:00', parkingStartsAt: '', sourceUrl: '', detour: '', accessNotes: '' }] }
  const created = await (await request('organizations/sandbox/events', 'POST', { title: 'Synthetic downtown event', date: '2026-12-12', regionId: 'fayetteville' })).json()
  const path = `organizations/sandbox/events/${created.id}`
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 0, plan })).status).toBe(200)
  expect((await get(app, lot)).status).toBe(200)
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 1, includeVendorLocations: false })).status).toBe(200)
  const outputs = await Promise.all([`public/sandbox/plans/${created.id}`, 'public/sandbox/closures?date=2026-12-12', 'public/sandbox/closures?format=geojson',
    'public/sandbox/closures?contract=dta&date=2026-12-12', 'openapi.json', path].map(async target => {
    const response = await request(target)
    expect(response.status, target).toBe(200)
    return response.text()
  }))
  for (const text of outputs) expect(text).not.toMatch(/nearby|Synthetic Hay|TRC-SYN|FIRE-SYN|cumberland-permits|fayetteville-trc/i)
  expect(JSON.stringify(store.get('sandbox', created.id))).not.toMatch(/TRC-SYN|FIRE-SYN/)
})

it('keeps a bounded number of cached results, dropping the oldest first', async () => {
  // Lumo review of PR #64: distinct coordinates could grow the cache without limit (default 200 entries).
  const app = createApp(store, { sandbox: true, nearbyCacheLimit: 3, nearbyLookup: lookup => { lookups.push(lookup); return answer(lookup) } })
  const query = (i: number) => `lon=${(-78.8815 + i * 0.0001).toFixed(4)}&lat=35.053&radius=300&date=2026-12-12`
  for (let i = 0; i < 4; i++) expect((await get(app, query(i))).status).toBe(200)
  expect(lookups).toHaveLength(4)
  for (const i of [1, 2, 3]) expect((await get(app, query(i))).status).toBe(200)   // the newest three are cached
  expect(lookups).toHaveLength(4)
  expect((await get(app, query(0))).status).toBe(200)                              // the oldest was evicted
  expect(lookups).toHaveLength(5)
})
