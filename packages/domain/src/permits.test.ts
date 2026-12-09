import { describe, expect, it } from 'vitest'
import { permitChecklist, permitsOnFile, siteLayoutPresets, type NearbyItem, type Plan, type Restriction, type SiteItem, type SiteLayout } from './index'

const arts = () => structuredClone(siteLayoutPresets.find(preset => preset.id === 'arts-council-lot')!.layout)
const plan = (siteLayout?: SiteLayout, entries: Restriction[] = []): Plan => ({ version: 3, entries, notes: '', noRoadClosuresConfirmed: false, placements: [], ...(siteLayout ? { siteLayout } : {}) })
const restriction = (id: string, impact: Restriction['impact'], status: Restriction['status'] = 'planned'): Restriction => ({
  id, label: `Synthetic ${id}`, referenceId: '', geometry: null, impact, status, direction: 'both',
  startsAt: '2026-12-12T08:00', endsAt: '2026-12-12T18:00', parkingStartsAt: '', accessNotes: '', sourceUrl: '', detour: '' })
const item = (id: string, kind: SiteItem['kind'], extra: Partial<SiteItem> = {}): SiteItem =>
  ({ id, kind, label: id, x: 20, y: 20, width: 4, depth: 3, rotation: 0, ...extra })
const ids = (p: Plan, today = '2026-11-01') => permitChecklist(p, { date: '2026-12-12', today }).map(c => c.id)

describe('permit checklist', () => {
  it('always lists the City special event permit, the Fire Marshal permit and crowd managers, with sources', () => {
    const checks = permitChecklist(plan(), { date: '2026-12-12', today: '2026-11-01' })
    expect(checks.map(c => c.id)).toEqual(['city-special-event', 'fire-event', 'crowd-managers'])
    for (const check of checks) {
      expect(check.sources.length).toBeGreaterThan(0)
      for (const source of check.sources) expect(new URL(source.url).protocol).toBe('https:')
    }
    expect(checks[0]).toMatchObject({ applyBy: '2026-11-12' })
    expect(checks[0].late).toBeUndefined()
    expect(checks.find(c => c.id === 'fire-event')!.lookup).toEqual(['special-event'])
  })

  it('marks the 30-day deadline as passed once today is after it', () => {
    const city = permitChecklist(plan(), { date: '2026-12-12', today: '2026-11-13' })[0]
    expect(city).toMatchObject({ applyBy: '2026-11-12', late: true })
    expect(permitChecklist(plan(), { date: '2026-12-12', today: '2026-11-12' })[0].late).toBeUndefined()
  })

  it('adds street restrictions, counting closures and parking but not cancelled entries', () => {
    expect(ids(plan(undefined, [restriction('a', 'full', 'cancelled')]))).not.toContain('street-restrictions')
    const check = permitChecklist(plan(undefined, [restriction('a', 'full'), restriction('b', 'lane'), restriction('c', 'parking')]), { date: '2026-12-12', today: '2026-11-01' })
      .find(c => c.id === 'street-restrictions')!
    expect(check.reason).toBe('The street plan maps 2 closures and 1 parking restriction.')
  })

  it('asks for a tent permit only when the layout’s spacing checks call for one', () => {
    // The Arts Council preset keeps both open-tent groups at or under 1,800 sq ft and every tent at 100 sq ft.
    expect(ids(plan(arts()))).not.toContain('tents')
    const crowded = arts()
    crowded.items = crowded.items.map(i => i.kind === 'tent' ? { ...i, width: 20, depth: 20 } : i)
    const tents = permitChecklist(plan(crowded), { date: '2026-12-12', today: '2026-11-01' }).find(c => c.id === 'tents')!
    expect(tents.reason).toBe('The site layout has 15 tents, and its spacing checks call for a tent permit.')
    expect(tents.lookup).toEqual(['tents'])
  })

  it('adds food vendors for food trucks or cooking tents, and generators when placed', () => {
    const layout = arts()
    expect(ids(plan(layout))).not.toContain('food')
    layout.items.push(item('truck', 'food-truck', { width: 24, depth: 8.5 }), item('gen', 'generator'))
    layout.items = layout.items.map(i => i.id === 'tent-1' ? { ...i, cooking: true } : i)
    const checks = permitChecklist(plan(layout), { date: '2026-12-12', today: '2026-11-01' })
    expect(checks.find(c => c.id === 'food')).toMatchObject({ reason: 'The site layout has 1 food truck and 1 cooking tent.', applyBy: '2026-11-12' })
    expect(checks.find(c => c.id === 'generators')!.reason).toBe('The site layout has 1 generator.')
  })
})

describe('permits on file', () => {
  const permit = (id: string, extra: Partial<NearbyItem>): NearbyItem => ({
    id: `cumberland-permits:${id}`, kind: 'event-permit', sourceId: 'cumberland-permits', reference: id, title: 'Special Event/Exhibit/Trade Show',
    address: '301 Synthetic Hay St', detail: 'Fire · Special Event/Exhibit/Trade Show', date: '2026-08-20', dateLabel: 'Applied', status: 'Scheduled',
    permitClass: 'special-event', lon: -78.88, lat: 35.05, distanceM: 30, ...extra })
  const fire = permitChecklist(plan(), { date: '2026-12-12', today: '2026-11-01' }).find(c => c.id === 'fire-event')!

  it('keeps the right class within 150 m applied in the 180 days before the event, nearest first', () => {
    const items = [
      permit('FAR', { distanceM: 151 }), permit('NEAR', { distanceM: 10 }), permit('MID', { distanceM: 120 }),
      permit('TENT', { permitClass: 'tents' }), permit('OLD', { date: '2026-06-14' }), permit('EDGE', { date: '2026-06-15' }),
      permit('AFTER', { date: '2026-12-13' }), permit('UNDATED', { date: null }),
      permit('BUILDING', { kind: 'building-permit', permitClass: undefined }),
    ]
    expect(permitsOnFile(fire, items, '2026-12-12').map(i => i.reference)).toEqual(['NEAR', 'EDGE', 'MID'])
  })

  it('finds nothing for a check without a County lookup', () => {
    const city = permitChecklist(plan(), { date: '2026-12-12', today: '2026-11-01' })[0]
    expect(permitsOnFile(city, [permit('NEAR', {})], '2026-12-12')).toEqual([])
  })
})
