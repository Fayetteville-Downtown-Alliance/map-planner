import { z } from 'zod'

/**
 * "Nearby" context for planners: development reviews and permits around an event, read from public City and
 * County GIS layers. It is private planning context: never stored in plans, never published, never in closure feeds.
 */
export const nearbyKinds = ['development-review', 'building-permit', 'event-permit'] as const
export type NearbyKind = typeof nearbyKinds[number]
export const nearbySourceIds = ['fayetteville-trc', 'cumberland-permits'] as const
export type NearbySourceId = typeof nearbySourceIds[number]
/** Regions whose events may query the Fayetteville and Cumberland County sources. */
export const nearbyRegionIds = ['fayetteville', 'fayetteville-city', 'cumberland-county'] as const
/** Cumberland County, NC, with a margin. Queries outside it are refused before any request. */
export const nearbyBounds = { west: -79.15, south: 34.83, east: -78.49, north: 35.3 } as const
export const nearbyRadiusOptions = [150, 300, 600] as const
export const nearbyMaxRadiusM = 800
/** A source whose newest record is older than this is flagged stale. */
export const nearbyStaleAfterDays = 30

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
export const nearbyQuerySchema = z.object({
  lon: z.coerce.number().min(nearbyBounds.west).max(nearbyBounds.east),
  lat: z.coerce.number().min(nearbyBounds.south).max(nearbyBounds.north),
  radius: z.coerce.number().int().min(50).max(nearbyMaxRadiusM).default(300),
  /** The event date; the windows below are derived from it. */
  date: day,
}).strict()
export type NearbyQuery = z.infer<typeof nearbyQuerySchema>

/** What an event permit is for, from the County's permit type and work class. */
export const nearbyPermitClasses = ['special-event', 'tents', 'fireworks', 'temporary-power'] as const
export type NearbyPermitClass = typeof nearbyPermitClasses[number]

export const nearbyItemSchema = z.object({
  /** `${sourceId}:${source record key}`, stable across refreshes. */
  id: z.string().max(120),
  kind: z.enum(nearbyKinds),
  sourceId: z.enum(nearbySourceIds),
  /** Case or permit number as published by the source. */
  reference: z.string().max(60),
  title: z.string().max(160),
  address: z.string().max(160),
  /** Plain facts only, such as "Commercial · Preliminary review · 4 units". */
  detail: z.string().max(200),
  date: day.nullable(),
  dateLabel: z.enum(['Review meeting', 'Applied', 'Issued']),
  status: z.string().max(60).nullable(),
  /** Set on event permits only. */
  permitClass: z.enum(nearbyPermitClasses).optional(),
  lon: z.number(), lat: z.number(),
  distanceM: z.number().nonnegative(),
}).strict()
export type NearbyItem = z.infer<typeof nearbyItemSchema>

export const nearbySourceStatusSchema = z.object({
  sourceId: z.enum(nearbySourceIds),
  name: z.string(),
  url: z.string().url(),
  /** When this service last tried the source; with `error` set, the read failed at this time. */
  retrievedAt: z.iso.datetime(),
  /** Newest record date in the whole source, used to judge freshness. */
  newestRecord: day.nullable(),
  stale: z.boolean(),
  /** Set when the source could not be read; the other source's items are still returned. */
  error: z.string().max(200).optional(),
  /** Public City and County records (owner confirmed 2026-12-09); still private planner context, never published. */
  rights: z.literal('public-record'),
}).strict()
export type NearbySourceStatus = z.infer<typeof nearbySourceStatusSchema>

export const nearbyResultSchema = z.object({
  center: z.object({ lon: z.number(), lat: z.number() }).strict(),
  radiusM: z.number(),
  /** Review meetings from `reviewsFrom` to `reviewsTo`; permits applied from `permitsFrom` to `permitsTo`. */
  windows: z.object({ reviewsFrom: day, reviewsTo: day, permitsFrom: day, permitsTo: day }).strict(),
  items: z.array(nearbyItemSchema).max(150),
  sources: z.array(nearbySourceStatusSchema),
}).strict()
export type NearbyResult = z.infer<typeof nearbyResultSchema>

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10)
}
/** Reviews: 18 months before the event to 6 months after. Permits: applied in the year before the event, or up to 30 days after. */
export function nearbyWindows(date: string): NearbyResult['windows'] {
  return { reviewsFrom: addDays(date, -548), reviewsTo: addDays(date, 183), permitsFrom: addDays(date, -365), permitsTo: addDays(date, 30) }
}
/** Great-circle distance in metres. */
export function distanceMeters([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const rad = Math.PI / 180, dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(a)))
}
export function isStale(newestRecord: string | null, today: string): boolean {
  return !newestRecord || newestRecord < addDays(today, -nearbyStaleAfterDays)
}
