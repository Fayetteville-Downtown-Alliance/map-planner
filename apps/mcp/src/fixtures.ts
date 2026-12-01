import { anchorFor, fayettevilleRegionId, fayettevilleStarterRoadId, regions, roadsFor, type EventRecord, type Plan, type Restriction, type VendorPlacement } from '@map-planner/domain'

// Local synthetic fixture for the read-only MCP sandbox.
// Real City street geometry comes from the pinned snapshot; everything else is invented.
const region = regions.find(r => r.id === fayettevilleRegionId)
if (!region) throw new Error('Fayetteville region is missing from the domain package.')
const road = roadsFor(region).find(r => r.id === fayettevilleStarterRoadId)
if (!road || road.geometry.type !== 'LineString') throw new Error(`Fixture road ${fayettevilleStarterRoadId} must be a mapped line.`)
const pointCoordinates = road.geometry.coordinates[0]

const base = { sourceUrl: '', detour: '', direction: 'both' as const, status: 'planned' as const }
const day = '2030-06-15'

const mappedLine = (label: string, accessNotes: string): Restriction => ({
  ...base, id: 'hay-st-line', label, referenceId: road.id, geometry: road.geometry,
  reference: anchorFor(region, road), impact: 'full',
  startsAt: `${day}T09:00`, endsAt: `${day}T12:00`, parkingStartsAt: '', accessNotes,
})
const mappedParking: Restriction = {
  ...base, id: 'hay-st-parking-point', label: 'Hay St parking restriction point', referenceId: '',
  geometry: { type: 'Point', coordinates: pointCoordinates }, impact: 'parking',
  startsAt: `${day}T09:00`, endsAt: `${day}T12:00`, parkingStartsAt: '2030-06-14T20:00',
  accessNotes: 'PRIVATE-FIXTURE parking access note',
}
const writtenOnly: Restriction = {
  ...base, id: 'written-only-limits', label: 'Written-only limits near Hay St', referenceId: '', geometry: null, impact: 'lane',
  startsAt: `${day}T09:00`, endsAt: `${day}T12:00`, parkingStartsAt: '',
  accessNotes: 'PRIVATE-FIXTURE written-only access note',
}

const publishedPlan: Plan = {
  version: 1, noRoadClosuresConfirmed: false, notes: 'PRIVATE-FIXTURE published plan notes',
  entries: [mappedLine('Hay St practice restriction', 'PRIVATE-FIXTURE line access note'), mappedParking, writtenOnly],
}
// The persisted draft intentionally differs from the publication.
const draftPlan: Plan = {
  version: 1, noRoadClosuresConfirmed: false, notes: 'PRIVATE-FIXTURE draft-only plan notes',
  entries: [mappedLine('Unpublished edit', 'PRIVATE-FIXTURE draft-only line access note'), mappedParking, writtenOnly],
}

const privateEvent = (id: string, title: string, date: string, revision: number, label: string): EventRecord => ({
  id, title, date, regionId: fayettevilleRegionId, organizationId: 'sandbox', revision, publication: null,
  plan: {
    version: 1, noRoadClosuresConfirmed: false, notes: `PRIVATE-FIXTURE ${label} notes`,
    entries: [{ ...mappedLine(`PRIVATE-FIXTURE ${label}`, `PRIVATE-FIXTURE ${label} access note`), id: `${id}-line`, startsAt: `${date}T09:00`, endsAt: `${date}T12:00` }],
  },
})

const practiceBooth: VendorPlacement = {
  kind: 'vendor', id: 'booth-01', label: 'Booth 01', location: 'Hay St near Market Square', side: 'north',
  geometry: { type: 'Point', coordinates: [pointCoordinates[0], pointCoordinates[1] + .00006] },
  pinSource: 'operator', startsAt: `${day}T08:00`, endsAt: `${day}T12:00`,
}

export const fixtureEvents: EventRecord[] = [
  {
    id: 'fixture-june', title: 'Fixture June practice', date: day, regionId: fayettevilleRegionId,
    organizationId: 'sandbox', revision: 2, plan: { ...draftPlan, version: 2, placements: [{ ...practiceBooth, label: 'PRIVATE-FIXTURE unsaved booth label' }] },
    publication: { version: 1, publishedAt: '2030-06-01T12:00:00Z',
      plan: { ...publishedPlan, version: 2, placements: [practiceBooth] }, includeVendorLocations: true },
  },
  privateEvent('fixture-unpublished', 'Fixture unpublished event', '2030-06-16', 1, 'unpublished label'),
  privateEvent('fixture-withdrawn', 'Fixture withdrawn event', '2030-06-17', 3, 'withdrawn label'),
]
