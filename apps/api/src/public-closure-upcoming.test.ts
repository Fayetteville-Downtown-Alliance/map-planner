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
const oneDay = (id: string, date: string) => entry(id, { startsAt: `${date}T10:00`, endsAt: `${date}T15:00` })

async function publish(title: string, entries: Restriction[], date = '2026-11-20') {
  const created = await (await request('organizations/sandbox/events', 'POST', { title, date, regionId: 'demo-east' })).json()
  const path = `organizations/sandbox/events/${created.id}`
  const plan: Plan = { ...emptyPlan(), notes: 'PRIVATE PLAN NOTES', entries }
  expect((await request(`${path}/plan`, 'PATCH', { expectedRevision: 0, plan })).status).toBe(200)
  expect((await request(`${path}/publish`, 'POST', { expectedRevision: 1 })).status).toBe(200)
  return { id: created.id as string, path }
}

type Day = { date: string; events: { id: string; entries: { id: string }[] }[] }
const shape = (days: Day[]) => days.map(d => [d.date, d.events.map(e => [e.id, e.entries.map(x => x.id)])])

describe('include=upcoming', () => {
  async function seed() {
    const selected = await publish('Synthetic selected-day event', [entry('selected'), entry('earlier', { startsAt: '2026-11-19T08:00', endsAt: '2026-11-20T09:00' })])
    // Parking lead begins on the 22nd, traffic restrictions on the 23rd.
    const parking = await publish('Synthetic parking event', [entry('parking-lead', { parkingStartsAt: '2026-11-22T20:00', startsAt: '2026-11-23T10:00', endsAt: '2026-11-23T15:00' })])
    // Midnight end is exclusive, so the 25th is empty; the cancelled entry never matches.
    const midnight = await publish('Synthetic midnight event', [
      entry('midnight', { startsAt: '2026-11-24T22:00', endsAt: '2026-11-25T00:00' }),
      entry('cancelled', { status: 'cancelled', startsAt: '2026-11-25T08:00', endsAt: '2026-11-25T18:00' }),
    ])
    const later = await publish('Synthetic later event', [oneDay('day-27', '2026-11-27'), oneDay('day-29', '2026-11-29'), oneDay('day-dec-05', '2026-12-05'), oneDay('day-dec-06', '2026-12-06')])
    const far = await publish('Synthetic far-future notice', [oneDay('far', '2027-03-01')])
    const withdrawn = await publish('Synthetic withdrawn event', [oneDay('withdrawn-entry', '2026-11-26')])
    expect((await request(`${withdrawn.path}/withdraw`, 'POST', { expectedRevision: 2 })).status).toBe(200)
    const draft = await (await request('organizations/sandbox/events', 'POST', { title: 'Synthetic draft only', date: '2026-11-20', regionId: 'demo-east' })).json()
    expect((await request(`organizations/sandbox/events/${draft.id}/plan`, 'PATCH', { expectedRevision: 0, plan: { ...emptyPlan(), entries: [oneDay('draft-entry', '2026-11-28')] } })).status).toBe(200)
    return { selected, parking, midnight, later, far }
  }
  const query = '?date=2026-11-20&include=upcoming'

  it('returns up to six distinct later dates in order, skipping gaps and honoring existing range semantics', async () => {
    const { parking, midnight, later } = await seed()
    const response = await closures(query)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-type')).toContain('application/json')
    const text = await response.text()
    expect(text).not.toMatch(/PRIVATE|accessNotes|withdrawn-entry|draft-entry|cancelled/)
    const body = JSON.parse(text)
    expect(Object.keys(body).sort()).toEqual(['date', 'events', 'mode', 'upcoming'])
    expect(body).toMatchObject({ mode: 'synthetic', date: '2026-11-20' })
    expect(shape(body.upcoming)).toEqual([
      ['2026-11-22', [[parking.id, ['parking-lead']]]], // parking lead, inclusive
      ['2026-11-23', [[parking.id, ['parking-lead']]]],
      ['2026-11-24', [[midnight.id, ['midnight']]]], // 25th absent: exclusive midnight end and cancelled entry
      ['2026-11-27', [[later.id, ['day-27']]]],
      ['2026-11-29', [[later.id, ['day-29']]]],
      ['2026-12-05', [[later.id, ['day-dec-05']]]], // sixth; 2026-12-06 and the 2027 notice are beyond the limit
    ])
    // Each upcoming day matches a plain single-day read.
    for (const { date, events } of body.upcoming) {
      expect(events).toEqual((await (await closures(`?date=${date}`)).json()).events)
    }
  })

  it('keeps the selected day payload identical to the legacy read and never repeats it', async () => {
    const { selected } = await seed()
    const legacy = await (await closures('?date=2026-11-20')).json()
    const body = await (await closures(query)).json()
    expect(body.date).toBe(legacy.date)
    expect(body.mode).toBe(legacy.mode)
    expect(body.events).toEqual(legacy.events)
    expect(body.events.map((e: { id: string }) => e.id)).toEqual([selected.id])
    expect(body.upcoming.map((d: Day) => d.date)).not.toContain('2026-11-20')
    expect(body.upcoming.map((d: Day) => d.date)).toEqual([...body.upcoming.map((d: Day) => d.date)].sort())
  })

  it('finds a far-future notice and returns an empty list when nothing follows', async () => {
    expect(await (await closures(query)).json()).toEqual({ mode: 'synthetic', date: '2026-11-20', events: [], upcoming: [] })
    const far = await publish('Synthetic far-future notice', [oneDay('far', '2027-03-01')])
    await publish('Synthetic near notice', [oneDay('near', '2026-11-21')])
    const { upcoming } = await (await closures(query)).json()
    expect(shape(upcoming)).toEqual([['2026-11-21', expect.any(Array)], ['2027-03-01', [[far.id, ['far']]]]])
  })

  it('treats omitted and explicit json format alike and rejects unsupported combinations', async () => {
    await seed()
    expect(await (await closures(`${query}&format=json`)).text()).toBe(await (await closures(query)).text())
    for (const bad of [
      '?include=upcoming', '?include=upcoming&format=json',
      '?date=2026-11-20&include=past', '?date=2026-11-20&include=', '?date=2026-11-20&include=Upcoming', '?date=2026-11-20&include=upcoming,all',
      '?from=2026-11-20&to=2026-11-21&include=upcoming', '?date=2026-11-20&from=2026-11-20&to=2026-11-21&include=upcoming',
      '?date=2026-11-20&include=upcoming&format=geojson', '?date=2026-11-20&include=upcoming&format=xml',
    ]) {
      const response = await closures(bad, 'GET', { 'If-None-Match': '*' })
      expect(response.status, bad).toBe(400)
      expect(response.headers.get('etag'), bad).toBeNull()
      expect((await closures(bad, 'HEAD')).status, `HEAD ${bad}`).toBe(400)
    }
  })

  it('serves a stable ETag with 304 on repeat and for HEAD', async () => {
    await seed()
    const first = await closures(query)
    const etag = first.headers.get('etag')!
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/)
    expect(await first.text()).toBe(await (await closures(query)).text())
    expect((await closures(query)).headers.get('etag')).toBe(etag)
    expect(etag).not.toBe((await closures('?date=2026-11-20')).headers.get('etag'))
    for (const method of ['GET', 'HEAD']) {
      const hit = await closures(query, method, { 'If-None-Match': etag })
      expect(hit.status, method).toBe(304)
      expect(await hit.text()).toBe('')
      expect(hit.headers.get('etag')).toBe(etag)
      expect(hit.headers.get('cache-control')).toBe('no-store')
    }
    const head = await closures(query, 'HEAD')
    expect(head.status).toBe(200)
    expect(head.headers.get('etag')).toBe(etag)
    expect(await head.text()).toBe('')
    // Publishing a new later notice changes the validator.
    await publish('Synthetic extra notice', [oneDay('extra', '2026-11-21')])
    expect((await closures(query)).headers.get('etag')).not.toBe(etag)
  })

  it('leaves legacy reads without an upcoming field', async () => {
    const { selected } = await seed()
    const all = await (await closures()).json()
    expect(all).toMatchObject({ mode: 'synthetic', date: null })
    expect(all).not.toHaveProperty('upcoming')
    const day = await (await closures('?date=2026-11-20')).json()
    expect(Object.keys(day).sort()).toEqual(['date', 'events', 'mode'])
    expect(day.events.map((e: { id: string }) => e.id)).toEqual([selected.id])
    const geo = await (await closures('?date=2026-11-20&format=geojson')).json()
    expect(geo.type).toBe('FeatureCollection')
    expect(geo).not.toHaveProperty('upcoming')
    expect(geo).not.toHaveProperty('metadata')
    const range = await (await closures('?from=2026-11-20&to=2026-11-21')).json()
    expect(range).not.toHaveProperty('upcoming')
  })
})
