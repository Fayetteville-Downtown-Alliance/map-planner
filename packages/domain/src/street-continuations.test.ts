import { expect, test } from 'vitest'
import {
  anchorFor, continuationSpans, fayettevilleRegionId, referenceRoadFor, regions, roadsFor,
  streetContinuations, validateReference, type Restriction,
} from './index'

const region = regions.find(candidate => candidate.id === fayettevilleRegionId)!
const hay = 'city-2769-from'
const person = 'city-4836-from'
const approaches = ['city-2770', 'city-2771', 'city-2772', 'city-7894']

test('keeps each Market Square coverage choice tied to its exact City blocks in both directions', () => {
  const options = continuationSpans('market-square', hay, person)
  expect(options.map(option => [option.choice, option.road.blockIds])).toEqual([
    ['Green St side', [...approaches.slice(0, -1), 'city-58', 'city-59', 'city-7894']],
    ['Gillespie St side', [...approaches.slice(0, -1), 'city-61', 'city-62', 'city-7894']],
    ['Entire roundabout and both approaches', [...approaches.slice(0, -1), 'city-58', 'city-59', 'city-62', 'city-61', 'city-7894']],
    ['Both approaches only', approaches],
  ])

  const roadsById = new Map(roadsFor(region).map(road => [road.id, road]))
  const [green, gillespie, entire, only] = options.map(option => option.road)
  if (green.geometry.type !== 'LineString' || gillespie.geometry.type !== 'LineString' ||
    entire.geometry.type !== 'MultiLineString' || only.geometry.type !== 'MultiLineString') throw new Error('Unexpected coverage geometry')
  expect(only.geometry.coordinates[0].at(-1)).toEqual([-78.8784927, 35.0526362])
  expect(only.geometry.coordinates[1][0]).toEqual([-78.8780763, 35.0524994])
  expect(entire.geometry.coordinates).toHaveLength(3)
  expect(entire.geometry.coordinates[1][0]).toEqual(entire.geometry.coordinates[1].at(-1))
  expect(green.geometry.coordinates).toContainEqual(roadsById.get('city-58')!.geometry.coordinates[0])
  expect(green.geometry.coordinates).not.toContainEqual(roadsById.get('city-61')!.geometry.coordinates.at(-1))
  expect(gillespie.geometry.coordinates).not.toContainEqual(roadsById.get('city-58')!.geometry.coordinates[0])

  const reversed = continuationSpans('market-square', person, hay)
  for (const [index, route] of reversed.slice(0, 2).entries()) {
    expect(route.road.blockIds).toEqual([...options[index].road.blockIds!].reverse())
    expect(route.road.geometry.coordinates).toEqual([...options[index].road.geometry.coordinates].reverse())
  }
  expect(reversed[2].road.blockIds).toEqual(['city-7894', 'city-59', 'city-58', 'city-61', 'city-62', 'city-2772', 'city-2771', 'city-2770'])
  expect(reversed[3].road.blockIds).toEqual([...approaches].reverse())
  expect(reversed[3].road.geometry.coordinates).toEqual([...only.geometry.coordinates]
    .reverse().map(part => [...part].reverse()))
  expect(streetContinuations('Person St', person)[0].destination).toBe('Hay St')
})

test('offers a direct reviewed Russell Street continuation and rejects arbitrary street pairs', () => {
  const from = 'city-5195-to'
  const to = 'city-1936-from'
  expect(streetContinuations('W Russell St', from)[0]).toMatchObject({ id: 'russell', destination: 'E Russell St', at: 'Gillespie St' })
  const routes = continuationSpans('russell', from, to)
  expect(routes).toHaveLength(1)
  expect(routes[0].road).toMatchObject({ geometry: { type: 'LineString' }, blockIds: ['city-5195', 'city-3709', 'city-1938'] })
  expect(continuationSpans('market-square', hay, to)).toEqual([])
  expect(continuationSpans('russell', from, person)).toEqual([])
  expect(streetContinuations('Hay St', from)).toEqual([])
})

test('reconstructs coverage and rejects tampered blocks, geometry, bounds and directions', () => {
  const [green, gillespie, , approachesOnly] = continuationSpans('market-square', hay, person)
  const { road } = green
  expect(referenceRoadFor(region, road.id)).toEqual(road)
  expect(referenceRoadFor(regions[0], road.id)).toBeUndefined()
  const entry = { direction: 'both', referenceId: road.id, reference: anchorFor(region, road), geometry: road.geometry } as Restriction
  expect(() => validateReference(entry, region)).not.toThrow()
  expect(() => validateReference({ ...entry, reference: undefined }, region)).toThrow(/Source blocks/)
  expect(() => validateReference({ ...entry, reference: anchorFor(region, { ...road, blockIds: gillespie.road.blockIds }) }, region)).toThrow(/Source blocks/)
  expect(() => validateReference({ ...entry, geometry: gillespie.road.geometry }, region)).toThrow(/Geometry does not match/)
  const multi = { ...entry, geometry: approachesOnly.road.geometry, referenceId: approachesOnly.road.id, reference: anchorFor(region, approachesOnly.road) }
  expect(() => validateReference(multi, region)).not.toThrow()
  expect(() => validateReference({ ...multi, direction: 'from_to' }, region)).toThrow(/both directions/)
  expect(() => validateReference({ ...multi, reference: anchorFor(region, approachesOnly.road, 0, .5) }, region)).toThrow(/full reviewed limits/)
  expect(() => validateReference({ ...multi, referenceId: '', reference: undefined }, region)).toThrow(/reviewed City route/)
})
