import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createApp } from './app'
import { PlannerStore } from './store'
import { emptyPlan, type Plan, type Restriction } from '@map-planner/domain'

let store: PlannerStore
let app: ReturnType<typeof createApp>
beforeEach(() => { store = new PlannerStore(':memory:'); app = createApp(store, { sandbox: true }) })
afterEach(() => store.close())

const base = 'http://127.0.0.1:8788/api/v1/'
function request(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
  return app.request(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': randomUUID(), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}
const closures = (query = '', method = 'GET', headers: Record<string, string> = {}) => request(`public/sandbox/closures${query}`, method, undefined, headers)

function entry(id: string, overrides: Partial<Restriction> = {}): Restriction {
  return {
    id, label: `Synthetic ${id} segment`, referenceId: '', geometry: { type: 'LineString', coordinates: [[-78.884, 35.052], [-78.88, 35.052]] },
    impact: 'full', status: 'planned', direction: 'both', startsAt: '2026-11-20T10:00', endsAt: '2026-11-20T15:00', parkingStartsAt: '',
    sourceUrl: '', detour: 'Synthetic detour text', accessNotes: 'PRIVATE ACCESS NOTE', ...overrides,
  }
}
async function publish(title: string, entries: Restriction[], date = '2026-11-20', regionId = 'demo-east') {
  const created = await (await request('organizations/sandbox/events', 'POST', { title, date, regionId })).json()
  const path = `organizations/sandbox/events/${created.id}`
  const plan: Plan = { ...emptyPlan(), notes: 'PRIVATE PLAN NOTES', entries }
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 0, plan })).status).toBe(200)
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 1 })).status).toBe(200)
  return { id: created.id as string, path }
}

// Traffic entries on 2026-11-20 (America/New_York) with a parking lead from the 19th,
// plus an overnight entry that ends exactly at midnight starting 2026-11-22.
const parking = () => entry('parking-lead', { parkingStartsAt: '2026-11-19T20:00', startsAt: '2026-11-20T10:00', endsAt: '2026-11-20T15:00' })
const overnight = () => entry('overnight', { startsAt: '2026-11-20T22:00', endsAt: '2026-11-22T00:00' })
const cancelled = () => entry('cancelled', { status: 'cancelled', startsAt: '2026-11-20T08:00', endsAt: '2026-11-21T08:00' })

describe('range validation', () => {
  it.each([
    ['from only', '?from=2026-11-20'],
    ['to only', '?to=2026-11-20'],
    ['reversed', '?from=2026-11-21&to=2026-11-20'],
    ['32 days inclusive', '?from=2026-11-01&to=2026-12-02'],
    ['date mixed with range', '?date=2026-11-20&from=2026-11-20&to=2026-11-21'],
    ['date mixed with from', '?date=2026-11-20&from=2026-11-20'],
    ['invalid calendar from', '?from=2026-02-30&to=2026-03-02'],
    ['invalid calendar to', '?from=2026-02-27&to=2026-02-30'],
    ['malformed', '?from=11-20-2026&to=2026-11-21'],
    ['unknown parameter', '?from=2026-11-20&to=2026-11-21&token=secret'],
  ])('rejects %s with 400 and no ETag', async (_name, query) => {
    for (const format of ['', '&format=geojson']) {
      const response = await closures(`${query}${format}`)
      expect(response.status).toBe(400)
      expect(response.headers.get('etag')).toBeNull()
    }
  })

  it('accepts 31 inclusive days and one-day ranges, returning empty days', async () => {
    const full = await closures('?from=2026-11-01&to=2026-12-01')
    expect(full.status).toBe(200)
    const body = await full.json()
    expect(body).toEqual({
      mode: 'synthetic', from: '2026-11-01', to: '2026-12-01',
      days: expect.any(Array),
    })
    expect(body.days).toHaveLength(31)
    expect(body.days[0]).toEqual({ date: '2026-11-01', events: [] })
    expect(body.days[30]).toEqual({ date: '2026-12-01', events: [] })
    expect(body.days.map((d: { date: string }) => d.date)).toEqual([...body.days.map((d: { date: string }) => d.date)].sort())

    const single = await (await closures('?from=2026-11-20&to=2026-11-20')).json()
    expect(single.days).toEqual([{ date: '2026-11-20', events: [] }])

    const geo = await (await closures('?from=2026-11-01&to=2026-12-01&format=geojson')).json()
    expect(geo).toMatchObject({ type: 'FeatureCollection', features: [], metadata: { from: '2026-11-01', to: '2026-12-01' } })
  })
})

describe('legacy shapes', () => {
  it('keeps unfiltered and single-day JSON and GeoJSON shapes', async () => {
    const { id } = await publish('Synthetic legacy event', [parking()])
    const all = await (await closures()).json()
    expect(all).toMatchObject({ mode: 'synthetic', date: null })
    expect(all.events).toHaveLength(1)
    expect(all).not.toHaveProperty('days')
    expect(all).not.toHaveProperty('from')

    const dayJson = await (await closures('?date=2026-11-19')).json()
    expect(dayJson).toMatchObject({ mode: 'synthetic', date: '2026-11-19' })
    expect(dayJson.events[0].id).toBe(id)
    expect(dayJson.events[0].entries.map((e: { id: string }) => e.id)).toEqual(['parking-lead'])

    const geo = await (await closures('?date=2026-11-19&format=geojson')).json()
    expect(geo.type).toBe('FeatureCollection')
    expect(geo).not.toHaveProperty('metadata')
    expect(geo.features[0].id).toBe(`${id}:parking-lead`)
  })
})

describe('range content', () => {
  it('matches single-day reads in both regions across a daylight-saving change', async () => {
    const crossMidnight = entry('fall-back', { startsAt: '2026-10-31T23:30', endsAt: '2026-11-01T03:30' })
    await publish('Eastern synthetic fixture', [crossMidnight], '2026-10-31')
    await publish('Pacific synthetic fixture', [crossMidnight], '2026-10-31', 'demo-west')

    const { days } = await (await closures('?from=2026-10-31&to=2026-11-02')).json()
    expect(days.map(({ events }: { events: unknown[] }) => events.length)).toEqual([2, 2, 0])
    for (const { date, events } of days) {
      expect(events).toEqual((await (await closures(`?date=${date}`)).json()).events)
    }
  })

  it('filters entries per local day, repeats events, honors parking lead and exclusive midnight end', async () => {
    const a = await publish('Synthetic overnight event', [parking(), overnight(), cancelled()])
    const response = await closures('?from=2026-11-19&to=2026-11-22')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-type')).toContain('application/json')
    const text = await response.text()
    expect(text).not.toMatch(/PRIVATE|accessNotes/)
    const body = JSON.parse(text)
    expect(body).toMatchObject({ mode: 'synthetic', from: '2026-11-19', to: '2026-11-22' })
    expect(body.days.map((d: { date: string }) => d.date)).toEqual(['2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'])
    const ids = (index: number) => body.days[index].events.map((e: { id: string; entries: { id: string }[] }) => [e.id, e.entries.map(x => x.id)])
    // Parking begins the evening before traffic restrictions.
    expect(ids(0)).toEqual([[a.id, ['parking-lead']]])
    expect(ids(1)).toEqual([[a.id, ['parking-lead', 'overnight']]])
    expect(ids(2)).toEqual([[a.id, ['overnight']]])
    // The overnight entry ends exactly at 2026-11-22T00:00 local, so that day is empty.
    expect(body.days[3]).toEqual({ date: '2026-11-22', events: [] })
    // Each repeated event keeps the existing PublicEvent fields and the cancelled entry never appears.
    expect(body.days[1].events[0]).toMatchObject({ id: a.id, title: 'Synthetic overnight event', regionId: 'demo-east', timeZone: 'America/New_York', publicationVersion: 2 })
    expect(text).not.toContain('"cancelled"')
  })

  it('excludes unpublished and withdrawn events and ignores later draft edits', async () => {
    const live = await publish('Synthetic live event', [parking()])
    const withdrawn = await publish('Synthetic withdrawn event', [entry('withdrawn-entry')])
    expect((await request(`${withdrawn.path}/withdraw`, 'POST', { expectedRevision: 2 })).status).toBe(200)
    const draft = await (await request('organizations/sandbox/events', 'POST', { title: 'Synthetic draft only', date: '2026-11-20', regionId: 'demo-east' })).json()
    expect((await request(`organizations/sandbox/events/${draft.id}/plan`, 'PATCH', { expectedRevision: 0, plan: { ...emptyPlan(), entries: [entry('draft-entry')] } })).status).toBe(200)
    // A draft edit after publication must not change the public snapshot.
    expect((await request(`${live.path}/plan`, 'PATCH', { expectedRevision: 2, plan: { ...emptyPlan(), entries: [entry('post-publish-edit')] } })).status).toBe(200)

    const body = await (await closures('?from=2026-11-19&to=2026-11-20')).json()
    const seen = body.days.flatMap((d: { events: { id: string; entries: { id: string }[] }[] }) => d.events.flatMap(e => e.entries.map(x => `${e.id}:${x.id}`)))
    expect(seen).toEqual([`${live.id}:parking-lead`, `${live.id}:parking-lead`])
    expect(JSON.stringify(body)).not.toMatch(/withdrawn-entry|draft-entry|post-publish-edit/)
  })

  it('returns one stable GeoJSON feature per restriction with range metadata and no private fields', async () => {
    const a = await publish('Synthetic overnight event', [parking(), overnight(), cancelled()])
    const b = await publish('Synthetic second event', [
      entry('point', { geometry: { type: 'Point', coordinates: [-78.88, 35.052] } }),
      entry('unmapped', { geometry: null }),
      entry('outside-range', { startsAt: '2026-11-23T08:00', endsAt: '2026-11-23T10:00' }),
    ])
    const response = await closures('?from=2026-11-19&to=2026-11-22&format=geojson')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/geo+json')
    const text = await response.text()
    expect(text).not.toMatch(/PRIVATE|accessNotes/)
    const geo = JSON.parse(text)
    expect(geo.type).toBe('FeatureCollection')
    expect(geo.metadata).toEqual({ from: '2026-11-19', to: '2026-11-22' })
    const ids = geo.features.map((f: { id: string }) => f.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect([...ids].sort()).toEqual([`${a.id}:overnight`, `${a.id}:parking-lead`, `${b.id}:point`, `${b.id}:unmapped`].sort())
    expect(geo.features).toContainEqual(expect.objectContaining({ id: `${b.id}:point`, geometry: { type: 'Point', coordinates: [-78.88, 35.052] } }))
    expect(geo.features).toContainEqual(expect.objectContaining({ id: `${b.id}:unmapped`, geometry: null }))
    const overnightFeature = geo.features.find((f: { id: string }) => f.id === `${a.id}:overnight`)
    expect(overnightFeature.type).toBe('Feature')
    expect(overnightFeature.geometry.type).toBe('LineString')
    expect(overnightFeature.properties).toMatchObject({ restrictionId: 'overnight', eventId: a.id, eventTitle: 'Synthetic overnight event', timeZone: 'America/New_York', geometryStatus: 'unverified' })

    // Same input gives the same stable representation.
    expect(await (await closures('?from=2026-11-19&to=2026-11-22&format=geojson')).text()).toBe(text)
  })
})

describe('conditional requests', () => {
  const query = '?from=2026-11-19&to=2026-11-22'
  for (const format of ['', '&format=geojson']) {
    it(`handles If-None-Match and HEAD for ${format || 'json'}`, async () => {
      await publish('Synthetic overnight event', [parking(), overnight()])
      const path = `${query}${format}`
      const first = await closures(path)
      expect(first.status).toBe(200)
      const etag = first.headers.get('etag')!
      expect(etag).toMatch(/^"[0-9a-f]{64}"$/)
      const other = '"0000"'

      for (const header of [etag, `W/${etag}`, `${other}, ${etag}`, `${other}, W/${etag}`, '*']) {
        const hit = await closures(path, 'GET', { 'If-None-Match': header })
        expect(hit.status, header).toBe(304)
        expect(await hit.text()).toBe('')
        expect(hit.headers.get('etag')).toBe(etag)
        expect(hit.headers.get('cache-control')).toBe('no-store')
        const head = await closures(path, 'HEAD', { 'If-None-Match': header })
        expect(head.status, `HEAD ${header}`).toBe(304)
        expect(await head.text()).toBe('')
      }
      for (const header of [other, `${other}, "1111"`, '']) {
        expect((await closures(path, 'GET', { 'If-None-Match': header })).status, header).toBe(200)
      }
      const head = await closures(path, 'HEAD')
      expect(head.status).toBe(200)
      expect(head.headers.get('etag')).toBe(etag)
      expect(await head.text()).toBe('')
    })
  }

  it('changes the ETag when the published snapshot changes and never 304s a bad range', async () => {
    const before = (await closures(query)).headers.get('etag')
    await publish('Synthetic overnight event', [parking()])
    const after = (await closures(query)).headers.get('etag')
    expect(after).not.toBe(before)
    const bad = await closures('?from=2026-11-22&to=2026-11-19', 'GET', { 'If-None-Match': '*' })
    expect(bad.status).toBe(400)
  })
})
