import { z } from 'zod'
import presetData from './site-layout-presets.json'

/**
 * Event site layouts: a to-scale sketch of one site (a parking lot, plaza or park area) in local feet.
 * x grows toward the drawing's right edge and y toward its bottom edge. An optional anchor records the
 * WGS 84 position of (0, 0) and the compass bearing of +x so a later map view can place the sketch.
 * Layouts stay private to the revisioned plan; public projections never include them.
 */
export const siteItemKinds = ['tent', 'table', 'food-truck', 'trash-can', 'seating', 'generator', 'extinguisher',
  'dumpster', 'keep-clear', 'entrance', 'obstacle', 'building', 'street', 'activity', 'restroom'] as const
export type SiteItemKind = typeof siteItemKinds[number]

type KindInfo = { name: string; width: number; depth: number; label: string }
/** Default sizes in feet. Tents are the common 10×10 pop-up canopy; a food truck is a typical 24×8.5 ft step van. */
export const siteItemCatalog: Record<SiteItemKind, KindInfo> = {
  tent: { name: 'Tent', width: 10, depth: 10, label: 'Tent' },
  table: { name: 'Table', width: 6, depth: 2.5, label: 'Table' },
  'food-truck': { name: 'Food truck', width: 24, depth: 8.5, label: 'Food truck' },
  'trash-can': { name: 'Trash can', width: 2, depth: 2, label: 'Trash' },
  seating: { name: 'Seating area', width: 20, depth: 20, label: 'Seating' },
  generator: { name: 'Generator', width: 4, depth: 3, label: 'Generator' },
  extinguisher: { name: 'Fire extinguisher', width: 1, depth: 1, label: 'Extinguisher' },
  dumpster: { name: 'Dumpster or enclosure', width: 12, depth: 8, label: 'Dumpster' },
  'keep-clear': { name: 'Keep-clear zone', width: 20, depth: 10, label: 'Keep clear' },
  entrance: { name: 'Entrance', width: 4, depth: 20, label: 'Entrance' },
  obstacle: { name: 'Tree, planter or obstacle', width: 8, depth: 8, label: 'Obstacle' },
  building: { name: 'Building', width: 40, depth: 30, label: 'Building' },
  street: { name: 'Street', width: 30, depth: 120, label: 'Street' },
  activity: { name: 'Activity or performance area', width: 30, depth: 20, label: 'Activity' },
  restroom: { name: 'Restrooms', width: 6, depth: 6, label: 'Restrooms' },
}
/** Items people bring onto the site; these must stay inside the boundary and out of keep-clear zones. */
const placedKinds = new Set<SiteItemKind>(['tent', 'table', 'food-truck', 'trash-can', 'seating', 'generator', 'extinguisher'])
const structureKinds = new Set<SiteItemKind>(['building', 'dumpster'])
export const vendorKinds = new Set<SiteItemKind>(['tent', 'table', 'food-truck'])

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
const feet = z.number().finite().min(-2000).max(2000)
const size = z.number().finite().min(0.5).max(1000)
export const maxSiteItems = 200

export const siteItemSchema = z.object({
  id: identifier, kind: z.enum(siteItemKinds), label: z.string().trim().max(80),
  x: feet, y: feet, width: size, depth: size, rotation: z.number().int().min(0).max(359),
  vendor: z.string().trim().max(120).optional(),
  sides: z.enum(['open', 'walls']).optional(),
  tables: z.number().int().min(0).max(4).optional(),
  cooking: z.boolean().optional(),
  notes: z.string().trim().max(240).optional(),
  /** 'curb' marks a tent, table or truck parked on the street beside the site, under a parking restriction. */
  placement: z.enum(['site', 'curb']).optional(),
}).strict().superRefine((item, ctx) => {
  if (item.kind !== 'tent' && (item.sides !== undefined || item.tables !== undefined)) ctx.addIssue({ code: 'custom', message: 'Only tents have sides and tables.' })
  if (item.kind !== 'tent' && item.kind !== 'food-truck' && item.cooking !== undefined) ctx.addIssue({ code: 'custom', message: 'Only tents and food trucks record cooking.' })
  if (!vendorKinds.has(item.kind) && item.vendor !== undefined) ctx.addIssue({ code: 'custom', message: 'Only tents, tables and food trucks take a vendor.' })
  if (!vendorKinds.has(item.kind) && item.placement !== undefined) ctx.addIssue({ code: 'custom', message: 'Only tents, tables and food trucks can be placed at the curb.' })
})
export type SiteItem = z.infer<typeof siteItemSchema>

export const siteRuleSetIds = ['nc-fire-code-2018'] as const
export const siteLayoutSchema = z.object({
  name: z.string().trim().min(2).max(120),
  ruleSet: z.enum(siteRuleSetIds),
  boundary: z.array(z.tuple([feet, feet])).min(3).max(64),
  anchor: z.object({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90), bearing: z.number().min(0).max(359.99) }).strict().optional(),
  source: z.string().trim().max(400).optional(),
  items: z.array(siteItemSchema).max(maxSiteItems),
}).strict().superRefine((layout, ctx) => {
  const ids = new Set<string>()
  for (const item of layout.items) {
    if (ids.has(item.id)) ctx.addIssue({ code: 'custom', message: 'Each site item needs a unique ID.' })
    ids.add(item.id)
  }
  const outline = outlineProblem(layout.boundary)
  if (outline) ctx.addIssue({ code: 'custom', message: outline })
})
export type SiteLayout = z.infer<typeof siteLayoutSchema>

/**
 * The site layout a reviewed publication may show vendors and visitors. Fields are selected explicitly, so new private
 * fields stay private by default: notes, tent sides, table counts and cooking are never published.
 */
const itemShape = siteItemSchema.shape, layoutShape = siteLayoutSchema.shape
export const publicSiteItemSchema = z.object({
  id: itemShape.id, kind: itemShape.kind, label: itemShape.label, x: itemShape.x, y: itemShape.y,
  width: itemShape.width, depth: itemShape.depth, rotation: itemShape.rotation,
  vendor: itemShape.vendor, placement: itemShape.placement,
}).strict()
export const publicSiteLayoutSchema = z.object({
  name: layoutShape.name, ruleSet: layoutShape.ruleSet, boundary: layoutShape.boundary, anchor: layoutShape.anchor,
  source: layoutShape.source, items: z.array(publicSiteItemSchema).max(maxSiteItems),
}).strict()
export type PublicSiteLayout = z.infer<typeof publicSiteLayoutSchema>
export function publicSiteLayout(layout: SiteLayout): PublicSiteLayout {
  return {
    name: layout.name, ruleSet: layout.ruleSet, boundary: layout.boundary.map(([x, y]) => [x, y] as [number, number]),
    ...(layout.anchor ? { anchor: { lon: layout.anchor.lon, lat: layout.anchor.lat, bearing: layout.anchor.bearing } } : {}),
    ...(layout.source ? { source: layout.source } : {}),
    items: layout.items.map(({ id, kind, label, x, y, width, depth, rotation, vendor, placement }) => ({
      id, kind, label, x, y, width, depth, rotation, ...(vendor ? { vendor } : {}), ...(placement ? { placement } : {}) })),
  }
}

export type SiteRuleSet = {
  id: typeof siteRuleSetIds[number]; name: string
  /** Aggregate area of open-sided tents placed side by side without a fire break (NC §3103.2.2 exception 2.2). */
  openTentGroupSqFt: number
  /** Any single tent above this area needs a permit (NC §3103.2.2). */
  tentPermitSqFt: number
  fireBreakFt: number
  /** Clearance from open-sided tents to structures (NC §3103.2.2 exception 2.3). */
  structureClearanceFt: number
  /** Separation from buildings in the model code (2015 IFC §3103.8.2); exceptions are decided by the fire official. */
  buildingSeparationFt: number
  /** Outdoor cooking that produces sparks or grease-laden vapors (2015 IFC §3104.15.6). */
  cookingClearanceFt: number
  /** Generators and other internal-combustion power sources (2015 IFC §3104.19). */
  generatorClearanceFt: number
  sources: { label: string; url: string }[]
}
export const siteRuleSets: Record<SiteRuleSet['id'], SiteRuleSet> = {
  'nc-fire-code-2018': {
    id: 'nc-fire-code-2018', name: '2018 North Carolina Fire Code',
    openTentGroupSqFt: 1800, tentPermitSqFt: 800, fireBreakFt: 12, structureClearanceFt: 12,
    buildingSeparationFt: 20, cookingClearanceFt: 20, generatorClearanceFt: 20,
    sources: [
      { label: '2018 NC Fire Code amendments, §3103.2.2', url: 'https://www.ncosfm.gov/media/2920/open' },
      { label: 'Current NC codes (OSFM)', url: 'https://www.ncosfm.gov/codes/codes-current-and-past' },
      { label: 'Fayetteville Fire Marshal’s Office', url: 'https://www.fayettevillenc.gov/city-departments/fire-department/fire-marshals-office' },
    ],
  },
}

type Point = [number, number]
const epsilon = 1e-6
/** Corner points of an item's footprint, rotated clockwise (screen coordinates) about its center. */
export function footprint(item: Pick<SiteItem, 'x' | 'y' | 'width' | 'depth' | 'rotation'>): Point[] {
  const a = item.rotation * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a)
  const w = item.width / 2, d = item.depth / 2
  return ([[-w, -d], [w, -d], [w, d], [-w, d]] as Point[]).map(([dx, dy]) => [item.x + dx * cos - dy * sin, item.y + dx * sin + dy * cos])
}
function axes(poly: Point[]): Point[] {
  return poly.map((p, i) => { const q = poly[(i + 1) % poly.length]; return [-(q[1] - p[1]), q[0] - p[0]] as Point })
}
function project(poly: Point[], [ax, ay]: Point): [number, number] {
  let min = Infinity, max = -Infinity
  for (const [x, y] of poly) { const v = x * ax + y * ay; min = Math.min(min, v); max = Math.max(max, v) }
  return [min, max]
}
/** True when two convex footprints share area; touching edges do not count. */
export function footprintsOverlap(a: Point[], b: Point[]): boolean {
  for (const axis of [...axes(a), ...axes(b)]) {
    const len = Math.hypot(...axis); if (len < epsilon) continue
    const unit: Point = [axis[0] / len, axis[1] / len]
    const [aMin, aMax] = project(a, unit), [bMin, bMax] = project(b, unit)
    if (aMax <= bMin + epsilon || bMax <= aMin + epsilon) return false
  }
  return true
}
function pointSegment([px, py]: Point, [ax, ay]: Point, [bx, by]: Point) {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}
/** Shortest edge-to-edge distance in feet between two convex footprints (0 when they overlap or touch). */
export function footprintGap(a: Point[], b: Point[]): number {
  if (footprintsOverlap(a, b)) return 0
  let best = Infinity
  for (const [poly, other] of [[a, b], [b, a]] as const) {
    for (const p of poly) for (let i = 0; i < other.length; i++) best = Math.min(best, pointSegment(p, other[i], other[(i + 1) % other.length]))
  }
  return best
}
function onSegment(p: Point, a: Point, b: Point) { return pointSegment(p, a, b) < 1e-4 }
function insideOrOn(p: Point, poly: Point[]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (onSegment(p, poly[j], poly[i])) return true
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
function properlyCross(a: Point, b: Point, c: Point, d: Point) {
  const o = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d)
  return ((d1 > epsilon && d2 < -epsilon) || (d1 < -epsilon && d2 > epsilon)) && ((d3 > epsilon && d4 < -epsilon) || (d3 < -epsilon && d4 > epsilon))
}
/** True when the whole footprint lies within the (possibly concave) site boundary. */
export function insideBoundary(shape: Point[], boundary: Point[]): boolean {
  if (!shape.every(p => insideOrOn(p, boundary))) return false
  for (let i = 0; i < shape.length; i++) for (let j = 0; j < boundary.length; j++) {
    if (properlyCross(shape[i], shape[(i + 1) % shape.length], boundary[j], boundary[(j + 1) % boundary.length])) return false
  }
  // A reflex boundary corner strictly inside the footprint means the footprint covers ground outside the site.
  return !boundary.some(p => insideOrOn(p, shape) && !shape.some((q, i) => onSegment(p, q, shape[(i + 1) % shape.length])))
}

/** Why an outline cannot be a site boundary, or null when it is a simple polygon with area. */
export function outlineProblem(points: [number, number][]): string | null {
  if (points.length < 3) return 'A site outline needs at least 3 corners.'
  for (let i = 0; i < points.length; i++) {
    const [a, b] = [points[i], points[(i + 1) % points.length]]
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < .5) return 'Two neighbouring corners are in the same place. Move or remove one.'
  }
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    if (j === i + 1 || (i === 0 && j === points.length - 1)) continue
    if (properlyCross(points[i], points[(i + 1) % points.length], points[j], points[(j + 1) % points.length])) return 'The outline crosses itself. Reorder or move the corners.'
  }
  let area = 0
  for (let i = 0; i < points.length; i++) { const [a, b] = [points[i], points[(i + 1) % points.length]]; area += a[0] * b[1] - b[0] * a[1] }
  if (Math.abs(area) / 2 < 1) return 'The outline has no area. Spread the corners out.'
  return null
}

export type SiteFinding = { severity: 'problem' | 'check'; code: string; message: string; itemIds: string[] }
export type TentGroup = { itemIds: string[]; labels: string[]; areaSqFt: number; open: boolean }
export const itemName = (item: SiteItem) => {
  const base = siteItemCatalog[item.kind].name
  if (!item.label) return base
  return item.kind === 'tent' && /^\d+$/.test(item.label) ? `Tent ${item.label}` : item.label
}
const sqft = (n: number) => `${Math.round(n).toLocaleString('en-US')} sq ft`
const ft = (n: number) => `${Math.floor(n * 10) / 10} ft`

/** Group tents closer than the fire break; each group is checked against the open-tent aggregate limit. */
export function tentGroups(layout: SiteLayout, rules = siteRuleSets[layout.ruleSet]): TentGroup[] {
  const tents = layout.items.filter(item => item.kind === 'tent')
  const shapes = tents.map(footprint)
  const parent = tents.map((_, i) => i)
  const find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]))
  for (let i = 0; i < tents.length; i++) for (let j = i + 1; j < tents.length; j++) {
    if (footprintGap(shapes[i], shapes[j]) < rules.fireBreakFt - epsilon) parent[find(i)] = find(j)
  }
  const groups = new Map<number, SiteItem[]>()
  tents.forEach((tent, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), tent]))
  return [...groups.values()].map(group => ({
    itemIds: group.map(t => t.id), labels: group.map(itemName),
    areaSqFt: group.reduce((sum, t) => sum + t.width * t.depth, 0), open: group.every(t => t.sides !== 'walls'),
  }))
}

/** Planning checks against the layout's rule set. These are prompts for the fire official's review, not a permit decision. */
export function reviewSiteLayout(layout: SiteLayout, context: { parkingRestriction?: boolean } = {}): { findings: SiteFinding[]; groups: TentGroup[]; rules: SiteRuleSet } {
  const rules = siteRuleSets[layout.ruleSet]
  const findings: SiteFinding[] = []
  const shape = new Map(layout.items.map(item => [item.id, footprint(item)]))
  const of = (kinds: Set<SiteItemKind> | SiteItemKind) => layout.items.filter(item => typeof kinds === 'string' ? item.kind === kinds : kinds.has(item.kind))
  const gap = (a: SiteItem, b: SiteItem) => footprintGap(shape.get(a.id)!, shape.get(b.id)!)
  const overlap = (a: SiteItem, b: SiteItem) => footprintsOverlap(shape.get(a.id)!, shape.get(b.id)!)
  const tents = of('tent')

  for (const item of of(placedKinds)) {
    if (item.placement === 'curb') continue
    if (!insideBoundary(shape.get(item.id)!, layout.boundary)) findings.push({ severity: 'problem', code: 'outside-site', message: `${itemName(item)} extends outside the site boundary.`, itemIds: [item.id] })
  }
  const markers = new Set<SiteItemKind>(['keep-clear', 'entrance', 'street', 'extinguisher', 'activity', 'restroom'])
  const solid = layout.items.filter(item => !markers.has(item.kind))
  const nests = (a: SiteItem, b: SiteItem) => a.kind === 'table' && (b.kind === 'tent' || b.kind === 'seating')
  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const a = solid[i], b = solid[j]
    if (!placedKinds.has(a.kind) && !placedKinds.has(b.kind)) continue
    if (nests(a, b) || nests(b, a)) continue
    if (overlap(a, b)) findings.push({ severity: 'problem', code: 'overlap', message: `${itemName(a)} overlaps ${itemName(b)}.`, itemIds: [a.id, b.id] })
  }
  for (const zone of of('keep-clear')) for (const item of of(placedKinds)) {
    if (overlap(item, zone)) findings.push({ severity: 'problem', code: 'keep-clear', message: `${itemName(item)} is inside ${zone.label || 'a keep-clear zone'}.`, itemIds: [item.id, zone.id] })
  }
  for (const tent of tents) {
    if (tent.sides === 'walls') findings.push({ severity: 'problem', code: 'sidewalls', message: `${itemName(tent)} has sidewalls. Remove them: a walled tent does not qualify as open-sided, and walls trap heat and smoke.`, itemIds: [tent.id] })
    if (tent.width * tent.depth > rules.tentPermitSqFt) findings.push({ severity: 'check', code: 'tent-permit', message: `${itemName(tent)} covers ${sqft(tent.width * tent.depth)}. Tents over ${sqft(rules.tentPermitSqFt)} need a tent permit.`, itemIds: [tent.id] })
  }
  const groups = tentGroups(layout, rules)
  for (const group of groups) {
    if (group.open && group.areaSqFt > rules.openTentGroupSqFt) findings.push({
      severity: 'problem', code: 'tent-group-area', itemIds: group.itemIds,
      message: `${group.labels.length} tents total ${sqft(group.areaSqFt)} without a ${ft(rules.fireBreakFt)} break. Open-sided tents may total ${sqft(rules.openTentGroupSqFt)} side by side. Add a ${ft(rules.fireBreakFt)} break or apply for a tent permit.`,
    })
  }
  for (const tent of tents) for (const structure of of(structureKinds)) {
    const distance = gap(tent, structure)
    const name = structure.label || siteItemCatalog[structure.kind].name
    if (distance < rules.structureClearanceFt - epsilon) findings.push({ severity: 'problem', code: 'structure-clearance', message: `${itemName(tent)} is ${ft(distance)} from ${name}. Keep tents at least ${ft(rules.structureClearanceFt)} from structures.`, itemIds: [tent.id, structure.id] })
    else if (structure.kind === 'building' && distance < rules.buildingSeparationFt - epsilon) findings.push({ severity: 'check', code: 'building-separation', message: `${itemName(tent)} is ${ft(distance)} from ${name}. Ask the fire official whether the ${ft(rules.buildingSeparationFt)} building separation applies.`, itemIds: [tent.id, structure.id] })
  }
  const cooking = [...of('food-truck').filter(item => item.cooking !== false), ...tents.filter(item => item.cooking)]
  for (const source of cooking) for (const tent of tents) {
    if (tent.id === source.id) continue
    const distance = gap(source, tent)
    if (distance < rules.cookingClearanceFt - epsilon) findings.push({ severity: 'problem', code: 'cooking-clearance', message: `${itemName(source)} cooks ${ft(distance)} from ${itemName(tent)}. Keep cooking at least ${ft(rules.cookingClearanceFt)} from tents.`, itemIds: [source.id, tent.id] })
  }
  for (const generator of of('generator')) for (const tent of tents) {
    const distance = gap(generator, tent)
    if (distance < rules.generatorClearanceFt - epsilon) findings.push({ severity: 'problem', code: 'generator-clearance', message: `${itemName(generator)} is ${ft(distance)} from ${itemName(tent)}. Keep generators at least ${ft(rules.generatorClearanceFt)} from tents.`, itemIds: [generator.id, tent.id] })
  }
  const curb = layout.items.filter(item => item.placement === 'curb')
  if (curb.length && !context.parkingRestriction) findings.push({ severity: 'check', code: 'curb-restriction', itemIds: curb.map(item => item.id),
    message: `${curb.map(itemName).join(', ')} ${curb.length === 1 ? 'is' : 'are'} parked at the curb. Add a parking restriction for that curb to the street plan.` })
  if ((tents.length || cooking.length) && !of('extinguisher').length) findings.push({ severity: 'check', code: 'extinguishers', message: 'No fire extinguishers are placed. Ask Fire Prevention how many are needed and where they go.', itemIds: [] })
  const order = { problem: 0, check: 1 }
  return { findings: findings.sort((a, b) => order[a.severity] - order[b.severity]), groups, rules }
}

export type TentArrangement = {
  count: number; perGroup: number; gapFt: number; breakFt: number; width: number; depth: number
  startX: number; startY: number; groupsOnNewRows: boolean; firstNumber?: number
}
/** Lay out numbered open-sided tents in groups: `gapFt` between tents, `breakFt` between groups. */
export function arrangeTents(options: TentArrangement, existingIds: Iterable<string> = []): SiteItem[] {
  const taken = new Set(existingIds)
  const nextId = (n: number) => { let id = `tent-${n}`, k = 1; while (taken.has(id)) id = `tent-${n}-${++k}`; taken.add(id); return id }
  const items: SiteItem[] = []
  const first = options.firstNumber ?? 1
  for (let i = 0; i < options.count; i++) {
    const group = Math.floor(i / options.perGroup), inGroup = i % options.perGroup
    const along = options.groupsOnNewRows ? inGroup : i
    const x = options.startX + options.width / 2 + along * (options.width + options.gapFt) + (options.groupsOnNewRows ? 0 : group * (options.breakFt - options.gapFt))
    const y = options.startY + options.depth / 2 + (options.groupsOnNewRows ? group * (options.depth + options.breakFt) : 0)
    const number = first + i
    items.push({ id: nextId(number), kind: 'tent', label: String(number).padStart(2, '0'), x: round(x), y: round(y), width: options.width, depth: options.depth, rotation: 0, sides: 'open', tables: 1 })
  }
  return items
}
const round = (n: number) => Math.round(n * 10) / 10

export type SiteLayoutPreset = { id: string; name: string; regionIds: string[]; description: string; layout: SiteLayout }
export const siteLayoutPresets: SiteLayoutPreset[] = presetData.presets.map(preset => ({ ...preset, layout: siteLayoutSchema.parse(preset.layout) }))
export const presetsForRegion = (regionId: string) => siteLayoutPresets.filter(preset => preset.regionIds.includes(regionId))

export function blankSiteLayout(widthFt = 120, depthFt = 60): SiteLayout {
  return { name: 'Event site', ruleSet: 'nc-fire-code-2018', boundary: [[0, 0], [widthFt, 0], [widthFt, depthFt], [0, depthFt]], items: [] }
}
export function newSiteItem(kind: SiteItemKind, layout: SiteLayout): SiteItem {
  const info = siteItemCatalog[kind]
  const xs = layout.boundary.map(p => p[0]), ys = layout.boundary.map(p => p[1])
  const count = layout.items.filter(item => item.kind === kind).length + 1
  let n = count, id = `${kind}-${n}`
  while (layout.items.some(item => item.id === id)) id = `${kind}-${++n}`
  const item: SiteItem = {
    id, kind, label: kind === 'tent' ? String(count).padStart(2, '0') : `${info.label} ${count}`,
    x: round((Math.min(...xs) + Math.max(...xs)) / 2), y: round((Math.min(...ys) + Math.max(...ys)) / 2),
    width: info.width, depth: info.depth, rotation: 0,
  }
  if (kind === 'tent') Object.assign(item, { sides: 'open', tables: 1 })
  if (kind === 'food-truck') Object.assign(item, { cooking: true })
  return item
}

/* Map placement. The anchor gives the WGS 84 position of local (0, 0) and the compass bearing of +x; +y points
 * 90° clockwise from +x (the drawing's bottom). A local tangent plane is accurate to well under a foot across a
 * site a few hundred feet wide, which is finer than the sketch itself. */
export type SiteAnchor = NonNullable<SiteLayout['anchor']>
const feetPerMetre = 1 / 0.3048
const metresPerDegree = (lat: number) => ({ lon: 111320 * Math.cos(lat * Math.PI / 180), lat: 110574 })
export function lonLatFromLocal(anchor: SiteAnchor, x: number, y: number): [number, number] {
  const b = anchor.bearing * Math.PI / 180, m = metresPerDegree(anchor.lat)
  const east = (x * Math.sin(b) + y * Math.cos(b)) / feetPerMetre, north = (x * Math.cos(b) - y * Math.sin(b)) / feetPerMetre
  return [anchor.lon + east / m.lon, anchor.lat + north / m.lat]
}
export function localFromLonLat(anchor: SiteAnchor, [lon, lat]: [number, number]): [number, number] {
  const b = anchor.bearing * Math.PI / 180, m = metresPerDegree(anchor.lat)
  const east = (lon - anchor.lon) * m.lon * feetPerMetre, north = (lat - anchor.lat) * m.lat * feetPerMetre
  return [east * Math.sin(b) + north * Math.cos(b), east * Math.cos(b) - north * Math.sin(b)]
}
/** The bearing the drawing's top edge faces, which is what people compare with a map. */
export const topBearing = (anchor: SiteAnchor) => ((anchor.bearing - 90) % 360 + 360) % 360
/** An anchor that puts the centre of the site boundary at `point`, with the drawing's top facing `top` degrees from north. */
export function anchorAtCenter(layout: SiteLayout, point: [number, number], top: number): SiteAnchor {
  const xs = layout.boundary.map(p => p[0]), ys = layout.boundary.map(p => p[1])
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
  const provisional: SiteAnchor = { lon: point[0], lat: point[1], bearing: ((top + 90) % 360 + 360) % 360 }
  const [lon, lat] = lonLatFromLocal(provisional, -cx, -cy)
  return { lon: Number(lon.toFixed(7)), lat: Number(lat.toFixed(7)), bearing: provisional.bearing }
}

/** Topmost item under a local point: small placed items first, then zones, then context. */
const pickOrder: SiteItemKind[] = ['extinguisher', 'restroom', 'trash-can', 'table', 'generator', 'tent', 'food-truck', 'seating',
  'entrance', 'dumpster', 'obstacle', 'keep-clear', 'activity', 'building', 'street']
export function itemAt(layout: SiteLayout, x: number, y: number): SiteItem | undefined {
  return layout.items.filter(item => insideOrOn([x, y], footprint(item)))
    .sort((a, b) => pickOrder.indexOf(a.kind) - pickOrder.indexOf(b.kind) || a.width * a.depth - b.width * b.depth)[0]
}

export type SiteFeature = {
  type: 'Feature'; id: string
  geometry: { type: 'Polygon'; coordinates: [number, number][][] }
  properties: { kind: SiteItemKind | 'boundary'; label: string; vendor?: string }
}
/** GeoJSON (WGS 84) polygons for the boundary and every item, or none when the site is not on the map. */
export function siteLayoutGeoJSON(layout: SiteLayout): { type: 'FeatureCollection'; features: SiteFeature[] } {
  const anchor = layout.anchor
  if (!anchor) return { type: 'FeatureCollection', features: [] }
  const ring = (points: [number, number][]) => { const r = points.map(([x, y]) => lonLatFromLocal(anchor, x, y)); return [...r, r[0]] }
  return { type: 'FeatureCollection', features: [
    { type: 'Feature', id: 'site-boundary', geometry: { type: 'Polygon', coordinates: [ring(layout.boundary)] }, properties: { kind: 'boundary', label: layout.name } },
    ...layout.items.map(item => ({ type: 'Feature' as const, id: item.id, geometry: { type: 'Polygon' as const, coordinates: [ring(footprint(item))] },
      properties: { kind: item.kind, label: itemName(item), ...(item.vendor ? { vendor: item.vendor } : {}) } })),
  ] }
}
/** Turn a placed site to a new top bearing about its own centre, so it stays where it was put. */
export function rotateSite(layout: SiteLayout, top: number): SiteAnchor | undefined {
  if (!layout.anchor) return undefined
  const xs = layout.boundary.map(p => p[0]), ys = layout.boundary.map(p => p[1])
  const centre = lonLatFromLocal(layout.anchor, (Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2)
  return anchorAtCenter(layout, centre, top)
}

/** The closest pair of points between two separate convex footprints, for drawing dimension callouts. */
export function closestPoints(a: Point[], b: Point[]): { from: Point; to: Point; distance: number } {
  let best = { from: a[0], to: b[0], distance: Infinity }
  const consider = (p: Point, poly: Point[], reverse: boolean) => {
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length]
      const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy
      const t = len ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len)) : 0
      const q: Point = [ax + t * dx, ay + t * dy], distance = Math.hypot(p[0] - q[0], p[1] - q[1])
      if (distance < best.distance - epsilon) best = reverse ? { from: q, to: p, distance } : { from: p, to: q, distance }
    }
  }
  for (const p of a) consider(p, b, false)
  for (const p of b) consider(p, a, true)
  return best
}
export type SiteDimension = { kind: 'group-break' | 'building-clearance'; from: [number, number]; to: [number, number]; distance: number; label: string; itemIds: [string, string] }
/** Callouts a reviewer looks for: the gap between neighbouring tent groups and each group's nearest building. */
export function siteDimensions(layout: SiteLayout, withinFt = 40): SiteDimension[] {
  const tents = new Map(layout.items.filter(item => item.kind === 'tent').map(item => [item.id, item]))
  const groups = tentGroups(layout).map(group => group.itemIds.map(id => tents.get(id)!))
  const nearest = (left: SiteItem[], right: SiteItem[]) => {
    let best: { a: SiteItem; b: SiteItem; c: ReturnType<typeof closestPoints> } | null = null
    for (const a of left) for (const b of right) {
      const c = closestPoints(footprint(a), footprint(b))
      if (!best || c.distance < best.c.distance) best = { a, b, c }
    }
    return best
  }
  const dims: SiteDimension[] = []
  const push = (kind: SiteDimension['kind'], found: ReturnType<typeof nearest>) => {
    if (!found || found.c.distance <= epsilon || found.c.distance > withinFt) return
    dims.push({ kind, from: found.c.from, to: found.c.to, distance: found.c.distance, label: `${Math.round(found.c.distance * 10) / 10} ft`, itemIds: [found.a.id, found.b.id] })
  }
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) push('group-break', nearest(groups[i], groups[j]))
  const buildings = layout.items.filter(item => structureKinds.has(item.kind))
  for (const group of groups) push('building-clearance', nearest(group, buildings))
  return dims
}

/* Group edits. Each returns a new layout and leaves items outside `ids` untouched. */
export function moveItems(layout: SiteLayout, ids: Iterable<string>, dx: number, dy: number): SiteLayout {
  const set = new Set(ids)
  return { ...layout, items: layout.items.map(item => set.has(item.id) ? { ...item, x: round(item.x + dx), y: round(item.y + dy) } : item) }
}
/** Turn the selected items a quarter turn clockwise about the centre of their combined footprint, keeping their arrangement. */
export function rotateItems(layout: SiteLayout, ids: Iterable<string>): SiteLayout {
  const set = new Set(ids)
  const chosen = layout.items.filter(item => set.has(item.id))
  if (!chosen.length) return layout
  const corners = chosen.flatMap(footprint)
  const cx = (Math.min(...corners.map(p => p[0])) + Math.max(...corners.map(p => p[0]))) / 2
  const cy = (Math.min(...corners.map(p => p[1])) + Math.max(...corners.map(p => p[1]))) / 2
  return { ...layout, items: layout.items.map(item => set.has(item.id)
    ? { ...item, x: round(cx - (item.y - cy)), y: round(cy + (item.x - cx)), rotation: (item.rotation + 90) % 360 } : item) }
}
export function removeItems(layout: SiteLayout, ids: Iterable<string>): SiteLayout {
  const set = new Set(ids)
  return { ...layout, items: layout.items.filter(item => !set.has(item.id)) }
}
/** The ids in the fire-code group (tents closer than the fire break) that contains `id`. */
export function tentGroupOf(layout: SiteLayout, id: string): string[] {
  return tentGroups(layout).find(group => group.itemIds.includes(id))?.itemIds ?? [id]
}
