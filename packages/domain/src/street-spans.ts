import streets from './fayetteville-streets.json'
import type { Road } from './index'

type Position = [number, number]
type Junction = { id: string; label: string; edges: Edge[] }
type Edge = { id: string; from: Junction; to: Junction; coordinates: Position[] }
type Step = { edge: Edge; end: Junction }
type StreetSpan = { road: Road; blocks: number; via: string[] }

// Use exact shared City vertices within one street. Separate pieces of the same
// street may have the same cross-street label without sharing a junction.
const catalog = new Map<string, Map<string, Junction>>()
const streetByJunction = new Map<string, string>()
for (const block of streets.blocks) {
  const nodes = catalog.get(block.street) ?? new Map<string, Junction>()
  catalog.set(block.street, nodes)
  function junction(point: number[], side: string, label: string): Junction {
    const key = point.join(',')
    const existing = nodes.get(key)
    if (existing) return existing
    const node = { id: `${block.id}-${side}`, label, edges: [] }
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

  const paths: Step[][] = []
  const seen = new Set([from])
  const steps: Step[] = []
  function walk(node: Junction) {
    if (node === to) {
      paths.push([...steps])
      return
    }
    for (const edge of node.edges) {
      const end = otherEnd(edge, node)
      if (seen.has(end)) continue
      seen.add(end)
      steps.push({ edge, end })
      walk(end)
      steps.pop()
      seen.delete(end)
    }
  }
  walk(from)

  return paths.filter(path => paths.filter(other => other[0].edge === path[0].edge).length === 1).map(path => {
    const first = path[0].edge
    const id = path.length === 1 && first.from === from
      ? first.id
      : `span_${from.id}_${to.id}_${first.id}`
    const coordinates = path.flatMap(({ edge, end }, index) => {
      const ordered = edge.to === end ? edge.coordinates : [...edge.coordinates].reverse()
      return index === 0 ? ordered : ordered.slice(1)
    })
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
