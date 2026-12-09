import { VendorLocations, vendorSideLabels } from './VendorLocations'
import { useEffect, useMemo, useRef, useState } from 'react'
import { anchorAtCenter, itemAt, itemName, reviewSiteLayout, vendorKinds, localFromLonLat, outlineProblem, siteLayoutGeoJSON, topBearing, anchorFor, clippedGeometry, emptyPlan, fayettevilleDraftTitle, fayettevilleReference, fayettevilleRegionId, maxVendorPlacements, regions, roadsFor, vendorPlacements, type SiteLayout, type VendorPlacement, type EventRecord, type Plan, type Region, type Restriction, type Road } from '@map-planner/domain'
import { ApiError, command, read, receipt, type PendingCommand, type Session } from './api'
import { clearDraft, loadDraft, saveDraft, setDraftScope, pendingCreationKey } from './drafts'
import { RestrictionLocationPicker } from './RestrictionLocationPicker'
import { RegionalLocationPicker, type StreetLimits } from './RegionalLocationPicker'
import { ReferenceWorkbench } from './ReferenceWorkbench'
import { PublishedPlan } from './PublishedPlan'
import { PublishedClosures } from './PublishedClosures'
import { SiteLayoutEditor } from './SiteLayoutEditor'
import { NearbyPanel } from './NearbyPanel'
import { PermitChecklist } from './PermitChecklist'

const root = '/api/v1/organizations/sandbox'
const impactNames = { full: 'Closed to traffic', lane: 'Lane restriction', parking: 'Parking only' }
const statusNames = { planned: 'Planned · unconfirmed', confirmed: 'Confirmed in this demonstration', cancelled: 'Cancelled' }
const eventDay = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })
function message(error: unknown) { return error instanceof Error ? error.message : 'Something went wrong. Keep your draft and try again.' }
function useView() {
  const params = new URLSearchParams(window.location.search)
  return { view: params.get('view') ?? 'planner', eventId: params.get('event') }
}
export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [events, setEvents] = useState<EventRecord[]>([])
  const [error, setError] = useState('')
  const { view, eventId } = useView()
  const [eventsOpen, setEventsOpen] = useState(() => window.matchMedia?.('(min-width: 761px)').matches ?? false)
  useEffect(() => {
    const controller = new AbortController()
    void read<Session>('/api/v1/session', controller.signal).then(async s => {
      if (view === 'closures' || view === 'plan') {
        setSession(s)
        return
      }
      const result = await read<{ events: EventRecord[] }>(`${root}/events`, controller.signal)
      setDraftScope(s.draftScope ?? 'local-sandbox'); setSession(s); setEvents(result.events)
    }).catch(e => { if (!controller.signal.aborted) setError(message(e)) })
    return () => controller.abort()
  }, [view])
  const practice = events.find(e => e.regionId === fayettevilleRegionId && e.title === fayettevilleDraftTitle)
  const selected = events.find(e => e.id === eventId) ?? (!eventId ? practice ?? events.find(e => e.regionId === fayettevilleRegionId) ?? events[0] : undefined)
  return <>
    <a className="skip-link" href="#main">Skip to workspace</a>
    <header className="app-header"><a className="wordmark" href="/">Map Planner</a><nav aria-label="Main navigation">
      <a href="/" aria-current={view === 'planner' ? 'page' : undefined}>Planner</a>
      <a href="/?view=closures" aria-current={view === 'closures' ? 'page' : undefined}>Published closures</a>
      <a href="/?view=sources" aria-current={view === 'sources' ? 'page' : undefined}>Data sources</a>
      <a href="/?view=developers" aria-current={view === 'developers' ? 'page' : undefined}>Developer API</a>
    </nav><span className="sandbox-badge">{session?.mode === 'isolated-synthetic-preview' ? 'Hosted preview' : session ? 'Local sandbox' : view === 'closures' ? 'Preview' : 'Loading workspace'}</span></header>
    <div className="sandbox-notice">Practice plans use real street references in Fayetteville and Cumberland County.{session?.mode === 'isolated-synthetic-preview' && ' Your browser’s workspace and publications expire after seven days.'}</div>
    <main id="main" tabIndex={-1}>
      {view === 'closures' ? <PublishedClosures />
        : view === 'plan' ? <PublishedPlan id={eventId} />
        : error ? <section className="page"><h1>Workspace unavailable</h1><p role="alert">{error}</p><button onClick={() => window.location.reload()}>Try loading again</button></section>
        : !session ? <p className="page" role="status">Loading your local workspace…</p>
        : view === 'sources' ? <Sources sources={session.referenceSources} />
        : view === 'developers' ? <Developer hostedPreview={session.mode === 'isolated-synthetic-preview'} />
        : <div className="workspace"><aside className="sidebar" aria-label="Events">
          <details className="event-switcher" open={eventsOpen} onToggle={e => setEventsOpen(e.currentTarget.open)}>
            <summary>Your events <span className="event-count">{events.length}</span></summary>
            <ul className="event-list">{events.map(event => <li key={event.id}><a href={`/?event=${event.id}`} aria-current={selected?.id === event.id ? 'page' : undefined}><strong>{event.title}</strong><span>{event.date} · {event.plan.entries.length} restrictions{vendorPlacements(event.plan).length > 0 ? ` · ${vendorPlacements(event.plan).length} vendor locations` : ''}{event.plan.version === 3 && event.plan.siteLayout ? ' · site layout' : ''}</span><span>{event.publication ? `Published version ${event.publication.version}` : 'Draft only'}</span></a></li>)}</ul>
          </details>
          <NewEvent />
        </aside><section className="editor-space">{selected ? <Editor key={selected.id} initial={selected} hostedPreview={session.mode === 'isolated-synthetic-preview'} onSaved={updated => setEvents(current => current.map(e => e.id === updated.id ? updated : e))} /> : <><h1>{eventId ? 'Event unavailable' : 'Start a street plan'}</h1><p>{eventId ? 'This event is not in the local workspace. Choose an event from the list.' : 'Create a demonstration event to begin.'}</p></>}</section></div>}
    </main>
    <footer className="app-footer">Map Planner · Development sandbox · Reference data rights and production identity remain separate work.</footer>
  </>
}
function NewEvent() {
  const [title, setTitle] = useState('')
  const [date, setDate] = useState('2026-11-20')
  const [regionId, setRegionId] = useState(fayettevilleRegionId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<PendingCommand | null>(() => {
    try { const raw = localStorage.getItem(pendingCreationKey()); return raw ? JSON.parse(raw) : null } catch { return null }
  })
  async function finish(result: EventRecord) { localStorage.removeItem(pendingCreationKey()); window.location.assign(`/?event=${result.id}`) }
  return <details className="new-event"><summary>Create an event</summary><form onSubmit={async e => {
    e.preventDefault(); setError(''); setBusy(true)
    const attempt: PendingCommand = { id: crypto.randomUUID(), path: `${root}/events`, method: 'POST', body: { title, date, regionId } }
    try {
      localStorage.setItem(pendingCreationKey(), JSON.stringify(attempt)); setPending(attempt)
      await finish(await command(attempt))
    } catch (error) {
      setError(message(error))
      if (error instanceof ApiError && error.code !== 'unknown_outcome') { localStorage.removeItem(pendingCreationKey()); setPending(null) }
    } finally { setBusy(false) }
  }}>
    <label>Event title<input required minLength={2} maxLength={160} value={title} onChange={e => setTitle(e.target.value)} /></label>
    <label>Event date<input required type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
    <label>Demonstration region<select value={regionId} onChange={e => setRegionId(e.target.value)}>{regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    <button type="submit" disabled={busy || !!pending}>{busy ? 'Creating…' : 'Create draft event'}</button>
    {pending && <><p role="status">The last create needs a receipt check before another event can be created.</p><button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await finish(await receipt(pending.id)) } catch (e) { setError(message(e)) } finally { setBusy(false) } }}>Check last create</button></>}
    {error && <p role="alert" className="error">{error}</p>}
  </form></details>
}
function initialState(event: EventRecord) {
  try { return { draft: loadDraft(event.id), error: '' } } catch (error) { return { draft: null, error: message(error) } }
}
function Editor({ initial, onSaved, hostedPreview = false }: { initial: EventRecord; hostedPreview?: boolean; onSaved: (record: EventRecord) => void }) {
  const [restored] = useState(() => initialState(initial))
  const [event, setEvent] = useState(initial)
  const [plan, setPlan] = useState<Plan>(restored.draft?.plan ?? initial.plan)
  const [baseRevision, setBaseRevision] = useState(restored.draft?.baseRevision ?? initial.revision)
  const [pending, setPending] = useState<PendingCommand | null>(restored.draft?.pending ?? null)
  const [storageError, setStorageError] = useState(restored.error)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(restored.draft ? 'Recovered your unfinished draft on this device.' : '')
  const [busy, setBusy] = useState(false)
  const [latest, setLatest] = useState<EventRecord | null>(null)
  const [reviewed, setReviewed] = useState(false)
  const [includeVendorLocations, setIncludeVendorLocations] = useState(initial.publication?.includeVendorLocations === true)
  const [includeSiteLayout, setIncludeSiteLayout] = useState(initial.publication?.includeSiteLayout === true)
  const [placementTarget, setPlacementTarget] = useState('')
  const [siteTarget, setSiteTarget] = useState('')
  const [siteSelection, setSiteSelection] = useState('')
  const [trace, setTrace] = useState<[number, number][]>([]), [traceError, setTraceError] = useState('')
  const [focusId, setFocusId] = useState('')
  const [adding, setAdding] = useState(() => plan.entries.length === 0)
  const composer = useRef<HTMLDetailsElement>(null)
  const focusNew = useRef('')
  const region = regions.find(r => r.id === event.regionId)!
  const roads = useMemo(() => roadsFor(region), [region.id])
  const [roadId, setRoadId] = useState(() => roads[0]?.id ?? '')
  const dirty = JSON.stringify(plan) !== JSON.stringify(event.plan)
  const conflict = baseRevision !== event.revision || error.includes('elsewhere')
  const activeRestrictions = plan.entries.filter(entry => entry.status !== 'cancelled').length
  const savedRestrictions = event.plan.entries.filter(entry => entry.status !== 'cancelled')
  const vendors = vendorPlacements(plan)
  const savedVendors = vendorPlacements(event.plan)
  const savedSite = event.plan.version === 3 ? event.plan.siteLayout : undefined
  const placement = vendors.find(item => item.id === placementTarget)
  const startingEmpty = !dirty && !pending && !plan.entries.length && event.revision === 0 && vendors.length === 0
  useEffect(() => {
    if (!focusNew.current) return
    document.getElementById(focusNew.current)?.focus()
    focusNew.current = ''
  }, [plan])
  useEffect(() => {
    if (restored.error) return // Preserve incompatible stored drafts until explicitly handled.
    try { saveDraft(event.id, { version: 1, baseRevision, plan, pending }); setStorageError('') }
    catch { setStorageError('Device draft storage is unavailable. Copy your written work before leaving this page.') }
  }, [event.id, baseRevision, plan, pending, restored.error])
  useEffect(() => { setReviewed(false) }, [event.revision, dirty, includeVendorLocations, includeSiteLayout])
  useEffect(() => {
    if (!dirty && !pending) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, pending])
  function adopt(result: EventRecord) {
    setEvent(result); onSaved(result); setBaseRevision(result.revision); setPlan(result.plan); setPending(null); setLatest(null)
    setPlacementTarget(''); setIncludeVendorLocations(result.publication?.includeVendorLocations === true)
    setIncludeSiteLayout(result.publication?.includeSiteLayout === true)
    clearDraft(result.id)
  }
  async function perform(action: 'save' | 'publish' | 'withdraw') {
    setError(''); setNotice(''); setBusy(true)
    const attempt: PendingCommand = { id: crypto.randomUUID(), path: `${root}/events/${event.id}/${action === 'save' ? 'plan' : action}`, method: action === 'save' ? 'PATCH' : 'POST', body: { expectedRevision: baseRevision, ...(action === 'save' ? { plan } : {}), ...(action === 'publish' && event.plan.version >= 2 ? { includeVendorLocations } : {}), ...(action === 'publish' && savedSite ? { includeSiteLayout } : {}) } }
    try {
      // Store the exact queued snapshot BEFORE sending, so reload cannot create a new operation.
      saveDraft(event.id, { version: 1, baseRevision, plan, pending: attempt }); setPending(attempt)
      const result = await command(attempt)
      adopt(result); setNotice(action === 'save' ? 'Draft saved. The published version has not changed.' : action === 'publish' ? hostedPreview ? 'Reviewed version published in your preview workspace.' : 'Reviewed version published in the local sandbox.' : 'Publication withdrawn. The saved draft remains available.')
    } catch (e) {
      setError(message(e))
      if (e instanceof ApiError && e.code !== 'unknown_outcome') setPending(null)
    } finally { setBusy(false) }
  }
  const addDisabled = plan.entries.length >= 32 || busy || !!pending || !!restored.error
  function addRestriction(road?: Road, limits?: StreetLimits) {
    const reference = road && anchorFor(region, road, limits?.startFraction, limits?.endFraction)
    const entry: Restriction = { id: crypto.randomUUID(), label: limits?.label ?? road?.label ?? 'Written location — review limits', referenceId: road?.id ?? '', geometry: road && reference ? clippedGeometry(road, reference) : null, ...(reference ? { reference } : {}), impact: 'full', status: 'planned', direction: 'both',
      startsAt: `${event.date}T09:00`, endsAt: `${event.date}T17:00`, parkingStartsAt: '', accessNotes: '', sourceUrl: '', detour: '' }
    focusNew.current = `restriction-${entry.id}`
    setPlan(value => ({ ...value, entries: [...value.entries, entry], noRoadClosuresConfirmed: false }))
    setAdding(false)
    if (road && (region.id === fayettevilleRegionId || region.regionalRoads)) setFocusId(entry.id)
  }
  function change(id: string, patch: Partial<Restriction>) { setPlan(value => ({ ...value, entries: value.entries.map(item => item.id === id ? { ...item, ...patch } : item) })) }
  function addVendor() {
    if (vendors.length >= maxVendorPlacements) return
    const names = new Set(vendors.map(item => item.label.trim().toLowerCase()))
    let number = 1
    while (names.has(`booth ${String(number).padStart(2, '0')}`)) number++
    const item: VendorPlacement = {
      kind: 'vendor', id: crypto.randomUUID(), label: `Booth ${String(number).padStart(2, '0')}`,
      location: '', side: '', geometry: null, pinSource: null, startsAt: '', endsAt: '',
    }
    focusNew.current = `vendor-${item.id}`
    setPlan(value => value.version === 1
      ? { ...value, version: 2, placements: [...vendorPlacements(value), item] }
      : { ...value, placements: [...vendorPlacements(value), item] })
  }
  function changeSiteLayout(siteLayout: SiteLayout | undefined) {
    setPlan(value => {
      const mixed = value.version === 1 ? { ...value, version: 2 as const, placements: [] } : value
      return { ...mixed, version: 3, siteLayout }
    })
  }
  function editVendor(id: string, patch: Partial<VendorPlacement>) {
    setPlan(value => value.version === 1 ? value : {
      ...value, placements: value.placements.map(item => item.id === id ? { ...item, ...patch } : item),
    })
  }
  function removeVendor(id: string) {
    setPlan(value => value.version === 1 ? value : { ...value, placements: value.placements.filter(item => item.id !== id) })
    if (placementTarget === id) setPlacementTarget('')
    document.getElementById('add-vendor-location')?.focus()
  }
  function cancelPlacement() {
    if (siteTarget) { setSiteTarget(''); setTrace([]); setTraceError(''); return }
    setPlacementTarget('')
    document.getElementById(`vendor-pin-${placementTarget}`)?.focus()
  }
  function placeVendor(id: string, coordinates: [number, number], pinSource: 'operator' | 'approximate') {
    editVendor(id, { geometry: { type: 'Point', coordinates }, pinSource })
    setFocusId(id)
    setPlacementTarget('')
  }
  const siteLayout = plan.version === 3 ? plan.siteLayout : undefined
  // While tracing, preview the traced corners as the site outline once there are enough of them.
  const tracedOutline = siteLayout?.anchor && siteTarget === 'outline' && trace.length >= 3
    ? trace.map(point => localFromLonLat(siteLayout.anchor!, point).map(v => Math.round(v * 2) / 2) as [number, number]) : null
  const siteMap = useMemo(() => siteLayout ? siteLayoutGeoJSON(tracedOutline ? { ...siteLayout, boundary: tracedOutline } : siteLayout) : undefined, [siteLayout, tracedOutline && JSON.stringify(tracedOutline)])
  const parkingRestriction = plan.entries.some(entry => entry.status !== 'cancelled' && (entry.impact === 'parking' || entry.impact === 'full'))
  function finishTrace() {
    if (!siteLayout || !tracedOutline) return
    const problem = outlineProblem(tracedOutline)
    if (problem) { setTraceError(problem); return }
    changeSiteLayout({ ...siteLayout, boundary: tracedOutline }); setSiteTarget(''); setTrace([]); setTraceError('')
  }
  const siteTargetItem = siteLayout?.items.find(item => item.id === siteTarget)
  function placeOnMap(target: string) {
    setSiteTarget(target); setPlacementTarget(''); setTrace([]); setTraceError('')
    if (target) document.getElementById('draft-map-heading')?.focus()
  }
  /** Map clicks: place a vendor pin, place or move the site or one of its items, or select the site item under the click. */
  function mapClick(point: [number, number]) {
    if (placement) { placeVendor(placement.id, point, 'operator'); return }
    if (!siteLayout) return
    if (siteTarget === 'site') {
      changeSiteLayout({ ...siteLayout, anchor: anchorAtCenter(siteLayout, point, siteLayout.anchor ? topBearing(siteLayout.anchor) : 0) })
      setFocusId(''); window.setTimeout(() => setFocusId('site-boundary')); setSiteTarget('')
      return
    }
    if (!siteLayout.anchor) return
    if (siteTarget === 'outline') { setTrace(points => [...points, point]); setTraceError(''); return }
    const [x, y] = localFromLonLat(siteLayout.anchor, point)
    if (siteTargetItem) {
      changeSiteLayout({ ...siteLayout, items: siteLayout.items.map(item => item.id === siteTargetItem.id ? { ...item, x: Math.round(x * 2) / 2, y: Math.round(y * 2) / 2 } : item) })
      setSiteSelection(siteTargetItem.id); setSiteTarget('')
      return
    }
    const hit = itemAt(siteLayout, x, y)
    if (hit) setSiteSelection(hit.id)
  }
  async function compareSaved() {
    try { setLatest(await read<EventRecord>(`${root}/events/${event.id}`)); setError('') }
    catch (error) { setError(message(error)) }
  }
  const editable = !busy && !pending && !restored.error
  const mapPrompt = editable && placement ? placement.label.trim() || 'this booth'
    : editable && siteTarget === 'site' ? `the center of ${siteLayout?.name ?? 'the site'}`
    : editable && siteTarget === 'outline' ? `outline corner ${trace.length + 1}`
    : editable && siteTargetItem ? siteTargetItem.label || 'this item' : undefined
  const compare = <button type="button" disabled={busy || !!pending} onClick={() => void compareSaved()}>Compare latest saved version</button>
  return <>
    <div className="page-title event-heading">
      <div><p className="context">{region.name}</p><h1>{event.title}</h1>
        <p className="event-date"><time dateTime={event.date}>{eventDay.format(new Date(event.date))}</time></p>
      </div>
      <span className="state-label">{dirty ? 'Unsaved draft' : event.revision === 0 ? 'New draft' : `Saved revision ${event.revision}`}</span>
    </div>
    {storageError && <p role="alert" className="error">{storageError}</p>}
    {pending && <section className="recovery"><h2>Check the last operation</h2>
      <p>Your draft and operation ID are preserved while you check whether the last change was saved.</p>
      <button disabled={busy} onClick={async () => {
        setBusy(true)
        try { adopt(await receipt(pending.id)); setNotice('The accepted operation was recovered.') }
        catch (error) { setError(message(error)) }
        finally { setBusy(false) }
      }}>Check operation receipt</button>
    </section>}
    <div className="plan-item-actions">
      <button type="button" id="add-vendor-location" disabled={!editable || vendors.length >= maxVendorPlacements} onClick={addVendor}>Add vendor location</button>
    </div>
    <section className="restriction-section" aria-labelledby="restrictions-heading">
      <div className="section-heading restriction-heading">
        <h2 id="restrictions-heading">Street restrictions</h2>
        {plan.entries.length > 0 && <p className="hint">{activeRestrictions} active</p>}
      </div>
      <div className="restriction-layout">
        <details className="restriction-composer" ref={composer} open={adding} onToggle={event => setAdding(event.currentTarget.open)}>
          <summary>{plan.entries.length ? 'Add another restriction' : 'Choose a location'}</summary>
          {adding && (region.id === fayettevilleRegionId
            ? <RestrictionLocationPicker region={region} roads={roads} disabled={addDisabled} onAdd={addRestriction} />
            : region.regionalRoads ? <RegionalLocationPicker region={region} disabled={addDisabled} onAdd={addRestriction} />
            : <div className="add-row"><label>Location<select value={roadId} onChange={e => setRoadId(e.target.value)}>{roads.map(road => <option key={road.id} value={road.id}>{road.label}</option>)}<option value="written">Written location · unmapped</option></select></label><button disabled={addDisabled} onClick={() => addRestriction(roads.find(road => road.id === roadId))}>Add restriction</button></div>)}
        </details>
        <ReferenceWorkbench region={region} plan={plan} focusId={focusId} disabled={!editable} revision={event.revision} onChange={change}
          placement={mapPrompt} onCancelPlacement={cancelPlacement} site={siteMap} siteSelectionId={siteSelection}
          onPlacePosition={mapPrompt || siteLayout?.anchor ? point => { if (mapPrompt || !siteTarget) mapClick(point) } : undefined} />
        <div className="restriction-list">
          {!plan.entries.length && <p className="empty-state">{plan.noRoadClosuresConfirmed ? 'No road or parking restrictions confirmed for this event.' : 'No restrictions are recorded.'}</p>}
          {plan.entries.length > 0 && <p className="hint schedule-zone">Times use {region.timeZone === 'America/New_York' ? 'Eastern Time' : region.timeZone === 'America/Los_Angeles' ? 'Pacific Time' : region.timeZone}.</p>}
          <ol className="restrictions">{plan.entries.map((entry, i) => <li key={entry.id}><RestrictionFields entry={entry} index={i} disabled={!editable} onChange={patch => change(entry.id, patch)} onRemove={() => {
            setPlan(value => ({ ...value, entries: value.entries.filter(e => e.id !== entry.id) }))
            if (plan.entries.length === 1) setAdding(true)
            composer.current?.querySelector('summary')?.focus()
          }} /></li>)}</ol>
          <VendorLocations region={region} roads={roads} items={vendors} disabled={!editable} placementTarget={placementTarget}
            onEdit={editVendor} onRemove={removeVendor}
            onApproximate={(id, point) => placeVendor(id, point, 'approximate')}
            onPick={id => { setPlacementTarget(id); document.getElementById('draft-map-heading')?.focus() }} />
        </div>
      </div>
    </section>

    <SiteLayoutEditor eventId={event.id} regionId={event.regionId} value={siteLayout} disabled={!editable} onChange={changeSiteLayout}
      selectedId={siteSelection} onSelect={setSiteSelection} mapTarget={siteTarget} onPlaceOnMap={placeOnMap}
      printTitle={`${event.title}, ${eventDay.format(new Date(event.date))}`} parkingRestriction={parkingRestriction}
      trace={siteTarget === 'outline' ? { count: trace.length, error: traceError, onFinish: finishTrace } : siteLayout?.anchor ? { count: 0, error: '', onFinish: finishTrace } : undefined} />
    <NearbyPanel plan={plan} regionId={event.regionId} date={event.date} />
    <PermitChecklist plan={plan} regionId={event.regionId} date={event.date} />

    {!startingEmpty && <div className="save-bar">
      <button className="primary" disabled={!editable || !dirty} onClick={() => void perform('save')}>{busy ? 'Working…' : 'Save draft'}</button>
      <span>{dirty ? 'Your draft is kept on this device.' : 'Draft matches the saved plan.'}</span>
    </div>}
    <div className="draft-feedback">
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {conflict && <div className="notice"><p>Your draft started at revision {baseRevision}; the saved event is revision {event.revision}. Compare before applying it.</p>{compare}</div>}
    </div>
    {latest && <section className="comparison"><h2>Saved revision {latest.revision}</h2><p>Your draft has {plan.entries.length} restrictions and {vendors.length} vendor locations. The server has {latest.plan.entries.length} restrictions and {vendorPlacements(latest.plan).length} vendor locations.</p><ul>{latest.plan.entries.map(e => <li key={e.id}>{e.label}: {e.startsAt} to {e.endsAt}</li>)}
      {vendorPlacements(latest.plan).map(item => <li key={item.id}>{item.label}{item.location ? ` · ${item.location}` : ''}</li>)}</ul><p>Keeping your draft against this revision can replace someone else’s changes on the next save. Review the differences first.</p><div className="actions"><button disabled={busy || !!pending} onClick={() => { setEvent(latest); onSaved(latest); setBaseRevision(latest.revision); setLatest(null); setNotice('Latest revision loaded as the comparison base. Your draft is unchanged.') }}>Keep my draft against revision {latest.revision}</button><button disabled={busy || !!pending} onClick={() => { adopt(latest); setNotice('Loaded the saved plan and discarded this device draft.') }}>Discard my draft and load saved plan</button></div></section>}
    {(savedRestrictions.length > 0 || savedVendors.length > 0 || savedSite || event.publication) && <details className="publication"><summary>Review and publish a saved plan</summary><p>{event.publication ? `Published version ${event.publication.version} stays unchanged while you edit a draft.` : 'Review the saved plan before publishing.'}</p>
      {dirty && <p className="notice">Save your draft before reviewing it for publication.</p>}
      <ul className="review-list">{savedRestrictions.map(e => <li key={e.id}>
        <strong>{e.label}</strong>
        <div>{impactNames[e.impact]} · {statusNames[e.status]}</div>
        <div>{e.startsAt.replace('T', ' ')} to {e.endsAt.replace('T', ' ')} ({region.timeZone})</div>
        {e.parkingStartsAt && <div>No parking from {e.parkingStartsAt.replace('T', ' ')}</div>}
        {e.direction !== 'both' && <div>{e.direction === 'from_to' ? 'Along the reference direction' : 'Against the reference direction'}</div>}
        {e.detour && <div>{e.detour}</div>}
      </li>)}</ul>
      {savedVendors.length > 0 && <>
        <label className="checkbox"><input type="checkbox" checked={includeVendorLocations} disabled={dirty || busy || !!pending}
          onChange={event => setIncludeVendorLocations(event.target.checked)} />Include vendor locations in this preview publication</label>
        {includeVendorLocations && <ul className="review-list">{savedVendors.map(item => <li key={item.id}>
          <strong>{item.label}</strong>
          <div>{[item.location, vendorSideLabels[item.side], item.pinSource === 'approximate' ? 'Approximate pin' : item.geometry ? 'Map pin' : 'Written location'].filter(Boolean).join(' · ')}</div>
          {item.startsAt && <div>{item.startsAt.replace('T', ' ')} to {item.endsAt.replace('T', ' ')} ({region.timeZone})</div>}
        </li>)}</ul>}
      </>}
      {savedSite && <>
        <label className="checkbox"><input type="checkbox" checked={includeSiteLayout} disabled={dirty || busy || !!pending}
          onChange={event => setIncludeSiteLayout(event.target.checked)} />Include the site layout for vendors and visitors</label>
        {includeSiteLayout && <SiteLayoutReview layout={savedSite} parkingRestriction={savedRestrictions.some(entry => entry.impact === 'parking' || entry.impact === 'full')} />}
      </>}
      <label className="checkbox"><input type="checkbox" checked={reviewed} disabled={dirty || busy || !!pending} onChange={e => setReviewed(e.target.checked)} />I checked the saved locations, time windows and status.</label>
      <div className="actions"><button className="primary" disabled={!reviewed || dirty || busy || !!pending || !(savedRestrictions.length || (includeVendorLocations && savedVendors.length) || (includeSiteLayout && savedSite))} onClick={() => void perform('publish')}>Publish reviewed saved plan</button>
        {event.publication && <button disabled={busy || !!pending || dirty} onClick={() => void perform('withdraw')}>Withdraw publication</button>}
      </div><p className="hint">Publication sends no emails and makes no navigation-provider submissions.</p>
      {event.publication && <div className="actions">
        {event.publication.plan.entries.some(item => item.status !== 'cancelled') && <a className="download-link" href="/api/v1/public/sandbox/closures?format=geojson" target="_blank" rel="noreferrer">Open published workspace GeoJSON</a>}
        <a className="download-link" href={`/?view=plan&event=${event.id}`}>Open published plan</a>
      </div>}
    </details>}
    <details className="editor-disclosure plan-options">
      <summary>Advanced plan options</summary>
      <div className="disclosure-body">
        {!activeRestrictions && <label className="checkbox"><input type="checkbox" disabled={!editable} checked={plan.noRoadClosuresConfirmed} onChange={e => setPlan(value => ({ ...value, noRoadClosuresConfirmed: e.target.checked }))} />Confirm this event has no road or parking restrictions.</label>}
        <label>Private planning notes<textarea rows={3} maxLength={2000} value={plan.notes} disabled={!editable} onChange={e => setPlan(value => ({ ...value, notes: e.target.value }))} /></label>
        {!conflict && <div className="actions">{compare}</div>}
      </div>
    </details>
  </>
}
function RestrictionFields({ entry, index, disabled, onChange, onRemove }: { entry: Restriction; index: number; disabled: boolean; onChange: (patch: Partial<Restriction>) => void; onRemove: () => void }) {
  const kind = entry.geometry?.type === 'Point' ? 'Intersection' : entry.geometry ? 'Mapped location' : 'Written location'
  const optionsSet = [entry.direction !== 'both' && 'Direction', entry.parkingStartsAt && 'Parking start',
    entry.sourceUrl && 'Source link', entry.detour && 'Detour', entry.accessNotes && 'Access notes'].filter(Boolean)
  return <fieldset className="restriction-entry" disabled={disabled}>
    <legend id={`restriction-${entry.id}`} tabIndex={-1}>Restriction {index + 1}</legend>
    <p className="restriction-kind">{kind}{entry.status === 'planned' ? '' : ` · ${statusNames[entry.status]}`}</p>
    <label>Location description<input value={entry.label} maxLength={160} onChange={e => onChange({ label: e.target.value })} /></label>
    <div className="basic-timing">
      <label>Impact<select value={entry.impact} onChange={e => onChange({ impact: e.target.value as Restriction['impact'] })}>{Object.entries(impactNames).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      <label>Restrictions start<input type="datetime-local" value={entry.startsAt} onChange={e => onChange({ startsAt: e.target.value })} /></label>
      <label>Restrictions end<input type="datetime-local" value={entry.endsAt} onChange={e => onChange({ endsAt: e.target.value })} /></label>
    </div>
    <details className="restriction-options">
      <summary>Advanced restriction options<span className="sr-only"> for restriction {index + 1}</span>
        {optionsSet.length > 0 && <span className="options-set">{optionsSet.join(', ')}</span>}
      </summary>
      <div className="disclosure-body">
        <div className="form-grid">
          <label>Status<select value={entry.status} onChange={e => onChange({ status: e.target.value as Restriction['status'] })}>{Object.entries(statusNames).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
          <label>Direction<select disabled={entry.geometry?.type === 'MultiLineString'} value={entry.direction} onChange={e => onChange({ direction: e.target.value as Restriction['direction'] })}><option value="both">Both directions</option><option value="from_to">Along the reference direction</option><option value="to_from">Against the reference direction</option></select></label>
        </div>
        <label>No parking from (optional)<input type="datetime-local" value={entry.parkingStartsAt} onChange={e => onChange({ parkingStartsAt: e.target.value })} /></label>
        <label>Public source URL (optional)<input type="url" maxLength={500} value={entry.sourceUrl} onChange={e => onChange({ sourceUrl: e.target.value })} /></label>
        <label>Public detour description (optional)<textarea rows={2} maxLength={400} value={entry.detour} onChange={e => onChange({ detour: e.target.value })} /></label>
        <label>Private access instructions (optional)<textarea rows={2} maxLength={800} value={entry.accessNotes} onChange={e => onChange({ accessNotes: e.target.value })} /></label>
        <button className="quiet" onClick={onRemove}>Remove restriction {index + 1} from draft</button>
      </div>
    </details>
  </fieldset>
}
function Sources({ sources }: { sources: Session['referenceSources'] }) {
  const [data, setData] = useState<Record<string, unknown> | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  return <section className="page"><p className="context">Engineering reference catalog</p><h1>Connect to source data</h1><p className="intro">Inspect the City’s public layer schema before selecting data for a project. Metadata inspection is read-only; it does not import records or establish reuse rights.</p>
    <h2>Downtown Fayetteville street reference</h2><p>The planner uses the DTA snapshot retrieved on {fayettevilleReference.retrievedOn} with 175 downtown street blocks and 127 intersections. <a href={fayettevilleReference.url} target="_blank" rel="noreferrer">View the City ArcGIS street layer</a>.</p>
    <h2>City and county street references</h2>
    <ul>{regions.flatMap(({ id, name, regionalRoads: catalog }) => catalog ? [<li key={id}>
      {name} ({catalog.count.toLocaleString('en-US')} segments). <a href={catalog.url} target="_blank" rel="noreferrer">{catalog.attribution}</a>.
    </li>] : [])}</ul>
    {!sources.length && <p className="notice">External source inspection is disabled in this synthetic hosted preview.</p>}<ul className="source-list">{sources.map(source => <li key={source.id}><div><h2>{source.name}</h2><a href={source.url} target="_blank" rel="noreferrer">View upstream ArcGIS layer</a><p className="hint">Provider: City of Fayetteville · Reuse rights unreviewed</p></div><button disabled={!!busy} onClick={async () => { setBusy(source.id); setError(''); setData(null); try { setData(await read(`/api/v1/reference-sources/${source.id}/metadata`)) } catch (e) { setError(message(e)) } finally { setBusy('') } }}>{busy === source.id ? 'Reading schema…' : 'Inspect metadata'}</button></li>)}</ul>
    {error && <p role="alert" className="error">{error}</p>}
    {data && <section className="metadata"><h2>Inspected metadata</h2><dl><dt>Layer</dt><dd>{String(data.name)}</dd><dt>Geometry</dt><dd>{String(data.geometryType)}</dd><dt>Native CRS identifier</dt><dd>{String(data.sourceCrs ?? 'Not advertised')}</dd><dt>Object ID field</dt><dd>{String(data.objectIdField ?? 'Not advertised')}</dd><dt>Pagination advertised</dt><dd>{data.supportsPagination ? 'Yes' : 'No'}</dd><dt>Retrieved</dt><dd>{String(data.retrievedAt)}</dd></dl><p className="notice">Native coordinates may use State Plane units. Do not read them as longitude/latitude. Inspection does not accept this layer into a plan.</p><details><summary>Inspect the sanitized schema JSON</summary><pre>{JSON.stringify(data, null, 2)}</pre></details></section>}
  </section>
}
function Developer({ hostedPreview = false }: { hostedPreview?: boolean }) {
  return <section className="page"><p className="context">Engineering integrations</p><h1>Build on reviewed plans</h1><p className="intro">This sandbox exposes published synthetic restrictions as JSON and GeoJSON, including stable feature IDs, local/UTC times and publication versions.</p>
    <h2>{hostedPreview ? 'Try the reader in this browser' : 'Try the public reader'}</h2><pre>{hostedPreview ? "await (await fetch('/api/v1/public/sandbox/closures?format=geojson')).json()" : 'curl "http://127.0.0.1:8788/api/v1/public/sandbox/closures?format=geojson"'}</pre>{hostedPreview && <p>This preview reader uses your browser’s workspace cookie. It does not publish plans across visitors or provide production machine access.</p>}<p>Save and explicitly publish a demonstration plan first. An empty response means there are no published restrictions for that query; it does not mean every street is open.</p><div className="actions"><a href="/api/v1/public/sandbox/closures?format=geojson" target="_blank" rel="noreferrer">Open GeoJSON</a><a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">Open API discovery document</a></div>
    <h2>Implemented in this sandbox</h2><ul><li>Revision-guarded saves and idempotent operation receipts.</li><li>Published snapshots that remain unchanged during draft edits.</li><li>Explicit public fields; private planning and access notes stay out.</li><li>Downtown Fayetteville, Fayetteville city limits, Cumberland County, and two synthetic regions are available for practice.</li></ul>
    <h2>Next integration work</h2><p>Production identity and scoped machine access, full ArcGIS imports, bbox/cursor catalogs, business/parcel/entrance joins, GIS-client acceptance and signed change subscriptions remain in the implementation backlog.</p>
  </section>
}

/** What a published site layout will show, and what it keeps private. */
function SiteLayoutReview({ layout, parkingRestriction }: { layout: SiteLayout; parkingRestriction: boolean }) {
  const spots = layout.items.filter(item => vendorKinds.has(item.kind))
  const assigned = spots.filter(item => item.vendor)
  const findings = reviewSiteLayout(layout, { parkingRestriction }).findings.length
  const privateDetails = layout.items.some(item => item.notes || item.sides || item.tables !== undefined || item.cooking !== undefined)
  return <div className="review-list site-review">
    <p><strong>{layout.name}</strong>: {layout.items.length} items, {spots.length} vendor spots, {assigned.length} with a vendor name{layout.anchor ? ', placed on the map' : ', not placed on the map'}.</p>
    {findings > 0 && <p className="notice">The spacing check reports {findings} {findings === 1 ? 'problem' : 'problems'}. Resolve {findings === 1 ? 'it' : 'them'} or confirm with the fire marshal before publishing.</p>}
    {assigned.length > 0 && <ul>{assigned.map(item => <li key={item.id}>{itemName(item)}: {item.vendor}</li>)}</ul>}
    <p className="hint">Vendor names and positions are published as shown.{privateDetails ? ' Item notes, tent sides, table counts and cooking stay private.' : ' Item notes stay private.'}</p>
  </div>
}
