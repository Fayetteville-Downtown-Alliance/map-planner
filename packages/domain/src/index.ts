import { anchorFor, clippedGeometry } from './linear-reference'
export * from './linear-reference'
import { fayettevilleContinuationSpan, fayettevilleStreetSpan } from './street-spans'
export { continuationSpans, fayettevilleStreetNames, streetContinuations, streetIntersections, streetSpans } from './street-spans'
import { Temporal } from '@js-temporal/polyfill'
import { z } from 'zod'
import fayettevilleStreets from './fayetteville-streets.json'
import regionalRoadCatalogs from './regional-road-catalogs.json'
import { publicSiteLayout, publicSiteLayoutSchema, siteLayoutSchema } from './site-layout'
export * from './site-layout'
export * from './nearby'
export * from './permits'

export { streetSearchTerms } from './road-search'

export const localMinute = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  try { return Temporal.PlainDate.from(value).toString() === value } catch { return false }
}, 'Use a real calendar date.')
const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
const sourceUrl = z.union([z.literal(''), z.url().refine(value => {
  const u = new URL(value)
  return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password
}, 'Use a public HTTP or HTTPS URL without credentials.')])
const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
export const pointSchema = z.object({ type: z.literal('Point'), coordinates: position }).strict()
const lineCoordinates = z.array(position).min(2).max(2000)
export const geometrySchema = z.discriminatedUnion('type', [
  pointSchema,
  z.object({ type: z.literal('LineString'), coordinates: lineCoordinates }).strict(),
  z.object({ type: z.literal('MultiLineString'), coordinates: z.array(lineCoordinates).min(2).max(3) }).strict(),
]).nullable()
export type Geometry = z.infer<typeof geometrySchema>
export function geometryParts(geometry: NonNullable<Geometry>): [number, number][][] {
  if (geometry.type === 'MultiLineString') return geometry.coordinates
  return [geometry.type === 'Point' ? [geometry.coordinates] : geometry.coordinates]
}

export class ReferenceError extends Error {}
export class PlanValidationError extends Error {}
export const referenceAnchorSchema = z.object({
  sourceId: identifier, datasetVersion: identifier, featureId: identifier,
  measurementCRS: z.enum(['EPSG:2264', 'EPSG:32610']),
  startFraction: z.number().min(0).max(1), endFraction: z.number().min(0).max(1),
  blockIds: z.array(identifier).min(2).max(32).optional(),
  edgeIds: z.array(identifier).min(1).max(256).optional(),
}).strict()
export const restrictionSchema = z.object({
  id: identifier, label: z.string().trim().min(2).max(160),
  referenceId: z.string().max(160), geometry: geometrySchema, reference: referenceAnchorSchema.optional(),
  impact: z.enum(['full', 'lane', 'parking']), status: z.enum(['planned', 'confirmed', 'cancelled']),
  direction: z.enum(['both', 'from_to', 'to_from']),
  startsAt: localMinute, endsAt: localMinute,
  parkingStartsAt: z.union([localMinute, z.literal('')]),
  accessNotes: z.string().max(800), sourceUrl,
  detour: z.string().max(400),
}).strict()
export type Restriction = z.infer<typeof restrictionSchema>
const vendorSideSchema = z.enum(['north', 'east', 'south', 'west', ''])
export const vendorPlacementSchema = z.object({
  kind: z.literal('vendor'), id: identifier, label: z.string().trim().min(2).max(120),
  location: z.string().trim().max(160), side: vendorSideSchema,
  block: z.object({ sourceId: identifier, datasetVersion: identifier, featureId: identifier }).strict().optional(),
  geometry: pointSchema.nullable(), pinSource: z.enum(['operator', 'approximate']).nullable(),
  startsAt: z.union([localMinute, z.literal('')]), endsAt: z.union([localMinute, z.literal('')]),
}).strict()
export type VendorPlacement = z.infer<typeof vendorPlacementSchema>
export const maxVendorPlacements = 64
export const legacyPlanSchema = z.object({
  version: z.literal(1), entries: z.array(restrictionSchema).max(32), notes: z.string().max(2000),
  noRoadClosuresConfirmed: z.boolean(),
}).strict()
export const mixedPlanSchema = legacyPlanSchema.extend({
  version: z.literal(2), placements: z.array(vendorPlacementSchema).max(maxVendorPlacements),
})
/** Version 3 adds an optional, private to-scale site layout (tents, tables, food trucks and site features). */
export const siteLayoutPlanSchema = mixedPlanSchema.extend({
  version: z.literal(3), siteLayout: siteLayoutSchema.optional(),
})
export const planSchema = z.discriminatedUnion('version', [legacyPlanSchema, mixedPlanSchema, siteLayoutPlanSchema])
export type Plan = z.infer<typeof planSchema>
export function vendorPlacements(plan: Plan) { return plan.version === 2 || plan.version === 3 ? plan.placements : [] }
export const emptyPlan = (): Plan => ({ version: 1, entries: [], notes: '', noRoadClosuresConfirmed: false })
export const eventInputSchema = z.object({ title: z.string().trim().min(2).max(160), date: day, regionId: identifier }).strict()
export type EventInput = z.infer<typeof eventInputSchema>
export type RoadBounds = [west: number, south: number, east: number, north: number]
export type RegionalRoads = { sourceId: string; attribution: string; url: string; edition: string; bounds: RoadBounds; count: number }
export type Region = { id: string; name: string; timeZone: string; center: [number, number]; referenceVersion: string; regionalRoads?: RegionalRoads }
function regionalRoadMetadata(id: keyof typeof regionalRoadCatalogs): RegionalRoads {
  const catalog = regionalRoadCatalogs[id]
  return { ...catalog, bounds: catalog.bounds as RoadBounds }
}
export const fayettevilleRegionId = 'fayetteville'
export const fayettevilleSourceId = 'fayetteville-fay-streets'
export const fayettevilleStarterRoadId = 'city-2772'
export const fayettevilleDraftTitle = 'Downtown Fayetteville practice plan'
export const fayettevilleReference = { url: fayettevilleStreets.source, retrievedOn: fayettevilleStreets.retrieved_on }
export const regions: Region[] = [
  { id: 'demo-east', name: 'Eastern demonstration region', timeZone: 'America/New_York', center: [-78.88, 35.052], referenceVersion: 'synthetic-v1' },
  { id: 'demo-west', name: 'Pacific demonstration region', timeZone: 'America/Los_Angeles', center: [-122.33, 47.605], referenceVersion: 'synthetic-v1' },
  { id: fayettevilleRegionId, name: 'Downtown Fayetteville, NC', timeZone: 'America/New_York', center: [-78.8783, 35.0526], referenceVersion: 'dta-2026-10-11' },
  { id: 'fayetteville-city', name: 'Fayetteville city limits, NC', timeZone: 'America/New_York', center: [-78.8783, 35.0526],
    referenceVersion: 'tiger-2026-fayetteville-v1', regionalRoads: regionalRoadMetadata('fayetteville-city') },
  { id: 'cumberland-county', name: 'Cumberland County, NC', timeZone: 'America/New_York', center: [-78.85, 35.01],
    referenceVersion: 'tiger-2026-cumberland-v1', regionalRoads: regionalRoadMetadata('cumberland-county') },
]
export type Road = { id: string; label: string; geometry: NonNullable<Geometry>; streetName?: string; blockIds?: string[]; edgeIds?: string[] }
const line = (coordinates: number[][]) => ({ type: 'LineString' as const, coordinates: coordinates as [number, number][] })
/** Real City street blocks (lines) and intersections (points), exact source coordinates. */
const fayettevilleRoads: Road[] = [
  ...fayettevilleStreets.blocks.map(b => ({ id: b.id, label: `${b.street} · ${b.from} to ${b.to}`, streetName: b.street, geometry: line(b.coordinates) })),
  ...fayettevilleStreets.intersections.map(i => ({ id: i.id, label: `Intersection · ${i.street}`,
    geometry: { type: 'Point' as const, coordinates: i.coordinates[0] as [number, number] } })),
]
export const isCityRegion = (regionId: string) => regionId === fayettevilleRegionId
/** The starter road for a region, or undefined to let the caller pick the first road. */
export const starterRoadId = (region: Region) => isCityRegion(region.id) ? fayettevilleStarterRoadId : undefined
/** Synthetic fixtures are original and fictitious; Fayetteville uses the pinned City snapshot. */
export function roadsFor(region: Region): Road[] {
  if (isCityRegion(region.id)) return fayettevilleRoads
  if (region.regionalRoads) return [] // Served in bounded requests by the API.
  const [x, y] = region.center
  return [
    { id: `${region.id}-example`, label: 'Example Street · West Avenue to East Avenue', geometry: { type: 'LineString', coordinates: [[x - .004, y], [x, y], [x + .004, y]] } },
    { id: `${region.id}-market`, label: 'Demonstration Avenue · North Road to South Road', geometry: { type: 'LineString', coordinates: [[x, y - .003], [x, y], [x, y + .003]] } },
    { id: `${region.id}-curve`, label: 'Curved Fixture Road · source west to east', geometry: { type: 'LineString', coordinates: [[x-.004,y+.001], [x-.002,y+.0025], [x+.001,y+.0015], [x+.004,y+.003]] } },
    { id: `${region.id}-reverse`, label: 'Reversed Fixture Road · source east to west', geometry: { type: 'LineString', coordinates: [[x+.004,y-.001], [x+.001,y-.0025], [x-.002,y-.0015], [x-.004,y-.003]] } },
    { id: `${region.id}-point`, label: 'Example Street at Demonstration Avenue', geometry: { type: 'Point', coordinates: [x, y] } },
  ]
}
export function referenceRoadFor(region: Region, id: string): Road | undefined {
  return roadsFor(region).find(road => road.id === id) ?? (isCityRegion(region.id) ? fayettevilleStreetSpan(id) ?? fayettevilleContinuationSpan(id) : undefined)
}
export function instantFor(value: string, timeZone: string): Temporal.Instant {
  // Reject DST gaps and folds instead of inventing an offset for ambiguous wall time.
  return Temporal.PlainDateTime.from(value).toZonedDateTime(timeZone, { disambiguation: 'reject' }).toInstant()
}
export function validatePlan(input: unknown, timeZone: string, region?: Region, lookup = referenceRoadFor): Plan {
  const plan = planSchema.parse(input)
  const ids = new Set<string>()
  for (const item of plan.entries) {
    if (ids.has(item.id)) throw new Error('Each restriction needs a unique ID.')
    ids.add(item.id)
    if (region) validateReference(item, region, lookup)
    const start = instantFor(item.startsAt, timeZone)
    const end = instantFor(item.endsAt, timeZone)
    if (Temporal.Instant.compare(end, start) <= 0) throw new Error(`${item.label}: reopening must be after the start.`)
    if (item.parkingStartsAt && Temporal.Instant.compare(instantFor(item.parkingStartsAt, timeZone), start) > 0) {
      throw new Error(`${item.label}: parking restrictions must start at or before traffic restrictions.`)
    }
  }
  for (const item of vendorPlacements(plan)) {
    if (ids.has(item.id)) throw new PlanValidationError('Each plan item needs a unique ID.')
    ids.add(item.id)
    if (!item.geometry && !item.location) throw new PlanValidationError(`${item.label}: place a pin or describe where the booth goes.`)
    if (Boolean(item.geometry) !== Boolean(item.pinSource)) throw new PlanValidationError(`${item.label}: the pin needs a placement method.`)
    if (item.pinSource === 'approximate' && (!item.block || !item.side)) {
      throw new PlanValidationError(`${item.label}: choose a block and side for an approximate pin.`)
    }
    if (region && item.block) {
      const road = lookup(region, item.block.featureId)
      const anchor = road?.geometry.type === 'LineString' ? anchorFor(region, road) : null
      if (!anchor || anchor.sourceId !== item.block.sourceId || anchor.datasetVersion !== item.block.datasetVersion) {
        throw new PlanValidationError(`${item.label}: choose a block from this region, or keep a written location.`)
      }
    }
    if (item.startsAt || item.endsAt) {
      if (!item.startsAt || !item.endsAt || Temporal.Instant.compare(instantFor(item.endsAt, timeZone), instantFor(item.startsAt, timeZone)) <= 0) {
        throw new PlanValidationError(`${item.label}: enter a start and an end after it, or leave both blank.`)
      }
    }
  }
  if (plan.noRoadClosuresConfirmed && plan.entries.some(item => item.status !== 'cancelled')) {
    throw new Error('Confirmed no restrictions cannot be combined with active restrictions.')
  }
  return plan
}
/** New references are canonical; old whole-reference records must match the pinned fixture. */
export function validateReference(item: Restriction, region: Region, lookup = referenceRoadFor) {
  if (!item.referenceId && !item.reference) {
    if (item.geometry?.type === 'MultiLineString') throw new ReferenceError('Multiple road sections require a reviewed City route.')
    return // Unverified independent geometry or written limits.
  }
  const road = lookup(region, item.referenceId)
  if (!road) throw new ReferenceError('Unknown or cross-region reference. Keep written limits until reviewed.')
  if (region.regionalRoads && !item.reference) throw new ReferenceError('A regional road requires its pinned source reference.')
  const expectedAnchor = anchorFor(region, road)
  if (item.reference && (['sourceId', 'datasetVersion', 'featureId', 'measurementCRS'] as const).some(key => item.reference![key] !== expectedAnchor[key])) {
    throw new ReferenceError('Reference source or version changed. Review the pinned reference before saving.')
  }
  if (JSON.stringify(item.reference?.blockIds) !== JSON.stringify(expectedAnchor.blockIds)) {
    throw new ReferenceError('Source blocks do not match the reviewed route. Select the route again before saving.')
  }
  if (JSON.stringify(item.reference?.edgeIds) !== JSON.stringify(expectedAnchor.edgeIds)) {
    throw new ReferenceError('Source edges do not match this street. Select the street again before saving.')
  }
  if (road.geometry.type === 'MultiLineString' && item.direction !== 'both') {
    throw new ReferenceError('Choose both directions for a restriction covering multiple road sections.')
  }
  let expected: NonNullable<Geometry>
  try { expected = clippedGeometry(road, item.reference ?? expectedAnchor) }
  catch (error) { throw new ReferenceError(error instanceof Error ? error.message : 'Invalid reference limits.') }
  const actualParts = item.geometry ? geometryParts(item.geometry) : []
  const expectedParts = geometryParts(expected)
  if (item.geometry?.type !== expected.type || actualParts.length !== expectedParts.length ||
    actualParts.some((part, i) => part.length !== expectedParts[i].length ||
      part.some((point, j) => point.some((value, k) => Math.abs(value - expectedParts[i][j][k]) > 1e-8)))) {
    throw new ReferenceError('Geometry does not match the source-bound limits. Reapply the reviewed reference limits.')
  }
  item.geometry = expected
}
export type EventRecord = EventInput & { id: string; organizationId: string; revision: number; plan: Plan; publication: Publication | null }
export type Publication = { version: number; publishedAt: string; plan: Plan; includeVendorLocations?: true; includeSiteLayout?: true }
export const publicVendorPlacementSchema = vendorPlacementSchema.pick({
  kind: true, id: true, label: true, location: true, side: true, geometry: true,
  pinSource: true, startsAt: true, endsAt: true,
}).extend({ startsAtUtc: z.iso.datetime().nullable(), endsAtUtc: z.iso.datetime().nullable() })

export const publicRestrictionSchema = z.object({
  ...restrictionSchema.omit({ accessNotes: true }).shape,
  startsAtUtc: z.iso.datetime(),
  endsAtUtc: z.iso.datetime(),
  parkingStartsAtUtc: z.iso.datetime().nullable(),
})
export type PublicRestriction = z.infer<typeof publicRestrictionSchema>
export function publicRestriction(item: Restriction, timeZone: string): PublicRestriction {
  // Explicit public field selection. New private fields do not leak by default.
  return { id: item.id, label: item.label, referenceId: item.referenceId, geometry: item.geometry, ...(item.reference ? { reference: item.reference } : {}),
    impact: item.impact, status: item.status, direction: item.direction, startsAt: item.startsAt, endsAt: item.endsAt,
    parkingStartsAt: item.parkingStartsAt, sourceUrl: item.sourceUrl, detour: item.detour,
    startsAtUtc: instantFor(item.startsAt, timeZone).toString(), endsAtUtc: instantFor(item.endsAt, timeZone).toString(),
    parkingStartsAtUtc: item.parkingStartsAt ? instantFor(item.parkingStartsAt, timeZone).toString() : null }
}
export function onDay(item: Restriction, date: string, timeZone: string): boolean {
  const dateValue = Temporal.PlainDate.from(day.parse(date))
  const start = dateValue.toZonedDateTime({ timeZone, plainTime: '00:00' }).toInstant()
  const end = dateValue.add({ days: 1 }).toZonedDateTime({ timeZone, plainTime: '00:00' }).toInstant()
  const earliest = instantFor(item.parkingStartsAt || item.startsAt, timeZone)
  return item.status !== 'cancelled' && Temporal.Instant.compare(earliest, end) < 0 && Temporal.Instant.compare(instantFor(item.endsAt, timeZone), start) > 0
}
export const publicEventSchema = z.object({
  ...eventInputSchema.shape,
  id: z.string(),
  timeZone: z.string(),
  publicationVersion: z.number().int().nonnegative(),
  publishedAt: z.iso.datetime(),
  entries: z.array(publicRestrictionSchema),
})
export type PublicEvent = z.infer<typeof publicEventSchema>
export const publicClosureDaySchema = z.object({ date: day, events: z.array(publicEventSchema) })
export const publicClosureOverviewSchema = publicClosureDaySchema.extend({
  mode: z.literal('synthetic'),
  upcoming: z.array(publicClosureDaySchema),
})
export function publicEvents(events: EventRecord[], date?: string): PublicEvent[] {
  return events.flatMap(event => {
    const region = regions.find(r => r.id === event.regionId)
    if (!region || !event.publication) return []
    const entries = event.publication.plan.entries.filter(item => item.status !== 'cancelled' && (!date || onDay(item, date, region.timeZone)))
    return entries.length ? [{ id: event.id, title: event.title, date: event.date, regionId: event.regionId, timeZone: region.timeZone,
      publicationVersion: event.publication.version, publishedAt: event.publication.publishedAt,
      entries: entries.map(item => publicRestriction(item, region.timeZone)) }] : []
  })
}
export const publishedPlanSchema = publicEventSchema.omit({ entries: true }).extend({
  schemaVersion: z.literal('1.0'),
  items: z.discriminatedUnion('kind', [
    publicVendorPlacementSchema, publicRestrictionSchema.extend({ kind: z.literal('restriction') }),
  ]).array(),
  /** Present only when the organizer chose to publish the reviewed site layout. */
  siteLayout: publicSiteLayoutSchema.optional(),
})
export function publishedPlan(event: EventRecord) {
  const region = regions.find(item => item.id === event.regionId)
  const snapshot = event.publication
  if (!region || !snapshot) return null
  const items: z.infer<typeof publishedPlanSchema>['items'] = snapshot.plan.entries
    .filter(item => item.status !== 'cancelled')
    .map(item => ({ kind: 'restriction', ...publicRestriction(item, region.timeZone) }))
  if (snapshot.includeVendorLocations) {
    for (const item of vendorPlacements(snapshot.plan)) {
      const { id, label, location, side, geometry, pinSource, startsAt, endsAt } = item
      items.push({ kind: 'vendor', id, label, location, side, geometry, pinSource, startsAt, endsAt,
        startsAtUtc: startsAt ? instantFor(startsAt, region.timeZone).toString() : null,
        endsAtUtc: endsAt ? instantFor(endsAt, region.timeZone).toString() : null })
    }
  }
  return { schemaVersion: '1.0' as const, id: event.id, title: event.title, date: event.date,
    regionId: region.id, timeZone: region.timeZone, publicationVersion: snapshot.version,
    publishedAt: snapshot.publishedAt, items,
    ...(snapshot.includeSiteLayout && snapshot.plan.version === 3 && snapshot.plan.siteLayout ? { siteLayout: publicSiteLayout(snapshot.plan.siteLayout) } : {}) }
}
export function geoJSON(events: PublicEvent[]) {
  const regionalIds = new Set(regions.filter(region => region.regionalRoads).map(region => region.id))
  return { type: 'FeatureCollection' as const, features: events.flatMap(event => event.entries.map(({ geometry, ...entry }) => ({
    type: 'Feature' as const, id: `${event.id}:${entry.id}`, geometry,
    properties: { ...entry, reference: undefined,
      restrictionId: entry.id, geometryStatus: entry.reference ? (isCityRegion(event.regionId) ? 'source-bound-city-reference'
        : regionalIds.has(event.regionId) ? 'source-bound-regional-reference' : 'source-bound-synthetic')
        : entry.referenceId ? (isCityRegion(event.regionId) ? 'legacy-whole-city-reference' : 'legacy-whole-synthetic') : geometry ? 'unverified' : 'unmapped',
      sourceId: entry.reference?.sourceId ?? null, datasetVersion: entry.reference?.datasetVersion ?? null,
      featureId: entry.reference?.featureId ?? null, ...(entry.reference?.blockIds ? { sourceBlockIds: entry.reference.blockIds } : {}), measurementCRS: entry.reference?.measurementCRS ?? null,
      ...(entry.reference?.edgeIds ? { sourceEdgeIds: entry.reference.edgeIds } : {}),
      startFraction: entry.reference?.startFraction ?? null, endFraction: entry.reference?.endFraction ?? null,
      eventId: event.id, eventTitle: event.title, timeZone: event.timeZone, publicationVersion: event.publicationVersion },
  }))) }
}
