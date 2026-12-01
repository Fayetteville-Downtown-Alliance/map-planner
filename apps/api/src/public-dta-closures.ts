import { fayettevilleRegionId, publicEvents, type EventRecord, type PublicEvent } from '@map-planner/domain'
import { closureDayGroups, overlappingEvents, publicClosureOverview } from './public-closure-range'

const metadata = {
  api_version: 'dta-preview-1',
  mode: 'synthetic',
  timezone: 'America/New_York',
  publisher: 'Map Planner preview',
  scope: 'Synthetic Eastern workspace publications only. Parking inventory is unavailable.',
} as const

type DayGroup = { date: string; events: PublicEvent[] }

function dtaItems(events: PublicEvent[]) {
  return events.map(event => ({
    id: event.id,
    title: event.title,
    published_at: event.publishedAt,
    entries: event.entries.map(entry => ({
      id: entry.id,
      location_type: 'custom' as const,
      reference_id: entry.referenceId,
      street: entry.label,
      from_street: '',
      to_street: '',
      impact: entry.impact,
      direction: entry.direction,
      status: entry.status,
      // Published local wall clocks; the zone is the top-level `timezone`.
      starts_at: entry.startsAt,
      ends_at: entry.endsAt,
      parking_starts_at: entry.parkingStartsAt,
      setup_starts_at: '',
      setup_ends_at: '',
      access_notes: '',
      source_url: entry.sourceUrl,
    })),
    parking_impacts: [],
  }))
}

const dtaDay = (group: DayGroup) => ({ date: group.date, items: dtaItems(group.events) })

export function publicDtaClosureResponse(events: EventRecord[], from: string, to: string, format: 'json' | 'geojson', singleDay: boolean) {
  const eastern = events.filter(event => event.regionId === 'demo-east' || event.regionId === fayettevilleRegionId)
  if (format === 'geojson') {
    const overlapping = overlappingEvents(publicEvents(eastern), from, to)
    return {
      type: 'FeatureCollection' as const,
      metadata: { ...metadata, from, to },
      features: overlapping.flatMap(event => event.entries.flatMap(entry => {
        const geometries = entry.geometry?.type === 'MultiLineString'
          ? entry.geometry.coordinates.map(coordinates => ({ type: 'LineString' as const, coordinates }))
          : [entry.geometry]
        return geometries.map((geometry, part) => ({
          type: 'Feature' as const,
          id: `${event.id}:${entry.id}${geometries.length > 1 ? `:part-${part + 1}` : ''}`,
          geometry,
          properties: {
            event_id: event.id,
            closure_id: entry.id,
            title: event.title,
            published_at: event.publishedAt,
            street: entry.label,
            from_street: '',
            to_street: '',
            status: entry.status,
            impact: entry.impact,
            direction: entry.direction,
            starts_at: entry.startsAtUtc,
            ends_at: entry.endsAtUtc,
            parking_starts_at: entry.parkingStartsAtUtc,
            local_starts_at: entry.startsAt,
            local_ends_at: entry.endsAt,
            local_parking_starts_at: entry.parkingStartsAt,
            timezone: event.timeZone,
            geometry_status: !entry.geometry ? 'unmapped'
              : event.regionId === fayettevilleRegionId && entry.referenceId ? 'city_reference' : 'synthetic',
            source_url: entry.sourceUrl || null,
            parking_impacts: [],
          },
        }))
      })),
    }
  }

  if (singleDay) {
    const overview = publicClosureOverview(eastern, from)
    return {
      success: true as const,
      ...metadata,
      data: {
        date: overview.date,
        items: dtaItems(overview.events),
        upcoming: overview.upcoming.map(dtaDay),
      },
    }
  }

  return {
    success: true as const,
    ...metadata,
    data: { from, to, days: closureDayGroups(publicEvents(eastern), from, to).map(dtaDay) },
  }
}
