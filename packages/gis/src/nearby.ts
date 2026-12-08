/**
 * Read-only, bounded lookups against two public ArcGIS layers for the planner's private "Nearby" panel.
 * Contract only: the implementation is owned by the gis worker (see docs/planning/13-nearby-context.md).
 * Plain TypeScript types mirror `nearbyResultSchema` in @map-planner/domain; the API validates the result with it.
 */
export const nearbySources = [
  { id: 'fayetteville-trc', name: 'City of Fayetteville Technical Review Committee cases',
    url: 'https://services.arcgis.com/j3zNT485kmwrBtMJ/arcgis/rest/services/Map/FeatureServer/0' },
  { id: 'cumberland-permits', name: 'Cumberland County EnerGov permits',
    url: 'https://gis.co.cumberland.nc.us/server/rest/services/Planning/Permits/MapServer/1' },
] as const
export type NearbySourceId = typeof nearbySources[number]['id']

export type NearbyLookup = { lon: number; lat: number; radiusM: number; today: string
  windows: { reviewsFrom: string; reviewsTo: string; permitsFrom: string; permitsTo: string } }
export type NearbyItemRecord = {
  id: string; kind: 'development-review' | 'building-permit' | 'event-permit'; sourceId: NearbySourceId
  reference: string; title: string; address: string; detail: string
  date: string | null; dateLabel: 'Review meeting' | 'Applied' | 'Issued'; status: string | null
  lon: number; lat: number; distanceM: number
}
export type NearbySourceRecord = { sourceId: NearbySourceId; name: string; url: string; retrievedAt: string
  newestRecord: string | null; stale: boolean; error?: string; rights: 'unreviewed' }
export type NearbyLookupResult = { items: NearbyItemRecord[]; sources: NearbySourceRecord[] }

/**
 * Query both sources around a point. Each source fails independently: a failed source returns no items and an
 * `error` on its status. Never throws for a source failure.
 */
export async function lookupNearby(_lookup: NearbyLookup, _fetcher: typeof fetch = fetch): Promise<NearbyLookupResult> {
  throw new Error('lookupNearby is not implemented yet.')
}

/** A fetch stand-in that answers both sources from synthetic fixtures, for tests and the local browser suite. */
export function nearbyFixtureFetcher(): typeof fetch {
  throw new Error('nearbyFixtureFetcher is not implemented yet.')
}
