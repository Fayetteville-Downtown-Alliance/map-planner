import { useEffect, useMemo, useState } from 'react'
import { anchorFor, clippedGeometry, fractionAt, referenceRoadFor, type Plan, type Region, type Restriction, type Road } from '@map-planner/domain'
import { PlanMap, type Engine } from './PlanMap'
import { readRegionalRoads } from './api'
import type { Handles, MapPlan } from './maps/contract'

export function ReferenceWorkbench({ region, plan, focusId, disabled, revision, placement, site, siteSelectionId, onPlacePosition, onCancelPlacement, onChange }: { region: Region; plan: Plan; focusId: string; disabled: boolean; revision: number; placement?: string; site?: MapPlan['site']; siteSelectionId?: string; onPlacePosition?(point: [number, number]): void; onCancelPlacement(): void; onChange(id: string, patch: Partial<Restriction>): void }) {
  const [toolsOpen, setToolsOpen] = useState(() => ['geoman', 'maplibre', 'openlayers'].includes(new URLSearchParams(window.location.search).get('map') ?? ''))
  const [engine, setEngine] = useState<Engine>(() => { const value = new URLSearchParams(window.location.search).get('map'); return value === 'geoman' || value === 'maplibre' ? value : 'openlayers' }), [id, setId] = useState('')
  const [start, setStart] = useState('0'), [end, setEnd] = useState('100'), [error, setError] = useState('')
  const [undo, setUndo] = useState<{ id: string; patch: Partial<Restriction> } | null>(null)
  const catalog = region.regionalRoads
  const ids = catalog
    ? [...new Set(plan.entries.filter(entry => entry.reference?.sourceId === catalog.sourceId &&
      entry.reference.datasetVersion === region.referenceVersion).map(entry => entry.referenceId))].sort().join(',')
    : ''
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([region.id, ids, retry])
  const [fetched, setFetched] = useState<{ key: string; roads: Map<string, Road> | null } | null>(null)
  useEffect(() => {
    if (!ids || !toolsOpen) return
    const controller = new AbortController()
    void readRegionalRoads(region.id, { ids }, controller.signal).then(({ roads }) => {
      if (!controller.signal.aborted) setFetched({ key, roads: new Map(roads.map(road => [road.id, road])) })
    }).catch(() => {
      if (!controller.signal.aborted) setFetched({ key, roads: null })
    })
    return () => controller.abort()
  }, [ids, key, region.id, toolsOpen])
  const source = fetched?.key === key ? fetched : null
  const editable = useMemo(() => plan.entries.flatMap(entry => {
    const road = catalog ? source?.roads?.get(entry.referenceId) : referenceRoadFor(region, entry.referenceId)
    if (road?.geometry.type !== 'LineString') return []
    if (catalog && (entry.reference?.sourceId !== catalog.sourceId || entry.reference?.datasetVersion !== region.referenceVersion)) return []
    return [{ entry, road }]
  }), [catalog, region, plan.entries, source])
  const { entry, road } = editable.find(option => option.entry.id === id) ?? {}
  const reset = () => { setStart(String((entry?.reference?.startFraction ?? 0)*100)); setEnd(String((entry?.reference?.endFraction ?? 1)*100)); setError('') }
  useEffect(reset, [id, entry?.reference, revision])
  useEffect(() => { setUndo(null) }, [revision])
  let preview: { reference: NonNullable<Restriction['reference']>; geometry: NonNullable<Restriction['geometry']> } | null = null
  if (toolsOpen && road && entry && start.trim() && end.trim()) {
    try {
      const reference = anchorFor(region, road, Number(start)/100, Number(end)/100)
      preview = { reference, geometry: clippedGeometry(road, reference) }
    } catch { /* Keep incomplete numeric inputs available; Apply explains the constraint. */ }
  }
  const handles: Handles = !disabled && preview?.geometry.type === 'LineString' && engine !== 'maplibre' ? [preview.geometry.coordinates[0], preview.geometry.coordinates.at(-1)!] : null
  const displayPlan = preview ? { ...plan, entries: plan.entries.map(e => e.id === id ? { ...e, ...preview } : e) } : plan
  const onHandles = (points: NonNullable<Handles>) => {
    if (disabled || !road || !preview) return
    const limits = points.map(p => fractionAt(road, preview!.reference.measurementCRS, p))
    if (limits.some(l => l.distanceMetres > 25) || limits[0].fraction >= limits[1].fraction) {
      setError('Keep both limits within 25 metres of this selected road, with start before end. The gesture was not applied.'); return
    }
    setStart(String(Number((limits[0].fraction*100).toFixed(4)))); setEnd(String(Number((limits[1].fraction*100).toFixed(4)))); setError('')
  }
  return <section className="draft-map" aria-labelledby="draft-map-heading">
    <h2 id="draft-map-heading" tabIndex={-1}>Draft map</h2>
    {placement && <div className="map-placement">
      <p role="status">Choose a point on the map for {placement}.</p>
      <button type="button" onClick={onCancelPlacement}>Cancel map placement</button>
    </div>}
    <PlanMap region={region} plan={site ? { ...displayPlan, site, siteSelectionId } : displayPlan} engine={engine} focusId={focusId} handles={handles} selectionId={toolsOpen ? entry?.id ?? '' : ''} fullReference={toolsOpen && catalog ? road : undefined} onHandles={onHandles} onPlacePosition={onPlacePosition} />
    <details className="map-tools" open={toolsOpen} onToggle={event => setToolsOpen(event.currentTarget.open)}>
    <summary>Advanced map tools</summary>
    <div className="form-grid"><label>Map renderer<select value={engine} onChange={e => setEngine(e.target.value as Engine)}><option value="maplibre">MapLibre · current viewer</option><option value="geoman">MapLibre + Geoman Free · comparison</option><option value="openlayers">OpenLayers · reference limits</option></select></label>
      <label>Edit reference limits<select value={id} disabled={disabled} onChange={e => setId(e.target.value)}><option value="">View plan without editing limits</option>{editable.map(({ entry }) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}</select></label></div>
    {ids && !source && <p className="hint" role="status">Loading full source segments for reference limits…</p>}
    {ids && source && (!source.roads || source.roads.size < ids.split(',').length) && <div className="actions">
      <p role="status">Some full source segments are unavailable. Their saved geometry remains visible.</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>Retry source segments</button>
    </div>}
    {catalog && plan.entries.some(item => item.reference && item.reference.datasetVersion !== region.referenceVersion) &&
      <p className="hint">A restriction uses an earlier road catalog edition. Review its saved limits before changing the source.</p>}
    {road && entry && <fieldset disabled={disabled} className="limit-editor"><legend>Partial limits · {entry.label}</legend>
      <p>Percentages follow the reference’s stored direction, including reversed roads. The curve is retained between both limits. Map changes are previews until you apply them.</p>
      <div className="form-grid"><label>Start along reference (%)<input type="number" min="0" max="100" step="any" value={start} onChange={e => setStart(e.target.value)} /></label><label>End along reference (%)<input type="number" min="0" max="100" step="any" value={end} onChange={e => setEnd(e.target.value)} /></label></div>
      <p className="hint">{engine === 'maplibre' ? 'Use numeric limits here, or choose a comparison renderer to drag the two handles.' : 'Drag a limit near the selected road to project it onto that reference, or enter percentages above.'} Coordinates and transformations are illustrative, not survey grade.</p>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><button onClick={() => { if (!preview) { setError('Enter start and end within 0–100%, with start before end.'); return } setUndo({ id: entry.id, patch: { reference: entry.reference, geometry: entry.geometry } }); onChange(entry.id, preview); setError('') }}>Apply limits to draft</button><button onClick={reset}>Cancel limit preview</button><button disabled={!undo} onClick={() => { if (undo) { onChange(undo.id, undo.patch); setUndo(null); setError('') } }}>Undo last applied limits</button></div>
    </fieldset>}
    </details>
  </section>
}
