import { useEffect, useRef, useState } from 'react'
import { fayettevilleReference, fayettevilleRegionId, type Region } from '@map-planner/domain'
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

export function PlanMap({ region, plan, engine = 'maplibre', purpose = 'draft', handles = null, selectionId = '', focusId = '', onHandles = () => {} }: { region: Region; plan: MapPlan; engine?: Engine; purpose?: 'draft' | 'publication' | 'route-preview'; handles?: Handles; selectionId?: string; focusId?: string; onHandles?: (points: NonNullable<Handles>) => void }) {
  const container = useRef<HTMLDivElement>(null), adapter = useRef<MapAdapter | null>(null)
  const real = region.id === fayettevilleRegionId
  const restrictionsLabel = purpose === 'route-preview' ? 'Selected route preview'
    : purpose === 'publication' ? 'Published practice restrictions' : 'Synthetic draft restrictions'
  const callback = useRef(onHandles); callback.current = onHandles
  const snapshot = useRef({ plan, handles, selectionId, focusId }); snapshot.current = { plan, handles, selectionId, focusId }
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
    void startMap(engine, { container: target, region, fitRestrictions: purpose === 'publication',
      onReady: () => { if (!disposed) { window.clearTimeout(timeout); setReady(true); container.current?.setAttribute('data-ready-ms', String(Math.round(performance.now()-start))) } },
      onFailure: fail, onHandles: points => callback.current(points) }, () => !disposed).then(instance => {
      if (!instance) return
      if (disposed) { instance.dispose(); return }
      adapter.current = instance
      instance.update(snapshot.current)
    }).catch(fail)
    return () => { disposed = true; window.clearTimeout(timeout); adapter.current?.dispose(); adapter.current = null; target.replaceChildren(); target.classList.remove('maplibregl-map') }
  }, [region.id, engine, purpose])
  useEffect(() => { adapter.current?.update(snapshot.current) }, [plan, handles, selectionId, focusId])
  return <figure className="map-figure" data-map-purpose={purpose} data-map-engine={engine} data-map-state={failure ? 'failed' : ready ? 'ready' : 'loading'}>
    <div ref={container} className="map-canvas" role="region" aria-label={`${restrictionsLabel} in ${region.name}`} tabIndex={0} />
    {failure && <p role="status" className="map-fallback">{failure}</p>}
    <figcaption><span className="map-key" aria-hidden="true" /> {restrictionsLabel}. {real ? <>Gray lines are real downtown Fayetteville reference streets from the <a href={fayettevilleReference.url} target="_blank" rel="noreferrer">City of Fayetteville ArcGIS Fay_streets layer</a>, a pinned snapshot dated {fayettevilleReference.retrievedOn}.</> : 'Gray lines are fictitious reference streets.'}</figcaption>
  </figure>
}
