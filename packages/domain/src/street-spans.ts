import streets from './fayetteville-streets.json'
import type { Road } from './index'

type Position = [number, number]
type Junction = { id: string; label: string; point: Position; edges: Edge[] }
type Edge = { id: string; from: Junction; to: Junction; coordinates: Position[] }
type Step = { edge: Edge; end: Junction }
type StreetSpan = { road: Road; blocks: number; via: string[] }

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
    const coordinates: Position[] = []
    for (const { edge, end } of path) {
      const ordered = edge.to === end ? edge.coordinates : [...edge.coordinates].reverse()
      const last = coordinates.at(-1)
      const sharedPoint = last && last[0] === ordered[0][0] && last[1] === ordered[0][1]
      coordinates.push(...(sharedPoint ? ordered.slice(1) : ordered))
    }
    return {
      road: {
        id,
        label: `${street} · ${from.label} to ${to.label}`,
        streetName: street,
        geometry: { type: 'LineString', coordinates },
      },
      blocks: path.length,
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
