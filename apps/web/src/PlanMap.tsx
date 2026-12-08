import { useEffect, useMemo, useRef, useState } from 'react'
import { fayettevilleReference, fayettevilleRegionId, geometryParts, type Geometry, type Region, type Road } from '@map-planner/domain'
import { readRegionalRoads } from './api'
import type { Handles, LimitPoints, MapAdapter, MapOptions, MapPlan } from './maps/contract'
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
const emptyPlacements: NonNullable<MapPlan['placements']> = []

export function PlanMap({ region, plan, engine = 'maplibre', purpose = 'draft', handles = null, selectionId = '', focusId = '', fullReference, pickPoints, onPickPosition, onPlacePosition, onHandles = () => {} }: {
  region: Region
  plan: MapPlan
  engine?: Engine
  purpose?: 'draft' | 'publication' | 'route-preview'
  handles?: Handles
  selectionId?: string
  focusId?: string
  fullReference?: Road
  pickPoints?: LimitPoints
  onPickPosition?: MapOptions['onPickPosition']
  onPlacePosition?: MapOptions['onPlacePosition']
  onHandles?: (points: NonNullable<Handles>) => void
}) {
  const container = useRef<HTMLDivElement>(null), adapter = useRef<MapAdapter | null>(null)
  const real = region.id === fayettevilleRegionId
  const catalog = region.regionalRoads
  const picking = !!onPickPosition
  const restrictionsLabel = picking ? 'Street limits preview' : purpose === 'route-preview' ? 'Selected route preview'
    : purpose === 'publication' ? (plan.placements?.length ? 'Published practice plan' : 'Published practice restrictions') : 'Draft practice restrictions'
  const callback = useRef(onHandles); callback.current = onHandles
  const picker = useRef(onPickPosition); picker.current = onPickPosition
  const place = useRef(onPlacePosition); place.current = onPlacePosition
  const streetGuide = picking ? fullReference : undefined
  const mapped = plan.entries.filter(entry => entry.status !== 'cancelled' && entry.geometry)
  const sites = plan.placements ?? emptyPlacements
  const focused = [...mapped, ...sites].find(entry => entry.id === (selectionId || focusId)) ?? mapped[0] ?? sites.find(site => site.geometry)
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
    return fullReference && !picking && !localRoads.some(road => road.id === fullReference.id)
      ? [...localRoads, fullReference] : localRoads
  }, [catalog, fullReference, localRoads, picking])
  const snapshot = useRef({ plan, handles, selectionId, focusId, referenceRoads, streetGuide, limitPoints: pickPoints })
  snapshot.current = { plan, handles, selectionId, focusId: catalog && selectionId ? selectionId : focusId, referenceRoads, streetGuide, limitPoints: pickPoints }
  const [failure, setFailure] = useState(''), [ready, setReady] = useState(false)
  useEffect(() => {
    let disposed = false
    setFailure(''); setReady(false)
    const fail = () => { if (!disposed) setFailure(picking ? 'Map rendering is unavailable. Use the From and To fields to choose limits.' : purpose === 'route-preview'
      ? 'Map rendering is unavailable. Review the named street limits and coverage below.'
      : purpose === 'publication'
      ? 'Map rendering is unavailable. The written restrictions are available below.'
      : 'Map rendering is unavailable. You can still review and edit the written restrictions.') }
    const timeout = window.setTimeout(fail, 20_000)
    const start = performance.now()
    const target = container.current
    if (!target) return () => window.clearTimeout(timeout)
    void startMap(engine, { container: target, region, fitRestrictions: purpose !== 'route-preview' || !!catalog,
      onPlacePosition: point => place.current?.(point),
      onPickPosition: picking ? (point, tolerance) => picker.current?.(point, tolerance) : undefined,
      onReady: () => { if (!disposed) { window.clearTimeout(timeout); setReady(true); container.current?.setAttribute('data-ready-ms', String(Math.round(performance.now()-start))) } },
      onFailure: fail, onHandles: points => callback.current(points) }, () => !disposed).then(instance => {
      if (!instance) return
      if (disposed) { instance.dispose(); return }
      adapter.current = instance
      instance.update(snapshot.current)
    }).catch(fail)
    return () => { disposed = true; window.clearTimeout(timeout); adapter.current?.dispose(); adapter.current = null; target.replaceChildren(); target.classList.remove('maplibregl-map') }
  }, [region.id, engine, purpose, picking])
  useEffect(() => { adapter.current?.update(snapshot.current) }, [plan, handles, selectionId, focusId, referenceRoads, streetGuide, pickPoints])
  return <figure className="map-figure" data-site-items={plan.site?.features.length ? plan.site.features.length - 1 : undefined} data-map-purpose={purpose} data-map-engine={engine} data-map-state={failure ? 'failed' : ready ? 'ready' : 'loading'}>
    <div ref={container} className="map-canvas" role="region" aria-label={`${restrictionsLabel} in ${region.name}`} tabIndex={0} />
    {failure && <p role="status" className="map-fallback">{failure}</p>}
    {catalog && matchingWindow && matchingWindow.roads === null && <div className="actions">
      <p role="status">Nearby reference streets could not load.</p>
      <button type="button" onClick={() => setMapRetry(value => value + 1)}>Retry map streets</button>
    </div>}
    <figcaption><span className={picking && !mapped.length ? 'map-key street-guide-key' : 'map-key'} aria-hidden="true" /> {restrictionsLabel}. {catalog
      ? <>Street data from <a href={catalog.url} target="_blank" rel="noreferrer">{catalog.attribution}</a>.</>
      : real ? <>Gray lines are real downtown Fayetteville reference streets from the <a href={fayettevilleReference.url} target="_blank" rel="noreferrer">City of Fayetteville ArcGIS Fay_streets layer</a>, a pinned snapshot dated {fayettevilleReference.retrievedOn}.</> : 'Gray lines are fictitious reference streets.'}
      {sites.some(site => site.geometry) && <span className="vendor-map-legend"><span className="vendor-map-key" aria-hidden="true" />Vendor locations</span>}
      {!!plan.site?.features.length && <span className="vendor-map-legend"><span className="site-map-key" aria-hidden="true" />Site layout: {plan.site.features.length - 1} items{purpose === 'publication' ? '' : '. Select one on the map to edit it below'}.</span>}
    </figcaption>
  </figure>
}
