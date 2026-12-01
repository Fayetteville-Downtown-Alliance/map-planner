import { referenceRoadFor, streetSearchTerms, type Region, type Road, type RoadBounds } from '@map-planner/domain'
import { z } from 'zod'
import input from './data/cumberland-roads.json'
import { streetDetails, streetReference } from './regional-streets'

type Coordinates = [number, number][]
type SourceRow = [id: string, name: string, coordinates: Coordinates]
type SourceRegion = { roads: SourceRow[]; sharedIds?: string[] }
type CatalogRoad = { road: Road; name: string; bounds: RoadBounds }
const snapshot = input as unknown as { regions: Record<string, SourceRegion> }
const roadIndexes = new Map<string, Map<string, CatalogRoad>>()

const maxSearchResults = 50
const maxMapRoads = 240

function envelope(coordinates: Coordinates): RoadBounds {
  const bounds: RoadBounds = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of coordinates) {
    bounds[0] = Math.min(bounds[0], x)
    bounds[1] = Math.min(bounds[1], y)
    bounds[2] = Math.max(bounds[2], x)
    bounds[3] = Math.max(bounds[3], y)
  }
  return bounds
}

function catalog(regionId: string) {
  const loaded = roadIndexes.get(regionId)
  if (loaded) return loaded
  const source = snapshot.regions[regionId]
  const result = new Map<string, CatalogRoad>()
  if (!source) return result
  if (source.sharedIds?.length) {
    const county = catalog('cumberland-county')
    for (const id of source.sharedIds) {
      const shared = county.get(id)
      if (!shared) throw new Error('Regional catalog contains an unknown shared road.')
      result.set(id, shared)
    }
  }
  for (const [id, streetName, coordinates] of source.roads) {
    const first = coordinates[Math.floor((coordinates.length - 1) / 2)]
    const last = coordinates[Math.floor(coordinates.length / 2)]
    const longitude = (first[0] + last[0]) / 2
    const latitude = (first[1] + last[1]) / 2
    const label = `${streetName} · near ${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
    result.set(id, { road: { id, label, streetName, geometry: { type: 'LineString', coordinates } }, name: streetSearchTerms(streetName).join(' '), bounds: envelope(coordinates) })
  }
  roadIndexes.set(regionId, result)
  return result
}

export function findRoadReference(region: Region, id: string) {
  if (!region.regionalRoads) return referenceRoadFor(region, id)
  const index = catalog(region.id)
  const lookup = (edge: string) => index.get(edge)?.road
  return lookup(id) ?? (id.startsWith('street1-') ? streetReference(region, id, lookup) : undefined)
}

export function findStreetDetails(region: Region, id: string) {
  const index = catalog(region.id)
  return streetDetails(region, id, edge => index.get(edge)?.road)
}

const viewport = z.string().min(1).max(100).transform((value, ctx): RoadBounds => {
  const pieces = value.split(',')
  const coordinates = pieces.map(Number)
  const [w, s, e, n] = coordinates
  if (pieces.length !== 4 || pieces.some(part => !part.trim()) || coordinates.some(part => !Number.isFinite(part)) ||
    w < -180 || e > 180 || s < -90 || n > 90 || w >= e || s >= n || e - w > 2 || n - s > 2) {
    ctx.addIssue({ code: 'custom', message: 'Provide a bounded west,south,east,north viewport.' })
    return z.NEVER
  }
  return [w, s, e, n]
})

const roadQuery = z.strictObject({
  search: z.string().trim().min(2).max(100).optional(),
  page: z.string().regex(/^[1-9]\d{0,3}$/).transform(Number).optional(),
  bbox: viewport.optional(),
  ids: z.string().max(2700).transform(value => value.split(',')).pipe(z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)).min(1).max(32)).optional(),
}).refine(({search, page, bbox, ids}) =>
  [search, bbox, ids].filter(value => value !== undefined).length <= 1 && (page === undefined || search !== undefined),
  'Choose search, a viewport, or reference IDs.')

function overlaps(a: RoadBounds, b: RoadBounds) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
}

export function queryRegionalRoads(region: Region, query: unknown) {
  const { search, page = 1, bbox, ids } = roadQuery.parse(query)
  const index = catalog(region.id)
  if (ids) return { roads: [...new Set(ids)].flatMap(id => {
    const found = findRoadReference(region, id)
    return found ? [found] : []
  }), nextPage: null, truncated: false }
  if (search) {
    const terms = streetSearchTerms(search)
    if (!terms.length) return { roads: [], nextPage: null, truncated: false }
    const key = terms.join(' ')
    const matches = [...index.values()].filter(row => terms.every(term => row.name.includes(term)))
    const rank = (name: string) => name === key ? 0 : name.startsWith(key) ? 1 : 2
    matches.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name) || a.road.id.localeCompare(b.road.id))
    const offset = (page - 1) * maxSearchResults
    const nextPage = matches.length > offset + maxSearchResults ? page + 1 : null
    return { roads: matches.slice(offset, offset + maxSearchResults).map(row => row.road), nextPage, truncated: nextPage !== null }
  }
  const [x, y] = region.center
  const bounds: RoadBounds = bbox ?? [x - .015, y - .015, x + .015, y + .015]
  const roads: Road[] = []
  for (const row of index.values()) {
    if (!overlaps(row.bounds, bounds)) continue
    if (roads.length === maxMapRoads) return { roads, nextPage: null, truncated: true }
    roads.push(row.road)
  }
  return { roads, nextPage: null, truncated: false }
}
