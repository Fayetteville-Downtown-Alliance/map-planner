import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { anchorFor, emptyPlan, regions, roadsFor, type Restriction } from '@map-planner/domain'
import { createApp } from './app'
import { PlannerStore } from './store'

let store: PlannerStore
let app: ReturnType<typeof createApp>
beforeEach(() => { store = new PlannerStore(':memory:'); app = createApp(store, { sandbox: true }) })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); store.close() })

function read(query: string, method = 'GET', headers?: HeadersInit) {
  return app.request(`http://127.0.0.1:8788/api/v1/public/sandbox/closures?${query}`, { method, headers })
}

const closure: Restriction = {
  id: 'parking-lead', label: 'Practice street', referenceId: '', geometry: null,
  impact: 'full', status: 'planned', direction: 'both', startsAt: '2026-12-04T09:00', endsAt: '2026-12-05T00:00',
  parkingStartsAt: '2026-12-03T18:00', sourceUrl: '', detour: '', accessNotes: 'PRIVATE access',
}

function publish(regionId = 'demo-east', entry = closure) {
  const event = store.create('sandbox', randomUUID(), { title: 'Practice closure', regionId, date: '2026-12-04' })
  store.update('sandbox', event.id, randomUUID(), 0, 'save', { ...emptyPlan(), notes: 'PRIVATE plan', entries: [entry] })
  return store.update('sandbox', event.id, randomUUID(), 1, 'publish')
}

it('uses Eastern clocks and includes upcoming published dates in the day envelope', async () => {
  const event = publish()
  publish('demo-west')
  const response = await read('contract=dta&date=2026-12-03')
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  const content = await response.text()
  expect(content).not.toContain('PRIVATE')
  const body = JSON.parse(content)
  expect(body).toMatchObject({ success: true, api_version: 'dta-preview-1', mode: 'synthetic', timezone: 'America/New_York' })
  expect(body.data.items).toHaveLength(1)
  expect(body.data.items[0]).toMatchObject({ id: event.id, parking_impacts: [], entries: [{
    id: closure.id, street: closure.label, access_notes: '', starts_at: closure.startsAt, ends_at: closure.endsAt,
    parking_starts_at: closure.parkingStartsAt,
  }] })
  expect(body.data.upcoming.map((day: { date: string }) => day.date)).toEqual(['2026-12-04'])
  expect((await (await read('date=2026-12-03')).json()).events).toHaveLength(2)
})

it('uses one feature per restriction across the range and identifies the actual City reference', async () => {
  const region = regions.find(value => value.id === 'fayetteville')!
  const street = roadsFor(region).find(value => value.id === 'city-2772')!
  const mapped = publish(region.id, { ...closure, id: 'hay', label: street.label, referenceId: street.id, reference: anchorFor(region, street), geometry: street.geometry })
  const written = publish()
  const query = 'contract=dta&from=2026-12-03&to=2026-12-05'
  const { data } = await (await read(query)).json()
  expect(data.days.map((day: { items: unknown[] }) => day.items.length)).toEqual([2, 2, 0])
  const response = await read(`${query}&format=geojson`)
  expect(response.headers.get('content-type')).toContain('application/geo+json')
  expect(await response.json()).toMatchObject({
    type: 'FeatureCollection', metadata: { api_version: 'dta-preview-1', from: '2026-12-03', to: '2026-12-05' },
    features: expect.arrayContaining([
      { type: 'Feature', id: `${mapped.id}:hay`, geometry: street.geometry, properties: expect.objectContaining({
        event_id: mapped.id, closure_id: 'hay', geometry_status: 'city_reference', starts_at: '2026-12-04T14:00:00Z',
        local_starts_at: closure.startsAt, parking_starts_at: '2026-12-03T23:00:00Z',
      }) },
      { type: 'Feature', id: `${written.id}:${closure.id}`, geometry: null, properties: expect.objectContaining({ geometry_status: 'unmapped' }) },
    ]),
  })
  expect((await (await read(`${query}&format=geojson`)).json()).features).toHaveLength(2)
})

it('uses the published snapshot through edits and returns an empty range after withdrawal', async () => {
  const event = publish()
  const query = 'contract=dta&from=2026-12-04&to=2026-12-04'
  const original = await read(query)
  const etag = original.headers.get('etag')!
  store.update('sandbox', event.id, randomUUID(), event.revision, 'save', emptyPlan())
  const revalidated = await read(query, 'HEAD', { 'If-None-Match': `W/${etag}` })
  expect(revalidated.status).toBe(304)
  expect(await revalidated.text()).toBe('')
  store.update('sandbox', event.id, randomUUID(), event.revision + 1, 'withdraw')
  const withdrawn = await read(query, 'GET', { 'If-None-Match': etag })
  expect(withdrawn.status).toBe(200)
  expect((await withdrawn.json()).data.days).toEqual([{ date: '2026-12-04', items: [] }])
})

it('defaults to the current New York date even after UTC midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T02:00:00Z'))
  expect((await (await read('contract=dta')).json()).data.date).toBe('2026-12-04')
})

it.each(['from=2026-12-04', 'from=2026-12-01&to=2027-01-01', 'date=2026-12-04&include=upcoming', 'date=2026-02-30'])('rejects invalid DTA query %s', async query => {
  const response = await read(`contract=dta&${query}`, 'GET', { 'If-None-Match': '*' })
  expect(response.status).toBe(400)
  expect(response.headers.get('etag')).toBeNull()
  expect(await response.json()).toMatchObject({ success: false, error: expect.any(String) })
})

it('returns an unavailable response when the snapshot read fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(store, 'list').mockImplementationOnce(() => { throw new Error('PRIVATE store error') })
  const response = await read('contract=dta', 'GET', { 'If-None-Match': '*' })
  expect(response.status).toBe(503)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('etag')).toBeNull()
  expect(await response.json()).toEqual({ success: false, error: 'Road closure details are unavailable right now.' })
})
