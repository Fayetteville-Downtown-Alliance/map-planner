import { describe, expect, it } from 'vitest'
import { emptyPlan, geoJSON, instantFor, onDay, planSchema, publicEvents, publishedPlan, publishedPlanSchema, regions, roadsFor, siteLayoutPresets, validatePlan, type Restriction, type EventRecord } from './index'
const entry: Restriction = { id: 'road-1', label: 'Written limits', referenceId: '', geometry: null, impact: 'full', status: 'planned', direction: 'both', startsAt: '2026-11-20T22:00', endsAt: '2026-11-21T02:00', parkingStartsAt: '2026-11-20T20:00', accessNotes: 'PRIVATE LOADING CODE', sourceUrl: '', detour: '' }
describe('plan and regional time', () => {
  it('accepts v3 private site layout fields while preserving v1 and v2 plans', () => {
    const v1 = emptyPlan()
    const placement = { kind: 'vendor' as const, id: 'booth-1', label: 'Booth 01', location: 'Lot', side: '', geometry: null, pinSource: null, startsAt: '', endsAt: '' }
    const v2 = { ...v1, version: 2 as const, placements: [placement] }
    const siteLayout = siteLayoutPresets[0].layout
    const v3 = { ...v2, version: 3 as const, siteLayout }

    expect(planSchema.parse(v1)).toEqual(v1)
    expect(planSchema.parse(v2)).toEqual(v2)
    expect(validatePlan(v3, regions[0].timeZone)).toEqual(v3)
    expect(validatePlan({ ...v3, siteLayout: undefined }, regions[0].timeZone)).toMatchObject({ version: 3 })
    expect(() => planSchema.parse({ ...v3, siteLayout: { ...siteLayout, items: [{ ...siteLayout.items[0], kind: 'stage' }] } })).toThrow()
    expect(() => planSchema.parse({ ...v3, siteLayout: { ...siteLayout, unreviewed: true } })).toThrow()
  })
  it('publishes the site layout only when included, without private item details', () => {
    const preset = siteLayoutPresets[0].layout
    const siteLayout = { ...preset, items: preset.items.map(item => item.id === 'tent-1'
      ? { ...item, vendor: 'Synthetic Pottery', notes: 'PRIVATE gate code 1234', sides: 'open' as const, tables: 2, cooking: false }
      : item.id === 'tent-2' ? { ...item, placement: 'curb' as const } : item) }
    const plan = { ...emptyPlan(), version: 3 as const, placements: [], siteLayout, notes: 'PRIVATE plan notes' }
    const event: EventRecord = { id: 'event-1', organizationId: 'sandbox', title: 'Synthetic market', date: '2026-12-12', regionId: 'fayetteville', revision: 2,
      plan, publication: { version: 2, publishedAt: '2026-12-01T12:00:00.000Z', plan } }

    expect(publishedPlan(event)).not.toHaveProperty('siteLayout')
    const included = publishedPlan({ ...event, publication: { ...event.publication!, includeSiteLayout: true } })!
    expect(publishedPlanSchema.parse(included)).toEqual(included)
    expect(included.siteLayout!.items).toHaveLength(siteLayout.items.length)
    expect(included.siteLayout!.items.find(item => item.id === 'tent-1')).toEqual({ id: 'tent-1', kind: 'tent', label: '01', x: 38, y: 29, width: 10, depth: 10, rotation: 0, vendor: 'Synthetic Pottery' })
    expect(included.siteLayout!.items.find(item => item.id === 'tent-2')).toMatchObject({ placement: 'curb' })
    expect(included.siteLayout!.anchor).toEqual(siteLayout.anchor)
    expect(JSON.stringify(included)).not.toMatch(/PRIVATE|"notes"|"sides"|"tables"|"cooking"/)
    // A v2 snapshot flagged for the site layout has none to show.
    const v2 = { ...emptyPlan(), version: 2 as const, placements: [] }
    expect(publishedPlan({ ...event, plan: v2, publication: { ...event.publication!, plan: v2, includeSiteLayout: true } })).not.toHaveProperty('siteLayout')
  })
  it('rejects duplicate IDs and contradictory no-restrictions confirmation', () => {
    expect(() => validatePlan({ ...emptyPlan(), entries: [entry, entry] }, regions[0].timeZone)).toThrow(/unique/)
    expect(() => validatePlan({ ...emptyPlan(), entries: [entry], noRoadClosuresConfirmed: true }, regions[0].timeZone)).toThrow(/active/)
  })
  it('refuses DST gaps and folds and distinguishes regions', () => {
    expect(() => instantFor('2026-03-08T02:30', 'America/New_York')).toThrow()
    expect(() => instantFor('2026-11-01T01:30', 'America/New_York')).toThrow()
    expect(instantFor(entry.startsAt, regions[0].timeZone).toString()).not.toBe(instantFor(entry.startsAt, regions[1].timeZone).toString())
  })
  it('includes an earlier parking day and excludes the exact reopening boundary', () => {
    const item = { ...entry, startsAt: '2026-11-21T02:00', endsAt: '2026-11-22T00:00' }
    expect(onDay(item, '2026-11-20', regions[0].timeZone)).toBe(true)
    expect(onDay(item, '2026-11-22', regions[0].timeZone)).toBe(false)
    expect(onDay({ ...item, status: 'cancelled' }, '2026-11-21', regions[0].timeZone)).toBe(false)
  })
  it('rejects reversed windows and credential/javascript URLs', () => {
    expect(() => validatePlan({ ...emptyPlan(), entries: [{ ...entry, endsAt: entry.startsAt }] }, regions[0].timeZone)).toThrow()
    for (const sourceUrl of ['javascript:alert(1)', 'https://user:pass@example.com/']) expect(() => validatePlan({ ...emptyPlan(), entries: [{ ...entry, sourceUrl }] }, regions[0].timeZone)).toThrow()
  })
  it('excludes private fields and keeps Point, LineString and null geometry without expanding bounds', () => {
    const entries = [entry, ...roadsFor(regions[0]).map((road, i) => ({ ...entry, id: `road-${i + 2}`, geometry: road.geometry }))]
    const plan = { ...emptyPlan(), entries, notes: 'PRIVATE ORGANIZER NOTES' }
    const event: EventRecord = { id: 'event-1', organizationId: 'demo', title: 'Synthetic event', date: '2026-11-20', regionId: regions[0].id, revision: 4, plan: emptyPlan(), publication: { version: 3, publishedAt: '2026-11-01T00:00:00Z', plan } }
    const result = geoJSON(publicEvents([event]))
    expect(result.features.map(x => x.geometry?.type ?? null)).toEqual([null, ...roadsFor(regions[0]).map(r => r.geometry.type)])
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|accessNotes|notes/)
    expect(result.features[0].properties.publicationVersion).toBe(3)
    expect(result.features[0].id).toBe('event-1:road-1')
  })
})
