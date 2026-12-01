import { fractionsAlongReference, measurementCRS, streetSearchTerms, type Region, type Road } from '@map-planner/domain'
import { z } from 'zod'
import input from './data/cumberland-streets.json'

type StreetRow = [id: string, name: string, edges: number[], stops: [edgeOffset: number, label: string][]]
type Position = [number, number]
type Lookup = (id: string) => Road | undefined
const snapshot = input as unknown as { regions: Record<string, StreetRow[]> }
const indexes = new Map<string, Map<string, { row: StreetRow; label: string; search: string }>>()

function index(region: Region) {
  const cached = indexes.get(region.id)
  if (cached) return cached
  const rows = snapshot.regions[region.id] ?? []
  const counts = new Map<string, number>()
  for (const [, name] of rows) counts.set(name, (counts.get(name) ?? 0) + 1)
  const labels = rows.map(([, name, , stops]) => {
    if (counts.get(name) === 1) return name
    const namedStops = [...new Set(stops.map(([, label]) => label).filter(label =>
      !/^(Dead end|Street limit|Start of segment|End of segment)/.test(label)))]
    return namedStops.length ? `${name} near ${namedStops.slice(0, 2).join(' and ')}` : name
  })
  const labelCounts = new Map<string, number>()
  for (const label of labels) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
  const ordinals = new Map<string, number>()
  const result = new Map(rows.map((row, i) => {
    const label = labels[i]
    const ordinal = (ordinals.get(label) ?? 0) + 1
    ordinals.set(label, ordinal)
    return [row[0], {
      row,
      label: labelCounts.get(label) === 1 ? label : `${label} (section ${ordinal})`,
      search: streetSearchTerms(row[1]).join(' '),
    }]
  }))
  indexes.set(region.id, result)
  return result
}

const streetQuery = z.strictObject({
  search: z.string().trim().min(2).max(100),
  page: z.string().regex(/^[1-9]\d{0,3}$/).transform(Number).optional(),
})
export function searchStreets(region: Region, query: unknown) {
  const { search, page = 1 } = streetQuery.parse(query)
  const terms = streetSearchTerms(search)
  if (!terms.length) return { streets: [], nextPage: null }
  const phrase = terms.join(' ')
  const matches = [...index(region).values()].filter(item => terms.every(term => item.search.includes(term)))
  const rank = (name: string) => name === phrase ? 0 : name.startsWith(phrase) ? 1 : 2
  matches.sort((a, b) => rank(a.search) - rank(b.search) || a.label.localeCompare(b.label) || a.row[0].localeCompare(b.row[0]))
  const limit = 25
  const start = (page - 1) * limit
  return {
    streets: matches.slice(start, start + limit).map(({ row: [id, name], label }) => ({ id, name, label })),
    nextPage: start + limit < matches.length ? page + 1 : null,
  }
}

function buildStreet(row: StreetRow, lookup: Lookup) {
  const [id, name, signedEdges] = row
  if (!signedEdges.length) {
    const edge = lookup(id)
    return edge?.geometry.type === 'LineString' ? { road: edge, joins: [0, edge.geometry.coordinates.length - 1] } : undefined
  }
  const coordinates: Position[] = []
  const joins = [0]
  const edgeIds = signedEdges.map(edge => `tiger-${Math.abs(edge)}`)
  for (const [i, id] of edgeIds.entries()) {
    const geometry = lookup(id)?.geometry
    if (geometry?.type !== 'LineString') return undefined
    const points = signedEdges[i] < 0 ? [...geometry.coordinates].reverse() : geometry.coordinates
    const previous = coordinates.at(-1)
    if (previous && (previous[0] !== points[0][0] || previous[1] !== points[0][1])) return undefined
    coordinates.push(...(previous ? points.slice(1) : points))
    joins.push(coordinates.length - 1)
  }
  if (coordinates.length > 2000 || edgeIds.length > 256) return undefined
  const road: Road = { id, label: name, streetName: name, geometry: { type: 'LineString', coordinates }, edgeIds }
  return { road, joins }
}

export function streetReference(region: Region, id: string, lookup: Lookup) {
  const entry = index(region).get(id)
  return entry && buildStreet(entry.row, lookup)?.road
}

export function streetDetails(region: Region, id: string, lookup: Lookup) {
  const entry = index(region).get(id)
  if (!entry) return undefined
  const built = buildStreet(entry.row, lookup)
  if (!built || built.road.geometry.type !== 'LineString') return undefined
  const { road, joins } = built
  const fractions = fractionsAlongReference(road, measurementCRS(region))
  const coordinates = built.road.geometry.coordinates
  return {
    road,
    stops: entry.row[3].map(([offset, label]) => {
      const vertex = joins[offset]
      return { id: String(offset), label, coordinate: coordinates[vertex], fraction: fractions[vertex] }
    }),
  }
}
