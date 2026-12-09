import { useEffect, useMemo, useRef, useState } from 'react'
import { nearbyRegionIds, nearbyResultSchema, permitChecklist, permitMatchDays, permitMatchRadiusM, permitsOnFile,
  type NearbyResult, type PermitCheck, type Plan } from '@map-planner/domain'
import { ApiError, read } from './api'
import { nearbyCenter } from './NearbyPanel'

/**
 * A private checklist of the permits this event likely needs, from its plan, with the office, the stated lead time and
 * sources. "Look for permits on file" reads County permit records near the site; a match is a lead to confirm, never proof.
 */
const dayFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const formatDay = (day: string) => dayFormat.format(new Date(`${day}T12:00:00Z`))
const easternToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)

export function PermitChecklist({ plan, regionId, date, today = easternToday() }: { plan: Plan; regionId: string; date: string; today?: string }) {
  const checks = useMemo(() => permitChecklist(plan, { date, today }), [plan, date, today])
  const center = useMemo(() => nearbyCenter(plan), [plan])
  const [result, setResult] = useState<NearbyResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  // Records on file belong to one place and date: drop them, and any lookup in flight, when either changes.
  const query = center ? `${center.lon.toFixed(6)},${center.lat.toFixed(6)}|${date}` : ''
  useEffect(() => {
    controller.current?.abort(); controller.current = null
    setResult(null); setError(''); setLoading(false)
  }, [query])
  if (!(nearbyRegionIds as readonly string[]).includes(regionId)) return null

  async function lookUp() {
    if (!center) return
    controller.current?.abort()
    const own = new AbortController(); controller.current = own
    // Never leave an earlier match on screen beside a failed lookup.
    setLoading(true); setError(''); setResult(null)
    const params = new URLSearchParams({ lon: center.lon.toFixed(6), lat: center.lat.toFixed(6), radius: String(permitMatchRadiusM), date })
    try {
      const parsed = nearbyResultSchema.safeParse(await read<unknown>(`/api/v1/organizations/sandbox/nearby?${params}`, own.signal))
      if (own.signal.aborted) return
      if (!parsed.success) throw new ApiError('unreadable_response', 'Unreadable permit records.')
      setResult(parsed.data)
    } catch (failure) {
      if (own.signal.aborted) return
      setError(failure instanceof ApiError && failure.status === 400 ? 'This location is outside Cumberland County, so County permit records are not available.'
        : failure instanceof ApiError && failure.status === 429 ? 'Too many lookups. Try again in a minute.' : 'County permit records could not be read. Your plan is unchanged.')
    } finally {
      if (controller.current === own) { controller.current = null; setLoading(false) }
    }
  }

  const county = result?.sources.find(source => source.sourceId === 'cumberland-permits')
  return <details className="permits">
    <summary>Permit checklist</summary>
    <div className="permits-content">
      <p className="hint">Permits this event likely needs, from its street plan and site layout, with what each office’s own pages state. The City and the Fire Marshal decide what is required; call them to confirm.</p>
      <div className="permits-controls">
        <button type="button" disabled={!center || loading} onClick={() => void lookUp()}>Look for permits on file</button>
        <span className="hint">{center ? `Searches County permit records within ${permitMatchRadiusM} m of ${center.label}.` : 'Place the site or map a restriction to look for permits on file.'}</span>
      </div>
      {loading && <p role="status" className="notice">Looking for permits on file…</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {county?.error && <p className="error">County permits: {county.error}</p>}
      <ol className="permit-list">{checks.map(check => <PermitItem key={check.id} check={check} today={today} date={date} result={county?.error ? null : result} />)}</ol>
      <p className="hint">Sources read December 9, 2026. Private to planners; not saved or published.</p>
    </div>
  </details>
}

function PermitItem({ check, today, date, result }: { check: PermitCheck; today: string; date: string; result: NearbyResult | null }) {
  const county = result?.sources.find(source => source.sourceId === 'cumberland-permits')
  const matches = result && check.lookup ? permitsOnFile(check, result.items, date) : []
  const from = new Date(Date.parse(`${date}T12:00:00Z`) - permitMatchDays * 86_400_000).toISOString().slice(0, 10)
  return <li>
    <h3>{check.title}</h3>
    <p className="permit-office">{check.office}</p>
    <p>{check.reason} {check.detail}</p>
    {check.applyBy && (check.late
      ? <p className="notice">The stated lead time passed on {formatDay(check.applyBy)}. Call the office today.</p>
      : <p><strong>Apply by {formatDay(check.applyBy)}</strong> ({daysBetween(today, check.applyBy) === 0 ? 'today' : `in ${daysBetween(today, check.applyBy)} days`}).</p>)}
    {result && check.lookup && (matches.length
      ? <div className="permit-matches"><p>Possibly on file. Check that it is for this event:</p><ul>{matches.map(item =>
        <li key={item.id}>{[item.reference, item.title, item.status ?? '', item.date ? `applied ${formatDay(item.date)}` : '', `${Math.round(item.distanceM)} m away`, item.address].filter(Boolean).join(', ')}</li>)}</ul></div>
      : <p className="empty-state">No matching County permit within {permitMatchRadiusM} m applied since {formatDay(from)}.{county?.stale && county.newestRecord ? ` County records end ${formatDay(county.newestRecord)}, so a newer application would not show.` : ''}</p>)}
    <p className="permit-sources">Sources: {check.sources.map((source, i) => <span key={source.url}>{i ? ', ' : ''}<a href={source.url} target="_blank" rel="noreferrer">{source.label}</a></span>)}</p>
  </li>
}
