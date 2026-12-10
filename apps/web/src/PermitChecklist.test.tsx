// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { siteLayoutPresets, type NearbyResult, type Plan, type SiteItem } from '@map-planner/domain'
import { PermitChecklist } from './PermitChecklist'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const layout = () => structuredClone(siteLayoutPresets.find(p => p.id === 'arts-council-lot')!.layout)
const plan = (parts: Partial<Extract<Plan, { version: 3 }>> = {}): Plan => ({ version: 3, entries: [], placements: [], notes: '', noRoadClosuresConfirmed: false, ...parts })
const truck: SiteItem = { id: 'truck', kind: 'food-truck', label: 'Truck', x: 60, y: 60, width: 24, depth: 8.5, rotation: 0 }
const source = (sourceId: 'fayetteville-trc' | 'cumberland-permits', extra = {}) => ({ sourceId, name: sourceId, url: 'https://example.org/s', retrievedAt: '2026-12-09T15:00:00Z',
  newestRecord: '2026-09-07', stale: sourceId === 'cumberland-permits', rights: 'public-record' as const, ...extra })
const result = (items: NearbyResult['items'], county = {}): NearbyResult => ({ center: { lon: -78.8815, lat: 35.053 }, radiusM: 150,
  windows: { reviewsFrom: '2025-06-12', reviewsTo: '2027-06-13', permitsFrom: '2025-12-12', permitsTo: '2027-01-11' },
  items, sources: [source('fayetteville-trc'), source('cumberland-permits', county)] })
const fire = { id: 'cumberland-permits:1', kind: 'event-permit' as const, sourceId: 'cumberland-permits' as const, reference: 'FIRE-SYN-0001', title: 'Special Event/Exhibit/Trade Show',
  address: '301 Synthetic Hay St', detail: 'Fire · Special Event/Exhibit/Trade Show', date: '2026-08-20', dateLabel: 'Applied' as const, status: 'Scheduled',
  permitClass: 'special-event' as const, lon: -78.8813, lat: 35.0531, distanceM: 30 }
const respond = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
const item = (title: string) => screen.getByRole('heading', { name: title, level: 3 }).closest('li')!

describe('PermitChecklist', () => {
  it('lists the permits the plan calls for with offices, deadlines and sources, without fetching', () => {
    const fetch = respond(200, result([])); vi.stubGlobal('fetch', fetch)
    const site = layout(); site.items.push(truck)
    render(<PermitChecklist plan={plan({ siteLayout: site })} regionId="fayetteville" date="2026-12-12" today="2026-11-02" />)
    expect(screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['City special event permit', 'Fire Marshal special event permit', 'Crowd managers', 'Food vendors'])
    expect(within(item('City special event permit')).getByText(/^Apply by/).textContent).toBe('Apply by Nov 12, 2026')
    expect(within(item('City special event permit')).getByText(/in 10 days/)).toBeTruthy()
    expect(within(item('Food vendors')).getByText(/^The site layout has 1 food truck\./)).toBeTruthy()
    expect(within(item('Crowd managers')).getByRole('link', { name: 'Fayetteville Fire Marshal’s Office' }).getAttribute('href')).toMatch(/^https:\/\/www\.fayettevillenc\.gov\//)
    expect(screen.getByText('Searches County permit records within 150 m of the site layout.')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('says when the stated lead time has passed', () => {
    render(<PermitChecklist plan={plan()} regionId="fayetteville" date="2026-12-12" today="2026-11-20" />)
    expect(within(item('City special event permit')).getByText('The stated lead time passed on Nov 12, 2026. Call the office today.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Look for permits on file' }).hasAttribute('disabled')).toBe(true)
  })

  it('shows a nearby special-event fire permit as possibly on file and warns when County records are stale', async () => {
    const fetch = respond(200, result([fire])); vi.stubGlobal('fetch', fetch)
    render(<PermitChecklist plan={plan({ siteLayout: layout() })} regionId="fayetteville" date="2026-12-12" today="2026-11-02" />)
    fireEvent.click(screen.getByRole('button', { name: 'Look for permits on file' }))
    expect(await within(item('Fire Marshal special event permit')).findByText('Possibly on file. Check that it is for this event:')).toBeTruthy()
    expect(within(item('Fire Marshal special event permit')).getByText('FIRE-SYN-0001, Special Event/Exhibit/Trade Show, Scheduled, applied Aug 20, 2026, 30 m away, 301 Synthetic Hay St')).toBeTruthy()
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toMatch(/\/nearby\?lon=-78\.88\d+&lat=35\.05\d+&radius=150&date=2026-12-12$/)
    // Checks without a County lookup show no match line.
    expect(within(item('City special event permit')).queryByText(/on file|No matching/)).toBeNull()

    fetch.mockImplementation(async () => new Response(JSON.stringify(result([])), { status: 200 }))
    fireEvent.click(screen.getByRole('button', { name: 'Look for permits on file' }))
    expect(await within(item('Fire Marshal special event permit')).findByText('No matching County permit within 150 m applied since Jun 15, 2026. County records end Sep 7, 2026, so a newer application would not show.')).toBeTruthy()
  })

  it('reports a failed County source and errors without showing matches', async () => {
    vi.stubGlobal('fetch', respond(200, result([fire], { error: 'Cumberland County permits could not be read (HTTP 503).' })))
    render(<PermitChecklist plan={plan({ siteLayout: layout() })} regionId="fayetteville" date="2026-12-12" today="2026-11-02" />)
    fireEvent.click(screen.getByRole('button', { name: 'Look for permits on file' }))
    expect(await screen.findByText('County permits: Cumberland County permits could not be read (HTTP 503).')).toBeTruthy()
    expect(screen.queryByText(/Possibly on file|No matching/)).toBeNull()
    cleanup()
    vi.stubGlobal('fetch', respond(429, { error: { code: 'source_rate_limit', message: 'Slow down.' } }))
    render(<PermitChecklist plan={plan({ siteLayout: layout() })} regionId="fayetteville" date="2026-12-12" today="2026-11-02" />)
    fireEvent.click(screen.getByRole('button', { name: 'Look for permits on file' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Too many lookups. Try again in a minute.')
  })

  it.each([
    ['HTTP 400', async () => new Response(JSON.stringify({ error: { code: 'validation', message: 'Outside.' } }), { status: 400 }), 'This location is outside Cumberland County, so County permit records are not available.'],
    ['HTTP 429', async () => new Response(JSON.stringify({ error: { code: 'source_rate_limit', message: 'Slow down.' } }), { status: 429 }), 'Too many lookups. Try again in a minute.'],
    ['a network error', async () => { throw new TypeError('network down') }, 'County permit records could not be read. Your plan is unchanged.'],
  ])('drops an earlier match when a later lookup fails with %s', async (_, failure, message) => {
    // Security and quality reviews of PR #68: a failed retry left the earlier "Possibly on file" match on screen.
    const fetch = respond(200, result([fire])); vi.stubGlobal('fetch', fetch)
    render(<PermitChecklist plan={plan({ siteLayout: layout() })} regionId="fayetteville" date="2026-12-12" today="2026-11-02" />)
    const look = screen.getByRole('button', { name: 'Look for permits on file' })
    fireEvent.click(look)
    expect(await screen.findByText('Possibly on file. Check that it is for this event:')).toBeTruthy()
    fetch.mockImplementation(failure)
    fireEvent.click(look)
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(screen.queryByText(/Possibly on file|FIRE-SYN-0001|No matching/)).toBeNull()
  })

  it('is not shown outside the Fayetteville and Cumberland County regions', () => {
    render(<PermitChecklist plan={plan()} regionId="demo-east" date="2026-12-12" today="2026-11-02" />)
    expect(screen.queryByText('Permit checklist')).toBeNull()
  })
})
