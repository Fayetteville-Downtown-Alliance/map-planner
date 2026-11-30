import { useEffect, useMemo, useState } from 'react'
import { day, eventInputSchema, regions, restrictionSchema, type PublicEvent, type PublicRestriction } from '@map-planner/domain'
import { z } from 'zod'
import { read } from './api'
import { PlanMap } from './PlanMap'

const endpoint = '/api/v1/public/sandbox/closures'
const impactNames = { full: 'Closed to traffic', lane: 'Lane restriction', parking: 'Parking only' }
const statusNames = { planned: 'Planned · unconfirmed', confirmed: 'Confirmed in this preview', cancelled: 'Cancelled' }
const publicRestriction = z.object({
  ...restrictionSchema.omit({ accessNotes: true }).shape,
  startsAtUtc: z.iso.datetime(),
  endsAtUtc: z.iso.datetime(),
  parkingStartsAtUtc: z.iso.datetime().nullable(),
})
const publicEvent = z.object({
  ...eventInputSchema.shape,
  id: z.string(),
  timeZone: z.string(),
  publicationVersion: z.number().int().nonnegative(),
  publishedAt: z.iso.datetime(),
  entries: z.array(publicRestriction),
})
const closureDay = z.object({ date: day, events: z.array(publicEvent) })
const overview = closureDay.extend({ mode: z.literal('synthetic'), upcoming: z.array(closureDay) })
type ClosureOverview = z.infer<typeof overview>

function newYorkToday() {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
  const parts = Object.fromEntries(format.formatToParts(new Date()).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}
const localTime = (value: string) => value.replace('T', ' ')
function isHttp(value: string) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch { return false }
}
const pageHref = (date: string) => `/?view=closures&date=${encodeURIComponent(date)}`
function readDate(today: string) {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('date')
  if (raw === null) return { date: today, invalid: false }
  const parsed = day.safeParse(raw)
  return parsed.success ? { date: parsed.data, invalid: false } : { date: today, invalid: true }
}
export function PublishedClosures() {
  const today = useMemo(newYorkToday, [])
  const { date, invalid } = useMemo(() => readDate(today), [today])
  const [data, setData] = useState<ClosureOverview | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setFailed(true)
    }, 15_000)
    setData(null)
    setFailed(false)
    void read<unknown>(`${endpoint}?date=${encodeURIComponent(date)}&include=upcoming`, controller.signal)
      .then(result => {
        const parsed = overview.parse(result)
        if (parsed.date !== date || parsed.upcoming.some(group => group.date <= date)) throw new Error('Unexpected closure date')
        if (!controller.signal.aborted) setData(parsed)
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
      .finally(() => window.clearTimeout(timeout))
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [date, attempt])
  const geojson = `${endpoint}?date=${encodeURIComponent(date)}&format=geojson`

  return <section className="page"><h1>Published closures</h1>
    <p className="intro">See reviewed practice restrictions in this workspace. Times are local to each event.</p>
    <form method="get" action="/" className="add-row closure-date-form">
      <input type="hidden" name="view" value="closures" />
      <label>Closure date<input type="date" name="date" required defaultValue={date} /></label>
      <button type="submit">Show closures</button>
    </form>
    {invalid && <p className="notice" role="status">Choose a valid calendar date. The preview is using today’s date in New York.</p>}
    {!data && !failed && <p role="status">Loading published closures…</p>}
    {failed && <div className="error" role="alert"><p>Published closures are temporarily unavailable.</p><button type="button" onClick={() => setAttempt(n => n + 1)}>Retry</button></div>}
    {data && <>
      <h2>Restrictions for <time dateTime={data.date}>{data.date}</time></h2>
      {!data.events.length ? <p className="empty-state">No published restrictions for this date.</p> : <Events events={data.events} />}
      <p><a className="download-link" href={geojson} target="_blank" rel="noreferrer">Open GeoJSON for {data.date}</a></p>
      {data.upcoming.length > 0 && <><h2>Upcoming dates with published closures</h2>
        <ul>{data.upcoming.map(u => <li key={u.date}><a className="download-link" href={pageHref(u.date)}><time dateTime={u.date}>{u.date}</time></a> · {u.events.length} {u.events.length === 1 ? 'event' : 'events'}</li>)}</ul></>}
    </>}
  </section>
}

function Events({ events }: { events: PublicEvent[] }) {
  const groups = new Map<string, PublicEvent[]>()
  for (const event of events) {
    const existing = groups.get(event.regionId)
    if (existing) existing.push(event)
    else groups.set(event.regionId, [event])
  }
  return <>{[...groups].map(([regionId, items]) => {
    const region = regions.find(r => r.id === regionId)
    const mapped = items.flatMap(event => event.entries.filter(e => e.geometry).map(entry => ({
      id: `${event.id}:${entry.id}`, status: entry.status, geometry: entry.geometry,
    })))
    return <section key={regionId}><h3>{region?.name ?? regionId}</h3>
      {region && mapped.length > 0 && <PlanMap region={region} plan={{ entries: mapped }} engine="openlayers" purpose="publication" />}
      {region && !mapped.length && <p className="muted">None of these restrictions has a mapped location. See the written list.</p>}
      {items.map(event => <article key={event.id}>
        <h4>{event.title}</h4>
        <p className="muted">{event.date} · {event.timeZone} · Published version {event.publicationVersion}</p>
        <ul>{event.entries.map(entry => <Entry key={`${event.id}:${entry.id}`} entry={entry} timeZone={event.timeZone} />)}</ul>
      </article>)}
    </section>
  })}</>
}

function Entry({ entry, timeZone }: { entry: PublicRestriction; timeZone: string }) {
  return <li><strong>{entry.label}</strong> · {impactNames[entry.impact]} · {statusNames[entry.status]}
    <br /><time dateTime={entry.startsAtUtc}>{localTime(entry.startsAt)}</time> to <time dateTime={entry.endsAtUtc}>{localTime(entry.endsAt)}</time> ({timeZone})
    {entry.parkingStartsAt && <><br />No parking from <time dateTime={entry.parkingStartsAtUtc ?? entry.parkingStartsAt}>{localTime(entry.parkingStartsAt)}</time></>}
    {!entry.geometry && <><br /><span className="muted">Written location only.</span></>}
    {entry.detour && <><br />Detour: {entry.detour}</>}
    {entry.sourceUrl && isHttp(entry.sourceUrl) && <><br /><a href={entry.sourceUrl} target="_blank" rel="noreferrer">Public source</a></>}
  </li>
}
