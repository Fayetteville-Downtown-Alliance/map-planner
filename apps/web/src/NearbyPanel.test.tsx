// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { siteLayoutPresets, type NearbyResult, type Plan, type Restriction, type VendorPlacement } from '@map-planner/domain'
import { NearbyPanel, nearbyCenter } from './NearbyPanel'

afterEach(cleanup)
const layout = () => structuredClone(siteLayoutPresets.find(p => p.id === 'arts-council-lot')!.layout)
const restriction = (geometry: Restriction['geometry'], label = 'Hay St closure'): Restriction => ({
  id: label.replace(/\W/g, '-'), label, referenceId: '', geometry, impact: 'full', status: 'planned', direction: 'both',
  startsAt: '2026-12-12T09:00', endsAt: '2026-12-12T17:00', parkingStartsAt: '', accessNotes: '', sourceUrl: '', detour: '' })
const vendor = (geometry: VendorPlacement['geometry'], label = 'Synthetic kettle corn'): VendorPlacement => ({
  kind: 'vendor', id: 'v1', label, location: '', side: '', geometry, pinSource: geometry ? 'operator' : null, startsAt: '', endsAt: '' })
const plan = (parts: Partial<Extract<Plan, { version: 3 }>> = {}): Plan => ({ version: 3, entries: [], placements: [], notes: '', noRoadClosuresConfirmed: false, ...parts })
const line: Restriction['geometry'] = { type: 'LineString', coordinates: [[-78.88, 35.05], [-78.882, 35.052], [-78.884, 35.054]] }

describe('nearbyCenter', () => {
  it('uses the placed site layout outline centroid first', () => {
    const center = nearbyCenter(plan({ siteLayout: layout(), entries: [restriction(line)] }))!
    expect(center.label).toBe('the site layout')
    expect(Math.abs(center.lon - -78.8815)).toBeLessThan(0.001)
    expect(Math.abs(center.lat - 35.053)).toBeLessThan(0.001)
  })

  it('falls back to the middle of the first mapped restriction, then the first vendor pin, then nothing', () => {
    const unplaced = { ...layout(), anchor: undefined }
    expect(nearbyCenter(plan({ siteLayout: unplaced, entries: [restriction(null, 'Unmapped'), restriction(line)] }))).toEqual({ lon: -78.882, lat: 35.052, label: 'Hay St closure' })
    const twoPoints = restriction({ type: 'LineString', coordinates: [[-78.88, 35.05], [-78.882, 35.052]] })
    const middle = nearbyCenter(plan({ entries: [twoPoints] }))!
    expect(middle.lon).toBeCloseTo(-78.881, 9); expect(middle.lat).toBeCloseTo(35.051, 9)
    expect(nearbyCenter(plan({ placements: [vendor(null, 'No pin'), { ...vendor({ type: 'Point', coordinates: [-78.879, 35.051] }), id: 'v2' }] })))
      .toEqual({ lon: -78.879, lat: 35.051, label: 'Synthetic kettle corn' })
    expect(nearbyCenter(plan({ siteLayout: unplaced, entries: [restriction(null)], placements: [vendor(null)] }))).toBeNull()
    expect(nearbyCenter({ version: 1, entries: [], notes: '', noRoadClosuresConfirmed: false })).toBeNull()
  })
})

const result: NearbyResult = {
  center: { lon: -78.8815, lat: 35.053 }, radiusM: 300,
  windows: { reviewsFrom: '2025-06-12', reviewsTo: '2027-06-13', permitsFrom: '2025-12-12', permitsTo: '2027-01-11' },
  items: [
    { id: 'cumberland-permits:1', kind: 'event-permit', sourceId: 'cumberland-permits', reference: 'FIRE-SYN-0001', title: 'Fire permit', address: '301 Synthetic Hay St',
      detail: 'Fire · Special Event/Exhibit/Trade Show', date: '2026-08-20', dateLabel: 'Applied', status: 'Scheduled', lon: -78.8813, lat: 35.0531, distanceM: 30 },
    { id: 'fayetteville-trc:1', kind: 'development-review', sourceId: 'fayetteville-trc', reference: 'TRC-SYN-01', title: 'Synthetic Hay Street Lofts', address: '210 Synthetic Hay St',
      detail: 'Residential · Preliminary · 12 units', date: '2026-12-02', dateLabel: 'Review meeting', status: null, lon: -78.882, lat: 35.0535, distanceM: 80 },
    { id: 'cumberland-permits:5', kind: 'building-permit', sourceId: 'cumberland-permits', reference: 'BDCOM-SYN-0005', title: 'Building permit', address: '<img src=x onerror=alert(1)>',
      detail: 'Building (Commercial)', date: null, dateLabel: 'Applied', status: null, lon: -78.88, lat: 35.054, distanceM: 200 },
  ],
  sources: [
    { sourceId: 'fayetteville-trc', name: 'City of Fayetteville Technical Review Committee cases', url: 'https://example.org/trc', retrievedAt: '2026-12-08T15:00:00Z', newestRecord: '2026-12-05', stale: false, rights: 'public-record' },
    { sourceId: 'cumberland-permits', name: 'Cumberland County EnerGov permits', url: 'https://example.org/permits', retrievedAt: '2026-12-08T15:00:00Z', newestRecord: '2026-09-07', stale: true, rights: 'public-record' },
  ],
}
const placed = () => plan({ siteLayout: layout() })
const respond = (status: number, body: unknown) => vi.fn(async (_path: string, _init?: RequestInit) => ({ ok: status < 400, status, json: async () => body }))

describe('nearby panel', () => {
  it('renders nothing outside the Fayetteville and Cumberland regions', () => {
    const { container } = render(<NearbyPanel plan={placed()} regionId="demo-east" date="2026-12-12" />)
    expect(container.innerHTML).toBe('')
  })

  it('disables the check until there is somewhere to look', () => {
    const fetch = respond(200, result); vi.stubGlobal('fetch', fetch)
    render(<NearbyPanel plan={plan()} regionId="fayetteville" date="2026-12-12" />)
    expect((screen.getByRole('button', { name: 'Check nearby' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Place the site or map a restriction first.')).toBeTruthy()
    expect(screen.getByText('Public City and County records. Private to planners; never published.')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reads only on request and shows grouped results, the stale warning and the rights line', async () => {
    const fetch = respond(200, result); vi.stubGlobal('fetch', fetch)
    render(<NearbyPanel plan={placed()} regionId="fayetteville-city" date="2026-12-12" />)
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('combobox', { name: 'Search radius' }), { target: { value: '600' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check nearby' }))
    expect(screen.getByRole('status').textContent).toBe('Checking nearby records…')
    const reviews = await screen.findByRole('heading', { name: 'Development reviews' })
    const url = new URL(fetch.mock.calls[0][0], 'http://local')
    expect(url.pathname).toBe('/api/v1/organizations/sandbox/nearby')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ radius: '600', date: '2026-12-12' })
    expect(fetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
    const headings = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)
    expect(headings).toEqual(['Development reviews', 'Event permits', 'Building permits'])
    expect(within(reviews.parentElement!).getByText('Synthetic Hay Street Lofts')).toBeTruthy()
    expect(within(reviews.parentElement!).getByText('210 Synthetic Hay St, 80 m, Review meeting Dec 2, 2026, TRC-SYN-01')).toBeTruthy()
    expect(within(screen.getByRole('heading', { name: 'Event permits' }).parentElement!).getByText(/FIRE-SYN-0001, Scheduled/)).toBeTruthy()
    expect(screen.getByText('<img src=x onerror=alert(1)>, 200 m, BDCOM-SYN-0005')).toBeTruthy()
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('County permits: newest record Sep 7, 2026. Newer permits are missing, so an empty list does not mean nothing is nearby.')).toBeTruthy()
    expect(screen.queryByText(/City development reviews: newest record/)).toBeNull()
    expect(screen.getByText(/Cumberland County EnerGov permits, read/)).toBeTruthy()
    expect(screen.getByText('Public City and County records. Private to planners; never published.')).toBeTruthy()
  })

  it('shows an empty run and a failed source without hiding the other', async () => {
    const failed = { ...result, items: [], sources: [result.sources[0], { ...result.sources[1], error: 'The County permits layer could not be read.' }] }
    vi.stubGlobal('fetch', respond(200, failed))
    render(<NearbyPanel plan={placed()} regionId="fayetteville" date="2026-12-12" />)
    fireEvent.click(screen.getByRole('button', { name: 'Check nearby' }))
    expect(await screen.findByText('No development reviews or permits were found within 300 m.')).toBeTruthy()
    expect(screen.getByText('County permits: The County permits layer could not be read.')).toBeTruthy()
  })

  it('explains a rate limit and other failures without touching the plan', async () => {
    vi.stubGlobal('fetch', respond(429, { error: { code: 'rate_limited', message: 'Slow down.' } }))
    render(<NearbyPanel plan={placed()} regionId="fayetteville" date="2026-12-12" />)
    fireEvent.click(screen.getByRole('button', { name: 'Check nearby' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Too many lookups. Try again in a minute.')
    vi.stubGlobal('fetch', respond(200, { ...result, items: [{ bogus: true }] }))
    fireEvent.click(screen.getByRole('button', { name: 'Check nearby' }))
    expect((await screen.findByText('Nearby records could not be read. Your plan is unchanged.')).getAttribute('role')).toBe('alert')
  })

  it('drops earlier results when a later check fails', async () => {
    // Same flaw the PR #68 reviews found in the permit checklist: a failed retry kept the earlier results on screen.
    vi.stubGlobal('fetch', respond(200, result))
    render(<NearbyPanel plan={placed()} regionId="fayetteville" date="2026-12-12" />)
    fireEvent.click(screen.getByRole('button', { name: 'Check nearby' }))
    expect(await screen.findByRole('heading', { name: 'Development reviews' })).toBeTruthy()
    vi.stubGlobal('fetch', respond(429, { error: { code: 'rate_limited', message: 'Slow down.' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Check nearby' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Too many lookups. Try again in a minute.')
    expect(screen.queryByRole('heading', { name: 'Development reviews' })).toBeNull()
    expect(screen.queryByText('Synthetic Hay Street Lofts')).toBeNull()
  })

  it('drops results and any check in flight when the place, radius or date changes', async () => {
    // Quality review of PR #64: results for one place stayed on screen under the new "Centered on" line.
    const fetch = respond(200, result); vi.stubGlobal('fetch', fetch)
    const { rerender } = render(<NearbyPanel plan={placed()} regionId="fayetteville" date="2026-12-12" />)
    const check = () => fireEvent.click(screen.getByRole('button', { name: 'Check nearby' }))
    check(); await screen.findByRole('heading', { name: 'Development reviews' })
    const moved = placed(); if (moved.version === 3 && moved.siteLayout?.anchor) moved.siteLayout.anchor = { ...moved.siteLayout.anchor, lon: moved.siteLayout.anchor.lon + 0.002 }
    rerender(<NearbyPanel plan={moved} regionId="fayetteville" date="2026-12-12" />)
    expect(screen.queryByRole('heading', { name: 'Development reviews' })).toBeNull()
    check(); await screen.findByRole('heading', { name: 'Development reviews' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Search radius' }), { target: { value: '600' } })
    expect(screen.queryByRole('heading', { name: 'Development reviews' })).toBeNull()
    check(); await screen.findByRole('heading', { name: 'Development reviews' })
    rerender(<NearbyPanel plan={moved} regionId="fayetteville" date="2026-12-13" />)
    expect(screen.queryByRole('heading', { name: 'Development reviews' })).toBeNull()
    // A check still in flight when the date changes is aborted and never shown.
    let resolve!: (r: Response) => void
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(() => new Promise<Response>(r => { resolve = r })))
    check(); const signal = (vi.mocked(globalThis.fetch).mock.calls[0][1] as RequestInit).signal!
    rerender(<NearbyPanel plan={moved} regionId="fayetteville" date="2026-12-14" />)
    expect(signal.aborted).toBe(true)
    expect(screen.queryByRole('status')).toBeNull()
    resolve(Response.json(result))
    await new Promise(r => setTimeout(r, 0))
    expect(screen.queryByRole('heading', { name: 'Development reviews' })).toBeNull()
  })

  it('says a failed source could not be read instead of calling it read', async () => {
    const failed = { ...result, sources: result.sources.map((s, i) => i === 0 ? { ...s, error: 'The source could not be read.' } : s) }
    vi.stubGlobal('fetch', respond(200, failed))
    render(<NearbyPanel plan={placed()} regionId="fayetteville" date="2026-12-12" />)
    fireEvent.click(screen.getByRole('button', { name: 'Check nearby' }))
    expect(await screen.findByText(/^City of Fayetteville Technical Review Committee cases, could not be read at/)).toBeTruthy()
    expect(screen.getByText(/^Cumberland County EnerGov permits, read$/)).toBeTruthy()
  })
})
