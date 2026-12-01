import { useEffect, useMemo, useRef, useState } from 'react'
import { fayettevilleReference, fayettevilleRegionId, geometryParts, type Geometry, type Region, type Road } from '@map-planner/domain'
import { readRegionalRoads } from './api'
import type { Handles, MapAdapter, MapOptions, MapPlan } from './maps/contract'
export type Engine = 'maplibre' | 'geoman' | 'openlayers'
// Keep import/creation branches separate: Vite's conditional-import preload
// optimization otherwise preloads MapLibre even for the OpenLayers path.
async function startMap(engine: Engine, options: MapOptions, active: () => boolean): Promise<MapAdapter | null> {
  if (engine === 'openlayers') {
    if (!document.createElement('canvas').getContext('2d')) throw new Error('Canvas is unavailable')
    const module = await import('./maps/openlayers')
    if (!active()) return null
    return module.createMap(options)
  }
  const module = await import('./maps/maplibre')
  if (!active()) return null
  return module.createMap(options, engine === 'geoman')
}

function regionalViewport(region: Region, geometry?: Geometry): string {
  const points = geometry ? geometryParts(geometry).flat() : []
  const [x, y] = points[Math.floor(points.length / 2)] ?? region.center
  const padding = .008
  return [x - padding, y - padding, x + padding, y + padding].map(value => value.toFixed(5)).join(',')
}

const emptyReferences: Road[] = []

export function PlanMap({ region, plan, engine = 'maplibre', purpose = 'draft', handles = null, selectionId = '', focusId = '', fullReference, onHandles = () => {} }: {
  region: Region
  plan: MapPlan
  engine?: Engine
  purpose?: 'draft' | 'publication' | 'route-preview'
  handles?: Handles
  selectionId?: string
  focusId?: string
  fullReference?: Road
  onHandles?: (points: NonNullable<Handles>) => void
}) {
  const container = useRef<HTMLDivElement>(null), adapter = useRef<MapAdapter | null>(null)
  const real = region.id === fayettevilleRegionId
  const catalog = region.regionalRoads
  const restrictionsLabel = purpose === 'route-preview' ? 'Selected route preview'
    : purpose === 'publication' ? 'Published practice restrictions' : 'Draft practice restrictions'
  const callback = useRef(onHandles); callback.current = onHandles
  const mapped = plan.entries.filter(entry => entry.status !== 'cancelled' && entry.geometry)
  const focused = mapped.find(entry => entry.id === (selectionId || focusId)) ?? mapped[0]
  const bbox = catalog ? regionalViewport(region, fullReference?.geometry ?? focused?.geometry) : ''
  const [mapRetry, setMapRetry] = useState(0)
  const mapKey = JSON.stringify([region.id, bbox, mapRetry])
  const [nearby, setNearby] = useState<{ key: string; roads: Road[] | null } | null>(null)
  useEffect(() => {
    if (!bbox) return
    const controller = new AbortController()
    void readRegionalRoads(region.id, { bbox }, controller.signal).then(({ roads }) => {
      if (!controller.signal.aborted) setNearby({ key: mapKey, roads })
    }).catch(() => {
      if (!controller.signal.aborted) setNearby({ key: mapKey, roads: null })
    })
    return () => controller.abort()
  }, [bbox, mapKey, region.id])

  const matchingWindow = nearby?.key === mapKey ? nearby : null
  const localRoads = matchingWindow?.roads ?? emptyReferences
  const referenceRoads = useMemo(() => {
    if (!catalog) return undefined
    return fullReference && !localRoads.some(road => road.id === fullReference.id)
      ? [...localRoads, fullReference] : localRoads
  }, [catalog, fullReference, localRoads])
  const snapshot = useRef({ plan, handles, selectionId, focusId, referenceRoads })
  snapshot.current = { plan, handles, selectionId, focusId: catalog && selectionId ? selectionId : focusId, referenceRoads }
  const [failure, setFailure] = useState(''), [ready, setReady] = useState(false)
  useEffect(() => {
    let disposed = false
    setFailure(''); setReady(false)
    const fail = () => { if (!disposed) setFailure(purpose === 'route-preview'
      ? 'Map rendering is unavailable. Review the named street limits and coverage below.'
      : purpose === 'publication'
      ? 'Map rendering is unavailable. The written restrictions are available below.'
      : 'Map rendering is unavailable. The full restriction list and numeric limits below remain usable.') }
    const timeout = window.setTimeout(fail, 20_000)
    const start = performance.now()
    const target = container.current
    if (!target) return () => window.clearTimeout(timeout)
    void startMap(engine, { container: target, region, fitRestrictions: purpose === 'publication' || !!catalog,
      onReady: () => { if (!disposed) { window.clearTimeout(timeout); setReady(true); container.current?.setAttribute('data-ready-ms', String(Math.round(performance.now()-start))) } },
      onFailure: fail, onHandles: points => callback.current(points) }, () => !disposed).then(instance => {
      if (!instance) return
      if (disposed) { instance.dispose(); return }
      adapter.current = instance
      instance.update(snapshot.current)
    }).catch(fail)
    return () => { disposed = true; window.clearTimeout(timeout); adapter.current?.dispose(); adapter.current = null; target.replaceChildren(); target.classList.remove('maplibregl-map') }
  }, [region.id, engine, purpose])
  useEffect(() => { adapter.current?.update(snapshot.current) }, [plan, handles, selectionId, focusId, referenceRoads])
  return <figure className="map-figure" data-map-purpose={purpose} data-map-engine={engine} data-map-state={failure ? 'failed' : ready ? 'ready' : 'loading'}>
    <div ref={container} className="map-canvas" role="region" aria-label={`${restrictionsLabel} in ${region.name}`} tabIndex={0} />
    {failure && <p role="status" className="map-fallback">{failure}</p>}
    {catalog && matchingWindow && matchingWindow.roads === null && <div className="actions">
      <p role="status">Nearby reference streets could not load.</p>
      <button type="button" onClick={() => setMapRetry(value => value + 1)}>Retry map streets</button>
    </div>}
    <figcaption><span className="map-key" aria-hidden="true" /> {restrictionsLabel}. {catalog
      ? <>Nearby reference streets are provided by <a href={catalog.url} target="_blank" rel="noreferrer">{catalog.attribution}</a> ({catalog.edition}).</>
      : real ? <>Gray lines are real downtown Fayetteville reference streets from the <a href={fayettevilleReference.url} target="_blank" rel="noreferrer">City of Fayetteville ArcGIS Fay_streets layer</a>, a pinned snapshot dated {fayettevilleReference.retrievedOn}.</> : 'Gray lines are fictitious reference streets.'}</figcaption>
  </figure>
}
