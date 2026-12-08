import { describe, expect, it } from 'vitest'
import { regions, roadsFor } from './index'
import { anchorAtCenter, outlineProblem, moveItems, removeItems, rotateItems, tentGroupOf, closestPoints, siteDimensions, arrangeTents, blankSiteLayout, itemAt, localFromLonLat, lonLatFromLocal, siteLayoutGeoJSON, topBearing, footprint, footprintGap, footprintsOverlap, insideBoundary, newSiteItem, presetsForRegion,
  reviewSiteLayout, siteLayoutPresets, siteLayoutSchema, tentGroups, type SiteItem, type SiteLayout } from './site-layout'

const arts = () => structuredClone(siteLayoutPresets.find(preset => preset.id === 'arts-council-lot')!.layout)
const tent = (id: string, x: number, y: number, extra: Partial<SiteItem> = {}): SiteItem =>
  ({ id, kind: 'tent', label: id, x, y, width: 10, depth: 10, rotation: 0, sides: 'open', tables: 1, ...extra })
const site = (items: SiteItem[], boundary: [number, number][] = [[0, 0], [200, 0], [200, 100], [0, 100]]): SiteLayout =>
  ({ name: 'Test site', ruleSet: 'nc-fire-code-2018', boundary, items })
const codes = (layout: SiteLayout) => reviewSiteLayout(layout).findings.map(f => f.code)

describe('Arts Council parking lot preset', () => {
  it('places 15 open tents in groups of 8 and 7 with 1 ft gaps, 10 trash cans and a clear dumpster zone', () => {
    const layout = arts()
    const tents = layout.items.filter(item => item.kind === 'tent')
    expect(tents).toHaveLength(15)
    expect(tents.every(t => t.sides === 'open' && t.width === 10 && t.depth === 10)).toBe(true)
    expect(layout.items.filter(item => item.kind === 'trash-can')).toHaveLength(10)
    const groups = tentGroups(layout).map(g => ({ count: g.itemIds.length, area: g.areaSqFt })).sort((a, b) => b.count - a.count)
    expect(groups).toEqual([{ count: 8, area: 800 }, { count: 7, area: 700 }])
    const byNumber = (n: number) => tents.find(t => t.label === String(n).padStart(2, '0'))!
    expect(footprintGap(footprint(byNumber(1)), footprint(byNumber(2)))).toBeCloseTo(1)
    expect(footprintGap(footprint(byNumber(9)), footprint(byNumber(10)))).toBeCloseTo(1)
    const between = Math.min(...tents.filter(t => +t.label <= 8).flatMap(a => tents.filter(t => +t.label > 8).map(b => footprintGap(footprint(a), footprint(b)))))
    expect(between).toBeGreaterThanOrEqual(12)
    // Trash cans sit on the back (west) edge, opposite the Maxwell Street entrance.
    const entrance = layout.items.find(item => item.kind === 'entrance')!
    expect(layout.items.filter(item => item.kind === 'trash-can').every(can => can.x < Math.min(...tents.map(t => t.x)) && can.x < entrance.x)).toBe(true)
  })

  it('keeps the walkway to Chess Park clear and shows the Art Center, its front performance and the mahjong competition', () => {
    const layout = arts()
    const byId = (id: string) => layout.items.find(item => item.id === id)!
    expect(byId('art-center')).toMatchObject({ kind: 'building', notes: expect.stringMatching(/6 PM.*restrooms/) })
    expect(byId('art-center-restrooms')).toMatchObject({ kind: 'restroom' })
    expect(byId('muse-restroom')).toMatchObject({ kind: 'restroom', notes: expect.stringMatching(/event/) })
    expect(byId('south-building').label).toBe("Greg's Pottery")
    expect(byId('performance')).toMatchObject({ kind: 'activity', label: 'Cultural performance' })
    expect(byId('chess-park')).toMatchObject({ kind: 'activity', label: expect.stringMatching(/mahjong/) })
    // The front performance area lies between the Art Center and Hay St.
    expect(byId('performance').y).toBeLessThan(byId('art-center').y)
    expect(byId('performance').y).toBeGreaterThan(byId('hay-st').y)
    // Moving seating back onto the walkway is reported.
    Object.assign(byId('seating'), { x: -9, y: -40 })
    expect(reviewSiteLayout(layout).findings).toContainEqual(expect.objectContaining({ code: 'keep-clear', itemIds: ['seating', 'walkway-lot'] }))
  })

  it('has no problems, only the questions for the fire official', () => {
    const { findings } = reviewSiteLayout(arts())
    expect(findings.filter(f => f.severity === 'problem')).toEqual([])
    expect(findings.map(f => f.code)).toEqual(['extinguishers'])
  })

  it('is offered only for the Fayetteville area regions and carries its provenance', () => {
    expect(presetsForRegion('fayetteville').map(p => p.id)).toContain('arts-council-lot')
    expect(presetsForRegion('demo-west')).toEqual([])
    expect(arts().source).toMatch(/OpenStreetMap/)
    expect(arts().anchor).toMatchObject({ bearing: 109.9 })
  })
})

describe('site layout checks', () => {
  it('flags a tent moved into the dumpster access zone or outside the lot', () => {
    const layout = arts()
    const access = layout.items.find(item => item.id === 'dumpster-access')!
    Object.assign(layout.items.find(item => item.id === 'tent-9')!, { x: access.x, y: access.y })
    Object.assign(layout.items.find(item => item.id === 'tent-1')!, { x: 90 })
    const found = reviewSiteLayout(layout).findings
    expect(found).toContainEqual(expect.objectContaining({ code: 'keep-clear', itemIds: ['tent-9', 'dumpster-access'] }))
    expect(found).toContainEqual(expect.objectContaining({ code: 'outside-site', itemIds: ['tent-1'] }))
  })

  it('flags sidewalls, oversize side-by-side groups and tents too close to structures', () => {
    expect(codes(site([tent('a', 20, 20, { sides: 'walls' })]))).toContain('sidewalls')
    // 19 touching 10×10 tents are 1,900 sq ft without a 12 ft break; 18 are exactly the 1,800 sq ft limit.
    const row = (n: number) => site(arrangeTents({ count: n, perGroup: n, gapFt: 1, breakFt: 12, width: 10, depth: 10, startX: 0, startY: 10, groupsOnNewRows: false }), [[0, 0], [400, 0], [400, 100], [0, 100]])
    expect(codes(row(18))).not.toContain('tent-group-area')
    expect(codes(row(19))).toContain('tent-group-area')
    const building: SiteItem = { id: 'b', kind: 'building', label: 'Hall', x: 100, y: -20, width: 40, depth: 20, rotation: 0 }
    expect(codes(site([building, tent('a', 100, 0)]))).toContain('structure-clearance') // 5 ft
    expect(codes(site([building, tent('a', 100, 10)]))).toContain('building-separation') // 15 ft
    expect(codes(site([building, tent('a', 100, 20)]))).not.toContain('building-separation') // 25 ft
  })

  it('keeps cooking food trucks and generators 20 ft from tents', () => {
    const truck: SiteItem = { id: 'truck', kind: 'food-truck', label: 'Taco truck', x: 40, y: 20, width: 24, depth: 8.5, rotation: 0, cooking: true }
    expect(codes(site([truck, tent('a', 70, 20)]))).toContain('cooking-clearance') // 13 ft
    expect(codes(site([truck, tent('a', 80, 20)]))).not.toContain('cooking-clearance') // 23 ft
    expect(codes(site([{ ...truck, cooking: false }, tent('a', 70, 20)]))).not.toContain('cooking-clearance')
    const generator: SiteItem = { id: 'gen', kind: 'generator', label: 'Generator', x: 20, y: 20, width: 4, depth: 3, rotation: 0 }
    expect(codes(site([generator, tent('a', 35, 20)]))).toContain('generator-clearance')
  })

  it('treats tables inside tents as furnishings but flags overlapping tents', () => {
    const table: SiteItem = { id: 't', kind: 'table', label: 'Table', x: 20, y: 20, width: 6, depth: 2.5, rotation: 0 }
    expect(codes(site([tent('a', 20, 20), table]))).not.toContain('overlap')
    expect(codes(site([tent('a', 20, 20), tent('b', 25, 20)]))).toContain('overlap')
    expect(codes(site([tent('a', 20, 20), tent('b', 30, 20)]))).not.toContain('overlap') // touching
  })
})

describe('geometry', () => {
  it('measures rotated footprints', () => {
    const diamond = footprint({ x: 0, y: 0, width: 10, depth: 10, rotation: 45 })
    const square = footprint({ x: 14, y: 0, width: 10, depth: 10, rotation: 0 })
    expect(footprintGap(diamond, square)).toBeCloseTo(9 - Math.SQRT2 * 5)
    expect(footprintsOverlap(diamond, footprint({ x: 9, y: 0, width: 10, depth: 10, rotation: 0 }))).toBe(true)
  })

  it('rejects a footprint that crosses a concave boundary notch', () => {
    const ell: [number, number][] = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]]
    expect(insideBoundary(footprint({ x: 20, y: 80, width: 10, depth: 10, rotation: 0 }), ell)).toBe(true)
    expect(insideBoundary(footprint({ x: 45, y: 45, width: 20, depth: 20, rotation: 0 }), ell)).toBe(false)
  })
})

describe('tent arrangement and schema', () => {
  it('starts each group of 8 on a new row separated by the break', () => {
    const tents = arrangeTents({ count: 15, perGroup: 8, gapFt: 1, breakFt: 12, width: 10, depth: 10, startX: 0, startY: 0, groupsOnNewRows: true })
    expect(tents.map(t => t.label)).toEqual(Array.from({ length: 15 }, (_, i) => String(i + 1).padStart(2, '0')))
    expect(tents[7]).toMatchObject({ x: 82, y: 5 })
    expect(tents[8]).toMatchObject({ x: 5, y: 27 })
    const line = arrangeTents({ count: 9, perGroup: 8, gapFt: 1, breakFt: 12, width: 10, depth: 10, startX: 0, startY: 0, groupsOnNewRows: false })
    expect(line[8].x - line[7].x).toBe(22)
    expect(new Set(arrangeTents({ count: 2, perGroup: 8, gapFt: 1, breakFt: 12, width: 10, depth: 10, startX: 0, startY: 0, groupsOnNewRows: true }, ['tent-1']).map(t => t.id))).toEqual(new Set(['tent-1-2', 'tent-2']))
  })

  it('rejects unknown fields, misplaced attributes, duplicate IDs and oversized layouts', () => {
    const ok = blankSiteLayout()
    ok.items.push(newSiteItem('tent', ok), newSiteItem('food-truck', ok))
    expect(siteLayoutSchema.parse(ok)).toEqual(ok)
    expect(() => siteLayoutSchema.parse({ ...ok, extra: true })).toThrow()
    expect(() => siteLayoutSchema.parse({ ...ok, items: [{ ...ok.items[1], sides: 'open' }] })).toThrow(/Only tents/)
    expect(() => siteLayoutSchema.parse({ ...ok, items: [ok.items[0], ok.items[0]] })).toThrow(/unique/)
    expect(() => siteLayoutSchema.parse({ ...ok, items: Array.from({ length: 201 }, (_, i) => ({ ...ok.items[0], id: `t${i}` })) })).toThrow()
  })
})

describe('map placement', () => {
  it('round-trips local feet and coordinates', () => {
    const anchor = { lon: -78.88, lat: 35.05, bearing: 109.9 }
    const [x, y] = localFromLonLat(anchor, lonLatFromLocal(anchor, 123.4, -56.7))
    expect(x).toBeCloseTo(123.4, 6); expect(y).toBeCloseTo(-56.7, 6)
    expect(topBearing(anchor)).toBeCloseTo(19.9)
  })

  it('georeferences the Arts Council lot so Maxwell St and Hay St land on the City street centerlines', () => {
    const layout = arts()
    const maxwell = roadsFor(regions.find(r => r.id === 'fayetteville')!).find(road => road.id === 'city-63')!
    const [[x0, y0], [x1, y1]] = (maxwell.geometry as { coordinates: [number, number][] }).coordinates.map(p => localFromLonLat(layout.anchor!, p))
    // The Maxwell St centerline runs top to bottom about 110 ft right of the origin, beside the Maxwell entrance.
    expect(Math.abs(x0 - 110)).toBeLessThan(12); expect(Math.abs(x1 - 110)).toBeLessThan(12)
    expect(y0).toBeLessThan(-190); expect(y1).toBeGreaterThan(220)
    const entrance = layout.items.find(item => item.id === 'maxwell-entrance')!
    expect(Math.abs(x0 + (x1 - x0) * (entrance.y - y0) / (y1 - y0) - entrance.x)).toBeLessThan(45)
  })

  it('exports closed WGS 84 polygons only when the site is on the map', () => {
    const layout = arts()
    const collection = siteLayoutGeoJSON(layout)
    expect(collection.features).toHaveLength(layout.items.length + 1)
    const ring = collection.features.find(f => f.id === 'tent-1')!.geometry.coordinates[0]
    expect(ring).toHaveLength(5); expect(ring[0]).toEqual(ring[4])
    expect(collection.features.find(f => f.id === 'tent-1')!.properties).toMatchObject({ kind: 'tent', label: 'Tent 01' })
    expect(siteLayoutGeoJSON(blankSiteLayout()).features).toEqual([])
  })

  it('centres a blank site on a clicked point and picks the topmost item under a point', () => {
    const layout = blankSiteLayout(100, 50)
    const anchor = anchorAtCenter(layout, [-78.9, 35.1], 0)
    const [x, y] = localFromLonLat(anchor, [-78.9, 35.1])
    expect(x).toBeCloseTo(50, 1); expect(y).toBeCloseTo(25, 1)
    const placed = { ...layout, anchor, items: [{ ...newSiteItem('keep-clear', layout), width: 80 }, newSiteItem('tent', layout)] }
    expect(itemAt(placed, 50, 25)?.kind).toBe('tent')
    expect(itemAt(placed, 85, 25)?.kind).toBe('keep-clear')
    expect(itemAt(placed, 5, 5)).toBeUndefined()
  })
})

describe('dimension callouts', () => {
  it('finds the closest points between footprints', () => {
    const c = closestPoints(footprint({ x: 0, y: 0, width: 10, depth: 10, rotation: 0 }), footprint({ x: 0, y: 27, width: 10, depth: 10, rotation: 0 }))
    expect(c.distance).toBeCloseTo(17)
    expect(c.from[1]).toBeCloseTo(5); expect(c.to[1]).toBeCloseTo(22)
  })

  it('marks the 17 ft break between the Arts Council tent groups and their nearest buildings', () => {
    const dims = siteDimensions(arts())
    expect(dims.filter(d => d.kind === 'group-break').map(d => d.label)).toEqual(['17 ft'])
    const clearances = dims.filter(d => d.kind === 'building-clearance').map(d => d.distance)
    expect(Math.min(...clearances)).toBeCloseTo(20)
    expect(dims.every(d => d.distance <= 40)).toBe(true)
  })
})

describe('group edits', () => {
  it('moves, turns and removes a tent group while keeping its spacing and checks', () => {
    const layout = arts()
    const group = tentGroupOf(layout, 'tent-3')
    expect(group.sort()).toEqual(['tent-1', 'tent-2', 'tent-3', 'tent-4', 'tent-5', 'tent-6', 'tent-7', 'tent-8'].sort())
    const moved = moveItems(layout, group, 0, -3)
    expect(moved.items.find(i => i.id === 'tent-1')!.y).toBe(26)
    expect(moved.items.find(i => i.id === 'tent-9')!.y).toBe(2)
    expect(tentGroups(moved).map(g => g.itemIds.length).sort()).toEqual([7, 8])
    const turned = rotateItems(blankWith(['a', 0, 0], ['b', 11, 0]), ['a', 'b'])
    const [a, b] = turned.items
    expect(a.rotation).toBe(90); expect(Math.abs(a.x - b.x)).toBe(0); expect(Math.abs(a.y - b.y)).toBe(11)
    expect(footprintGap(footprint(a), footprint(b))).toBeCloseTo(1)
    expect(removeItems(layout, group).items.filter(i => i.kind === 'tent')).toHaveLength(7)
  })
})
function blankWith(...tents: [string, number, number][]): SiteLayout {
  return { ...blankSiteLayout(), items: tents.map(([id, x, y]) => tent(id, x + 30, y + 30)) }
}

describe('curb placements and outlines', () => {
  it('lets a food truck park at the Maxwell St curb but keeps its cooking clearance and asks for a parking restriction', () => {
    const layout = arts()
    const truck: SiteItem = { id: 'truck', kind: 'food-truck', label: 'Taco truck', x: 100, y: 10, width: 24, depth: 8.5, rotation: 90, cooking: true }
    layout.items.push(truck)
    expect(codes(layout)).toContain('outside-site')
    truck.placement = 'curb'
    const { findings } = reviewSiteLayout(layout)
    expect(findings.map(f => f.code)).not.toContain('outside-site')
    expect(findings).toContainEqual(expect.objectContaining({ code: 'curb-restriction', itemIds: ['truck'] }))
    expect(reviewSiteLayout(layout, { parkingRestriction: true }).findings.map(f => f.code)).not.toContain('curb-restriction')
    truck.x = 70 // the truck's back now sits 14.75 ft from tent 15
    expect(reviewSiteLayout(layout, { parkingRestriction: true }).findings.map(f => f.code)).toContain('cooking-clearance')
    expect(() => siteLayoutSchema.parse({ ...layout, items: [{ ...layout.items.find(i => i.kind === 'trash-can')!, placement: 'curb' }] })).toThrow(/curb/)
  })

  it('rejects outlines that cross themselves, repeat a corner or have no area', () => {
    expect(outlineProblem([[0, 0], [100, 0], [100, 50], [0, 50]])).toBeNull()
    expect(outlineProblem([[0, 0], [100, 50], [100, 0], [0, 50]])).toMatch(/crosses itself/)
    expect(outlineProblem([[0, 0], [0, 0], [10, 10], [0, 10]])).toMatch(/same place/)
    expect(outlineProblem([[0, 0], [10, 0], [20, 0]])).toMatch(/no area/)
    expect(outlineProblem([[0, 0], [10, 0]])).toMatch(/at least 3/)
    expect(() => siteLayoutSchema.parse({ ...blankSiteLayout(), boundary: [[0, 0], [100, 50], [100, 0], [0, 50]] })).toThrow(/crosses itself/)
    expect(outlineProblem(arts().boundary)).toBeNull()
  })
})
