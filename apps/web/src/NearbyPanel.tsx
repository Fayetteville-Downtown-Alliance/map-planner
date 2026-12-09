import { useEffect, useMemo, useRef, useState } from 'react'
import { geometryParts, lonLatFromLocal, nearbyBounds, nearbyRadiusOptions, nearbyRegionIds, nearbyResultSchema, vendorPlacements,
  type NearbyItem, type NearbyKind, type NearbyResult, type NearbySourceStatus, type Plan } from '@map-planner/domain'
import { ApiError, read } from './api'

/**
 * Private planner context: development reviews and permits around the event, read on request from public City and
 * County layers. Nothing here is saved in the plan or published. Upstream strings are rendered as text only.
 */
export type NearbyCenter = { lon: number; lat: number; label: string }
const groups: { kind: NearbyKind; title: string }[] = [
  { kind: 'development-review', title: 'Development reviews' },
  { kind: 'event-permit', title: 'Event permits' },
  { kind: 'building-permit', title: 'Building permits' },
]
const shortNames: Record<NearbySourceStatus['sourceId'], { name: string; records: string }> = {
  'fayetteville-trc': { name: 'City development reviews', records: 'reviews' },
  'cumberland-permits': { name: 'County permits', records: 'permits' },
}
const dayFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const readFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' })
const formatDay = (day: string) => dayFormat.format(new Date(`${day}T12:00:00Z`))

/** Area centroid of a simple polygon, or the vertex average when it has no area. */
function centroid(points: [number, number][]): [number, number] {
  let area = 0, x = 0, y = 0
  points.forEach(([x1, y1], i) => {
    const [x2, y2] = points[(i + 1) % points.length], cross = x1 * y2 - x2 * y1
    area += cross; x += (x1 + x2) * cross; y += (y1 + y2) * cross
  })
  if (Math.abs(area) < 1e-9) return [points.reduce((s, p) => s + p[0], 0) / points.length, points.reduce((s, p) => s + p[1], 0) / points.length]
  return [x / (3 * area), y / (3 * area)]
}
/** Where to look: the placed site layout, else the first mapped restriction, else the first mapped vendor pin. */
export function nearbyCenter(plan: Plan): NearbyCenter | null {
  const site = plan.version === 3 ? plan.siteLayout : undefined
  if (site?.anchor) {
    const [lon, lat] = lonLatFromLocal(site.anchor, ...centroid(site.boundary))
    return { lon, lat, label: 'the site layout' }
  }
  const restriction = plan.entries.find(entry => entry.geometry)
  if (restriction?.geometry) {
    const points = geometryParts(restriction.geometry).flat(), mid = (points.length - 1) / 2
    const [a, b] = [points[Math.floor(mid)], points[Math.ceil(mid)]]
    return { lon: (a[0] + b[0]) / 2, lat: (a[1] + b[1]) / 2, label: restriction.label }
  }
  const vendor = vendorPlacements(plan).find(item => item.geometry)
  if (vendor?.geometry) return { lon: vendor.geometry.coordinates[0], lat: vendor.geometry.coordinates[1], label: vendor.label }
  return null
}
const inBounds = ({ lon, lat }: NearbyCenter) => lon >= nearbyBounds.west && lon <= nearbyBounds.east && lat >= nearbyBounds.south && lat <= nearbyBounds.north

type Run = { result: NearbyResult; label: string }
export function NearbyPanel({ plan, regionId, date, hostedPreview = false }: { plan: Plan; regionId: string; date: string; hostedPreview?: boolean }) {
  const center = useMemo(() => nearbyCenter(plan), [plan])
  const [radius, setRadius] = useState<number>(300)
  const [run, setRun] = useState<Run | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  // Results belong to one place, date and radius: when any of them changes, drop the old run and any check
  // still in flight, so the panel never shows another location's records under the new "Centered on" line.
  const query = center ? `${center.lon.toFixed(6)},${center.lat.toFixed(6)}|${date}|${radius}` : ''
  useEffect(() => {
    controller.current?.abort(); controller.current = null
    setRun(null); setError(''); setLoading(false)
  }, [query])
  if (!(nearbyRegionIds as readonly string[]).includes(regionId)) return null
  const outside = center && !inBounds(center)

  async function check() {
    if (!center || outside) return
    controller.current?.abort()
    const own = new AbortController(); controller.current = own
    setLoading(true); setError('')
    const query = new URLSearchParams({ lon: center.lon.toFixed(6), lat: center.lat.toFixed(6), radius: String(radius), date })
    try {
      const parsed = nearbyResultSchema.safeParse(await read<unknown>(`/api/v1/organizations/sandbox/nearby?${query}`, own.signal))
      if (own.signal.aborted) return
      if (!parsed.success) throw new ApiError('unreadable_response', 'Unreadable nearby result.')
      setRun({ result: parsed.data, label: center.label })
    } catch (failure) {
      if (own.signal.aborted) return
      setError(failure instanceof ApiError && failure.status === 429 ? 'Too many lookups. Try again in a minute.' : 'Nearby records could not be read. Your plan is unchanged.')
    } finally {
      if (controller.current === own) { controller.current = null; setLoading(false) }
    }
  }

  return <details className="nearby">
    <summary>Nearby development and permits</summary>
    <div className="nearby-content">
      <p className="hint">Development reviews and permits around this event, read from public City and County records when you ask. They are not saved in the plan.</p>
      {hostedPreview ? <p className="notice">Nearby checks are off in the hosted preview.</p> : <>
        <div className="nearby-controls">
          <label>Search radius<select value={radius} onChange={e => setRadius(Number(e.target.value))}>
            {nearbyRadiusOptions.map(option => <option key={option} value={option}>{option} m</option>)}
          </select></label>
          <button type="button" className="primary" disabled={!center || !!outside || loading} onClick={() => void check()}>Check nearby</button>
        </div>
        {!center ? <p className="hint">Place the site or map a restriction first.</p>
          : outside ? <p className="hint">This location is outside Cumberland County, so nearby records are not available.</p>
          : <p className="hint">Centered on {center.label}.</p>}
        {loading && <p role="status" className="notice">Checking nearby records…</p>}
        {error && <p role="alert" className="error">{error}</p>}
        {run && !loading && <NearbyResults run={run} />}
      </>}
      <p className="hint">Rights unreviewed. Private to planners; never published.</p>
    </div>
  </details>
}

function NearbyResults({ run: { result, label } }: { run: Run }) {
  const { windows } = result
  return <div className="nearby-results">
    <p className="hint">Within {result.radiusM} m of {label}. Review meetings {formatDay(windows.reviewsFrom)} to {formatDay(windows.reviewsTo)}; permits applied {formatDay(windows.permitsFrom)} to {formatDay(windows.permitsTo)}.</p>
    {result.sources.filter(source => source.stale).map(source => <p key={source.sourceId} className="notice nearby-stale">
      {shortNames[source.sourceId].name}: {source.newestRecord ? `newest record ${formatDay(source.newestRecord)}` : 'newest record date unknown'}. Newer {shortNames[source.sourceId].records} are missing, so an empty list does not mean nothing is nearby.
    </p>)}
    {result.sources.filter(source => source.error).map(source => <p key={source.sourceId} className="error">{shortNames[source.sourceId].name}: {source.error}</p>)}
    {result.items.length === 0 ? <p className="empty-state">No development reviews or permits were found within {result.radiusM} m.</p>
      : groups.map(group => {
        const items = result.items.filter(item => item.kind === group.kind)
        return items.length > 0 && <section key={group.kind} className="nearby-group">
          <h3>{group.title}</h3>
          <ul className="review-list">{items.map(item => <NearbyEntry key={item.id} item={item} />)}</ul>
        </section>
      })}
    <ul className="nearby-sources">{result.sources.map(source => <li key={source.sourceId}>
      {source.name}, {source.error ? 'could not be read at' : 'read'} <time dateTime={source.retrievedAt}>{readFormat.format(new Date(source.retrievedAt))}</time>
    </li>)}</ul>
  </div>
}

function NearbyEntry({ item }: { item: NearbyItem }) {
  const facts = [item.address, `${Math.round(item.distanceM)} m`, item.date ? `${item.dateLabel} ${formatDay(item.date)}` : '', item.reference, item.status ?? '']
  return <li>
    <strong>{item.title}</strong>
    <div>{facts.filter(Boolean).join(', ')}</div>
    {item.detail && <div>{item.detail}</div>}
  </li>
}
