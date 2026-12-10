/**
 * Read-only, bounded lookups against two public ArcGIS layers for the planner's private "Nearby" panel
 * (docs/planning/13-nearby-context.md). Upstream strings are data: they are trimmed and capped, never treated as HTML.
 * Plain TypeScript types mirror `nearbyResultSchema` in @map-planner/domain; the API validates the result with it.
 */
import { distanceMeters, isStale, nearbyBounds, nearbyMaxRadiusM, type NearbyPermitClass } from '@map-planner/domain'
import { syntheticNearbyFetcher } from './nearby-fixtures'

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
  permitClass?: NearbyPermitClass
  date: string | null; dateLabel: 'Review meeting' | 'Applied' | 'Issued'; status: string | null
  lon: number; lat: number; distanceM: number
}
export type NearbySourceRecord = { sourceId: NearbySourceId; name: string; url: string; retrievedAt: string
  newestRecord: string | null; stale: boolean; error?: string; rights: 'public-record' }
export type NearbyLookupResult = { items: NearbyItemRecord[]; sources: NearbySourceRecord[] }

/** Requested `outFields`, per source. Never `*`, never engineer, PIN, inspector or description fields. */
export const nearbyOutFields: Record<NearbySourceId, readonly string[]> = {
  'fayetteville-trc': ['OBJECTID', 'USER_Case__', 'USER_Name_of_Development', 'USER_Location', 'USER_Use', 'USER_Type_of_Review', 'USER_Units', 'USER_TRC_Date', 'USER_Status'],
  'cumberland-permits': ['OBJECTID', 'PERMITNUMBER', 'STATUS', 'TYPE', 'WORK_CLASS', 'JURISDICTION', 'FULLADD', 'APPLYDATE', 'ISSUEDATE'],
}
const newestField: Record<NearbySourceId, string> = { 'fayetteville-trc': 'USER_Pre_Application_Received', 'cumberland-permits': 'APPLYDATE' }
export const eventFireWorkClasses = ['Special Event/Exhibit/Trade Show', 'Temporary Membrane Structures/Tents', 'Fireworks/Explosives'] as const
const maxItems = 150, slackM = 25, freshnessTtlMs = 3_600_000, responseLimit = 1_048_576

/** Reads a response body as JSON, refusing more than `limit` bytes while reading (no reliance on Content-Length). */
export async function readCappedJson(response: Response, label = 'Source response', limit = responseLimit): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error(`${label} is missing.`)
  let bytes = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > limit) throw new Error(`${label} exceeded the ${limit === responseLimit ? '1 MiB' : `${limit} byte`} limit.`)
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  const joined = new Uint8Array(bytes)
  let offset = 0
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length }
  return JSON.parse(new TextDecoder().decode(joined))
}

/** Fixed, generic per-source error strings. Upstream text is never forwarded. */
const failures = { timeout: 'The source did not answer in time.', refused: 'The source answered in an unexpected way.', unavailable: 'The source could not be read.' } as const
class NearbySourceError extends Error { constructor(readonly reason: keyof typeof failures) { super(failures[reason]) } }
const failureText = (e: unknown) => e instanceof NearbySourceError ? e.message
  : e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError') ? failures.timeout : failures.unavailable

async function queryJson(url: string, fetcher: typeof fetch): Promise<Record<string, unknown>> {
  const response = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' } })
  if (!response.ok || response.status >= 300) { await response.body?.cancel().catch(() => {}); throw new NearbySourceError(response.status >= 300 && response.status < 400 ? 'refused' : 'unavailable') }
  let raw: unknown
  try { raw = await readCappedJson(response) } catch { throw new NearbySourceError('refused') }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new NearbySourceError('refused')
  const d = raw as Record<string, unknown>
  if ('error' in d && d.error) throw new NearbySourceError('unavailable')
  return d
}

/** A real calendar day: Date.parse would turn 2026-02-30 into March 2, so round-trip it. */
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
const addYears = (day: string, years: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + years); return d.toISOString().slice(0, 10) }
/** ArcGIS dates are epoch milliseconds; anything outside 1990-01-01 .. today + 2 years is treated as unknown. */
export function nearbyDate(value: unknown, today: string): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  const day = d.toISOString().slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= '1990-01-01' && day <= addYears(today, 2) ? day : null
}
/** Trims, collapses whitespace, drops control characters and caps. Numbers become text; anything else is empty. */
export function nearbyText(value: unknown, max: number): string {
  const raw = typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim()
}
export function nearbyReviewType(value: unknown): string {
  const text = nearbyText(value, 80), key = text.toLowerCase()
  if (/\bpre[\s-]?app/.test(key)) return 'Pre-application'
  if (/\bprelim/.test(key)) return 'Preliminary'
  if (/\bcourtesy\b/.test(key)) return 'Courtesy'
  if (/\brevision/.test(key)) return 'Revision'
  if (/\bmajor\s+site\s+plan/.test(key)) return 'Major site plan'
  return text
}
const units = (value: unknown) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isInteger(n) && n > 0 && n < 100_000 ? `${n} ${n === 1 ? 'unit' : 'units'}` : ''
}
const join = (...parts: string[]) => parts.filter(Boolean).join(' · ').slice(0, 200)
const status = (value: unknown) => nearbyText(value, 60) || null
export function permitKind(type: string, workClass: string): NearbyItemRecord['kind'] | null {
  if (type === 'Temporary Power') return 'event-permit'
  if (type === 'Fire') return (eventFireWorkClasses as readonly string[]).includes(workClass) ? 'event-permit' : null
  return /\(Commercial\)$/.test(type) ? 'building-permit' : null
}
const fireClasses: Record<typeof eventFireWorkClasses[number], NearbyPermitClass> = {
  'Special Event/Exhibit/Trade Show': 'special-event', 'Temporary Membrane Structures/Tents': 'tents', 'Fireworks/Explosives': 'fireworks' }
export function permitClass(type: string, workClass: string): NearbyPermitClass | undefined {
  if (type === 'Temporary Power') return 'temporary-power'
  return type === 'Fire' ? fireClasses[workClass as keyof typeof fireClasses] : undefined
}

type Feature = { attributes: Record<string, unknown>; lon: number; lat: number }
function features(d: Record<string, unknown>): Feature[] {
  if (!Array.isArray(d.features)) throw new NearbySourceError('refused')
  return d.features.slice(0, 200).flatMap((f: unknown) => {
    if (!f || typeof f !== 'object') return []
    const { attributes, geometry } = f as { attributes?: unknown; geometry?: unknown }
    if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes) || !geometry || typeof geometry !== 'object') return []
    const { x, y } = geometry as { x?: unknown; y?: unknown }
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) return []
    return [{ attributes: attributes as Record<string, unknown>, lon: x, lat: y }]
  })
}

type Normalized = Omit<NearbyItemRecord, 'id' | 'sourceId' | 'distanceM' | 'lon' | 'lat'> & { key: string }
function normalize(sourceId: NearbySourceId, a: Record<string, unknown>, today: string): Normalized | null {
  if (sourceId === 'fayetteville-trc') {
    // About half of the live TRC cases have no case number yet; key those by the layer's object id instead of dropping them.
    const reference = nearbyText(a.USER_Case__, 60), objectId = nearbyText(a.OBJECTID, 20)
    const title = nearbyText(a.USER_Name_of_Development, 160) || reference || nearbyText(a.USER_Location, 160)
    if (!title || !(reference || objectId)) return null
    return { key: reference || `object-${objectId}`, kind: 'development-review', reference, title,
      address: nearbyText(a.USER_Location, 160), detail: join(nearbyText(a.USER_Use, 60), nearbyReviewType(a.USER_Type_of_Review), units(a.USER_Units)),
      date: nearbyDate(a.USER_TRC_Date, today), dateLabel: 'Review meeting', status: status(a.USER_Status) }
  }
  const reference = nearbyText(a.PERMITNUMBER, 60), type = nearbyText(a.TYPE, 80), workClass = nearbyText(a.WORK_CLASS, 100)
  const kind = permitKind(type, workClass), permit = kind === 'event-permit' ? permitClass(type, workClass) : undefined
  if (!reference || !kind) return null
  return { key: reference, kind, ...(permit ? { permitClass: permit } : {}), reference, title: (workClass || type).slice(0, 160), address: nearbyText(a.FULLADD, 160),
    detail: join(type, workClass), date: nearbyDate(a.APPLYDATE, today), dateLabel: 'Applied', status: status(a.STATUS) }
}

const featureUrl = (source: typeof nearbySources[number], lookup: NearbyLookup) => {
  const trc = source.id === 'fayetteville-trc', w = lookup.windows
  const where = trc ? `USER_TRC_Date >= DATE '${w.reviewsFrom}' AND USER_TRC_Date <= DATE '${w.reviewsTo}'`
    : `APPLYDATE >= DATE '${w.permitsFrom}' AND APPLYDATE <= DATE '${w.permitsTo}' AND (TYPE LIKE '%(Commercial)' OR TYPE = 'Temporary Power' OR (TYPE = 'Fire' AND WORK_CLASS IN (${eventFireWorkClasses.map(x => `'${x}'`).join(',')})))`
  return `${source.url}/query?${new URLSearchParams({ where, geometry: `${lookup.lon},${lookup.lat}`, geometryType: 'esriGeometryPoint', inSR: '4326',
    distance: String(lookup.radiusM), units: 'esriSRUnit_Meter', spatialRel: 'esriSpatialRelIntersects', outFields: nearbyOutFields[source.id].join(','),
    orderByFields: trc ? 'USER_TRC_Date DESC' : 'APPLYDATE DESC', outSR: '4326', returnGeometry: 'true', resultRecordCount: '50', f: 'json' })}`
}
const statisticsUrl = (source: typeof nearbySources[number]) => `${source.url}/query?${new URLSearchParams({ where: '1=1',
  outStatistics: JSON.stringify([{ statisticType: 'max', onStatisticField: newestField[source.id], outStatisticFieldName: 'newest' }]), f: 'json' })}`

/** Newest record per source, cached for an hour. Failed reads are not cached. */
const freshness = new Map<NearbySourceId, { newest: string | null; expires: number }>()
export function clearNearbyFreshnessCache() { freshness.clear() }
async function newestRecord(source: typeof nearbySources[number], today: string, fetcher: typeof fetch): Promise<string | null> {
  const cached = freshness.get(source.id)
  if (cached && cached.expires > Date.now()) return cached.newest
  try {
    const d = await queryJson(statisticsUrl(source), fetcher)
    const first = Array.isArray(d.features) ? d.features[0] as { attributes?: Record<string, unknown> } | undefined : undefined
    const attrs = first?.attributes ?? {}
    const value = attrs.newest ?? Object.entries(attrs).find(([k]) => k.toLowerCase() === 'newest')?.[1]
    const newest = nearbyDate(value, today)
    freshness.set(source.id, { newest, expires: Date.now() + freshnessTtlMs })
    return newest
  } catch { return null }
}

function validLookup(l: NearbyLookup) {
  return [l.lon, l.lat, l.radiusM].every(Number.isFinite) && l.lon >= nearbyBounds.west && l.lon <= nearbyBounds.east
    && l.lat >= nearbyBounds.south && l.lat <= nearbyBounds.north && l.radiusM > 0 && l.radiusM <= nearbyMaxRadiusM
    && [l.today, l.windows.reviewsFrom, l.windows.reviewsTo, l.windows.permitsFrom, l.windows.permitsTo].every(isDay)
}

/**
 * Query both sources around a point. Each source fails independently: a failed source returns no items and an
 * `error` on its status. Never throws for a source failure; throws only for a lookup outside the contract.
 */
export async function lookupNearby(lookup: NearbyLookup, fetcher: typeof fetch = fetch): Promise<NearbyLookupResult> {
  if (!validLookup(lookup)) throw new Error('Nearby lookup is outside the supported area, radius or dates.')
  const center: [number, number] = [lookup.lon, lookup.lat]
  const read = await Promise.all(nearbySources.map(async source => {
    const [found, newest] = await Promise.all([
      queryJson(featureUrl(source, lookup), fetcher).then(features).then(f => ({ ok: true as const, features: f }), (e: unknown) => ({ ok: false as const, error: failureText(e) })),
      newestRecord(source, lookup.today, fetcher)])
    const status: NearbySourceRecord = { sourceId: source.id, name: source.name, url: source.url, retrievedAt: new Date().toISOString(),
      newestRecord: newest, stale: isStale(newest, lookup.today), ...(found.ok ? {} : { error: found.error }), rights: 'public-record' }
    const items: NearbyItemRecord[] = []
    const seen = new Set<string>()
    for (const f of found.ok ? found.features : []) {
      const n = normalize(source.id, f.attributes, lookup.today)
      if (!n) continue
      const distanceM = Math.round(distanceMeters(center, [f.lon, f.lat]))
      if (distanceM > lookup.radiusM + slackM) continue
      const { key, ...rest } = n
      let id = `${source.id}:${key}`.slice(0, 120)
      if (seen.has(id)) id = `${source.id}:${key}:${nearbyText(f.attributes.OBJECTID, 20) || items.length}`.slice(0, 120)
      if (seen.has(id)) continue
      seen.add(id)
      items.push({ id, sourceId: source.id, ...rest, lon: f.lon, lat: f.lat, distanceM })
    }
    return { status, items }
  }))
  const items = read.flatMap(r => r.items).sort((a, b) => a.distanceM - b.distanceM || a.id.localeCompare(b.id)).slice(0, maxItems)
  return { items, sources: read.map(r => r.status) }
}

/** A fetch stand-in that answers both sources from synthetic fixtures, for tests and the local browser suite. */
export function nearbyFixtureFetcher(): typeof fetch {
  return syntheticNearbyFetcher({ trc: nearbySources[0].url, permits: nearbySources[1].url })
}
