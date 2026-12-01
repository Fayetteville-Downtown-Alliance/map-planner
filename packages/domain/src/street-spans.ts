import streets from './fayetteville-streets.json'
import type { Road } from './index'

type Position = [number, number]
type Junction = { id: string; label: string; point: Position; edges: Edge[] }
type Edge = { id: string; from: Junction; to: Junction; coordinates: Position[] }
type Step = { edge: Edge; end: Junction }
type Line = { type: 'LineString'; coordinates: Position[] }
type StreetSpan = { road: Road & { geometry: Line }; blocks: number; via: string[]; blockIds: string[] }

function samePoint(a: Position, b: Position) {
  return a[0] === b[0] && a[1] === b[1]
}

function joinLines(lines: Position[][]) {
  const points: Position[] = []
  for (const line of lines) {
    const last = points.at(-1)
    points.push(...(last && samePoint(last, line[0]) ? line.slice(1) : line))
  }
  return points
}

// Exact shared vertices join blocks on one street. A sub-decimetre seam at
// the same named junction (Ray Ave in this snapshot) also counts as a join.
const catalog = new Map<string, Map<string, Junction>>()
const streetByJunction = new Map<string, string>()
for (const block of streets.blocks) {
  const nodes = catalog.get(block.street) ?? new Map<string, Junction>()
  catalog.set(block.street, nodes)
  function junction(point: Position, side: string, label: string): Junction {
    const key = point.join(',')
    const existing = nodes.get(key) ?? [...nodes.values()].find(node => node.label === label &&
      Math.hypot((node.point[0] - point[0]) * Math.cos(point[1] * Math.PI / 180), node.point[1] - point[1]) * 111_320 < 0.1)
    if (existing) return existing
    const node = { id: `${block.id}-${side}`, label, point, edges: [] }
    nodes.set(key, node)
    streetByJunction.set(node.id, block.street)
    return node
  }
  const coordinates = block.coordinates as Position[]
  const from = junction(coordinates[0], 'from', block.from)
  const to = junction(coordinates.at(-1)!, 'to', block.to)
  const edge = { id: block.id, from, to, coordinates }
  from.edges.push(edge)
  to.edges.push(edge)
}

export const fayettevilleStreetNames = [...catalog.keys()].sort((a, b) => a.localeCompare(b))
const otherEnd = (edge: Edge, node: Junction) => edge.from === node ? edge.to : edge.from

export function streetIntersections(street: string) {
  const nodes = [...(catalog.get(street)?.values() ?? [])]
  return nodes.map(node => ({
    id: node.id,
    label: nodes.some(other => other !== node && other.label === node.label)
      ? `${node.label} (toward ${otherEnd(node.edges[0], node).label})`
      : node.label,
  })).sort((a, b) => a.label.localeCompare(b.label))
}

export function streetSpans(street: string, fromId: string, toId: string): StreetSpan[] {
  if (fromId === toId) return []
  const nodes = [...(catalog.get(street)?.values() ?? [])]
  const from = nodes.find(node => node.id === fromId)
  const to = nodes.find(node => node.id === toId)
  if (!from || !to) return []

  // The pinned catalog has chains and simple loops within a street. Walk at
  // most one path per outgoing edge without searching a general road network.
  const paths: Step[][] = []
  if (from.edges.length > 2) return []
  for (const first of from.edges) {
    const path: Step[] = []
    const seen = new Set([from])
    let node = from
    let edge: Edge | undefined = first
    while (edge) {
      const end = otherEnd(edge, node)
      if (seen.has(end)) break
      path.push({ edge, end })
      if (end === to) {
        paths.push(path)
        break
      }
      if (end.edges.length > 2) break
      seen.add(end)
      node = end
      edge = end.edges.find(next => next !== edge)
    }
  }

  return paths.map(path => {
    const first = path[0].edge
    const id = path.length === 1 && first.from === from
      ? first.id
      : `span_${from.id}_${to.id}_${first.id}`
    const coordinates = joinLines(path.map(({ edge, end }) =>
      edge.to === end ? edge.coordinates : [...edge.coordinates].reverse()))
    return {
      road: {
        id,
        label: `${street} · ${from.label} to ${to.label}`,
        streetName: street,
        geometry: { type: 'LineString', coordinates },
      },
      blocks: path.length,
      blockIds: path.map(step => step.edge.id),
      via: path.slice(0, -1).map(step => step.end.label),
    }
  })
}

/** Reconstruct directed stretches on the same pinned catalog on both client and server. */
export function fayettevilleStreetSpan(id: string): Road | undefined {
  const match = /^span_(city-\d+-(?:from|to))_(city-\d+-(?:from|to))_city-\d+$/.exec(id)
  if (!match) return
  const [, from, to] = match
  const street = streetByJunction.get(from)
  if (street) return streetSpans(street, from, to).find(span => span.road.id === id)?.road
}

// These two joins are reviewed against the pinned Fayetteville catalog. Keep
// their City names and geometry distinct from routing through other streets.
const reviewedContinuations = [
  {
    id: 'market-square', at: 'Market Square',
    ends: ['city-2772-from', 'city-7894-from'],
    ring: ['city-58-to', 'city-59-to'],
  },
  { id: 'russell', at: 'Gillespie St', ends: ['city-3709-from', 'city-1938-from'] },
] as const

function singleSpan(street: string, from: string, to: string) {
  const spans = streetSpans(street, from, to)
  return spans.length === 1 ? spans[0] : undefined
}

export function streetContinuations(street: string, from: string) {
  return reviewedContinuations.flatMap(link => {
    const [start, finish] = streetByJunction.get(link.ends[0]) === street
      ? link.ends : [...link.ends].reverse()
    if (streetByJunction.get(start) !== street || !singleSpan(street, from, start)) return []
    const destination = streetByJunction.get(finish)!
    const endpoints = streetIntersections(destination).filter(end => singleSpan(destination, finish, end.id))
    return endpoints.length ? [{ id: link.id, at: link.at, destination, endpoints }] : []
  })
}

type ContinuationSpan = { road: Road; blocks: number; choice: string }
export function continuationSpans(id: string, from: string, to: string): ContinuationSpan[] {
  const link = reviewedContinuations.find(candidate => candidate.id === id)
  const startStreet = streetByJunction.get(from)
  const endStreet = streetByJunction.get(to)
  if (!link || !startStreet || !endStreet) return []
  const { at } = link
  const forward = streetByJunction.get(link.ends[0]) === startStreet
  const [start, finish] = forward ? link.ends : [...link.ends].reverse()
  if (streetByJunction.get(start) !== startStreet || streetByJunction.get(finish) !== endStreet) return []

  const approach = singleSpan(startStreet, from, start)
  const exit = singleSpan(endStreet, finish, to)
  if (!approach || !exit) return []
  const beginning = approach.road.geometry.coordinates
  const ending = exit.road.geometry.coordinates
  const fromName = streetIntersections(startStreet).find(end => end.id === from)!.label
  const toName = streetIntersections(endStreet).find(end => end.id === to)!.label

  function choice(coverage: string, label: string, geometry: Road['geometry'], blockIds: string[], suffix: string = at): ContinuationSpan {
    return {
      road: {
        id: `corr_${id}_${from}_${to}_${coverage}`,
        label: `${startStreet} at ${fromName} to ${endStreet} at ${toName} · ${suffix}`,
        geometry,
        blockIds,
      },
      blocks: blockIds.length,
      choice: label,
    }
  }
  if (!('ring' in link)) {
    if (!samePoint(beginning.at(-1)!, ending[0])) return []
    return [choice('direct', link.at, { type: 'LineString', coordinates: joinLines([beginning, ending]) }, [...approach.blockIds, ...exit.blockIds])]
  }

  const [inlet, outlet] = forward ? link.ring : [...link.ring].reverse()
  const arcs = streetSpans('Market Sq', inlet, outlet)
  const green = arcs.find(arc => arc.via.includes('Green St'))
  const gillespie = arcs.find(arc => arc.via.includes('Gillespie St'))
  if (!green || !gillespie || !arcs.every(arc => samePoint(beginning.at(-1)!, arc.road.geometry.coordinates[0]) &&
    samePoint(arc.road.geometry.coordinates.at(-1)!, ending[0]))) return []
  const ring = joinLines([green.road.geometry.coordinates, [...gillespie.road.geometry.coordinates].reverse()])
  return [
    ...([['green', 'Green St side', green], ['gillespie', 'Gillespie St side', gillespie]] as const).map(([key, label, arc]) =>
      choice(key, label, { type: 'LineString', coordinates: joinLines([beginning, arc.road.geometry.coordinates, ending]) },
        [...approach.blockIds, ...arc.blockIds, ...exit.blockIds], `Market Square via ${label}`)),
    choice('roundabout', 'Entire roundabout and both approaches', { type: 'MultiLineString', coordinates: [beginning, ring, ending] },
      [...approach.blockIds, ...green.blockIds, ...[...gillespie.blockIds].reverse(), ...exit.blockIds], 'entire Market Square roundabout'),
    choice('approaches', 'Both approaches only', { type: 'MultiLineString', coordinates: [beginning, ending] },
      [...approach.blockIds, ...exit.blockIds], 'approaches only'),
  ]
}

export function fayettevilleContinuationSpan(id: string): Road | undefined {
  const match = /^corr_(market-square|russell)_(city-\d+-(?:from|to))_(city-\d+-(?:from|to))_(?:direct|green|gillespie|roundabout|approaches)$/.exec(id)
  if (!match) return
  const [, continuation, from, to] = match
  return continuationSpans(continuation, from, to).find(span => span.road.id === id)?.road
}
