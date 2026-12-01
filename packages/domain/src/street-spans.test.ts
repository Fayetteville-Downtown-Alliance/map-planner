import { expect, test } from 'vitest'
import { anchorFor, clippedGeometry, fayettevilleRegionId, referenceRoadFor, regions, roadsFor, streetIntersections, streetSpans, validateReference, type Restriction } from './index'

const region = regions.find(region => region.id === fayettevilleRegionId)!

function endpoint(street: string, label: string) {
  return streetIntersections(street).find(end => end.label === label)!.id
}

test('resolves a seven-block Hay Street selection with canonical geometry and direction', () => {
  const market = endpoint('Hay St', 'Market Sq')
  const franklin = endpoint('Hay St', 'Franklin St / Hale St')
  const [span] = streetSpans('Hay St', market, franklin)
  const [reverse] = streetSpans('Hay St', franklin, market)
  const sourceBlocks = roadsFor(region).flatMap(road =>
    road.streetName === 'Hay St' && road.geometry.type === 'LineString' ? [road.geometry.coordinates] : []).reverse()
  expect(span.blocks).toBe(7)
  expect(span.road.geometry.coordinates).toEqual(sourceBlocks.flatMap((block, index) =>
    index ? block.slice(1) : block))
  expect(reverse.road.geometry.coordinates).toEqual([...span.road.geometry.coordinates].reverse())
  expect(referenceRoadFor(region, span.road.id)).toEqual(span.road)
  expect(referenceRoadFor(regions[0], span.road.id)).toBeUndefined()
  expect(referenceRoadFor(region, span.road.id.replace(/city-2772$/, 'city-2771'))).toBeUndefined()

  const reference = anchorFor(region, span.road, 0.1, 0.9)
  const entry = { referenceId: span.road.id, reference, geometry: clippedGeometry(span.road, reference) } as Restriction
  expect(() => validateReference(entry, region)).not.toThrow()
  entry.geometry = reverse.road.geometry
  expect(() => validateReference(entry, region)).toThrow(/does not match/)
})

test('offers both sides of Market Square and preserves original single-block IDs', () => {
  const hay = endpoint('Market Sq', 'Hay St')
  const green = endpoint('Market Sq', 'Green St')
  const options = streetSpans('Market Sq', green, hay)
  expect(options.map(option => option.blocks).sort()).toEqual([1, 3])
  expect(options.find(option => option.blocks === 1)?.road.id).toBe('city-58')
  expect(options.every(option => referenceRoadFor(region, option.road.id)?.geometry.type === 'LineString')).toBe(true)
  expect(streetSpans('Market Sq', hay, endpoint('Hay St', 'Market Sq'))).toEqual([])
})

test('separates disconnected Ray Avenue sections with duplicate cross-street names', () => {
  const ends = streetIntersections('Ray Ave')
  expect(ends.filter(end => end.label.startsWith('Hay St / Old St')).map(end => end.label)).toEqual([
    'Hay St / Old St (toward Maiden Ln)',
    'Hay St / Old St (toward Pennmark Pl)',
  ])
  expect(streetSpans('Ray Ave', endpoint('Ray Ave', 'Moore St'), endpoint('Ray Ave', 'W Russell St'))).toEqual([])
})
