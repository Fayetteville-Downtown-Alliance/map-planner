import { useEffect, useRef, useState } from 'react'
import { fayettevilleReference, fayettevilleRegionId, type Plan, type Region } from '@map-planner/domain'
import type { Handles, MapAdapter, MapOptions } from './maps/contract'
export type Engine = 'maplibre' | 'geoman' | 'openlayers'
// Keep import/creation branches separate: Vite's conditional-import preload
// optimization otherwise preloads MapLibre even for the OpenLayers path.
async function startMap(engine: Engine, options: MapOptions, active: () => boolean): Promise<MapAdapter | null> {
  if (engine === 'openlayers') {
    const module = await import('./maps/openlayers')
    if (!active()) return null
    return module.createMap(options)
  }
  const module = await import('./maps/maplibre')
  if (!active()) return null
  return module.createMap(options, engine === 'geoman')
}

export function PlanMap({ region, plan, engine = 'maplibre', handles = null, selectionId = '', onHandles = () => {} }: { region: Region; plan: Plan; engine?: Engine; handles?: Handles; selectionId?: string; onHandles?: (points: NonNullable<Handles>) => void }) {
  const container = useRef<HTMLDivElement>(null), adapter = useRef<MapAdapter | null>(null)
  const real = region.id === fayettevilleRegionId
  const callback = useRef(onHandles); callback.current = onHandles
  const snapshot = useRef({ plan, handles, selectionId }); snapshot.current = { plan, handles, selectionId }
  const [failure, setFailure] = useState(''), [ready, setReady] = useState(false)
  useEffect(() => {
    let disposed = false
    setFailure(''); setReady(false)
    const fail = () => { if (!disposed) setFailure('Map rendering is unavailable. The full restriction list and numeric limits below remain usable.') }
    const timeout = window.setTimeout(fail, 20_000)
    const start = performance.now()
    const target = container.current
    if (!target) return () => window.clearTimeout(timeout)
    void startMap(engine, { container: target, region,
      onReady: () => { if (!disposed) { window.clearTimeout(timeout); setReady(true); container.current?.setAttribute('data-ready-ms', String(Math.round(performance.now()-start))) } },
      onFailure: fail, onHandles: points => callback.current(points) }, () => !disposed).then(instance => {
      if (!instance) return
      if (disposed) { instance.dispose(); return }
      adapter.current = instance
      instance.update(snapshot.current)
    }).catch(fail)
    return () => { disposed = true; window.clearTimeout(timeout); adapter.current?.dispose(); adapter.current = null; target.replaceChildren(); target.classList.remove('maplibregl-map') }
  }, [region.id, engine])
  useEffect(() => { adapter.current?.update(snapshot.current) }, [plan, handles, selectionId])
  return <figure className="map-figure" data-map-engine={engine} data-map-state={failure ? 'failed' : ready ? 'ready' : 'loading'}>
    <div ref={container} className="map-canvas" role="region" aria-label={real ? 'Map of downtown Fayetteville reference streets and synthetic draft restrictions' : 'Illustrative map of synthetic reference roads and draft restrictions'} tabIndex={0} />
    {failure && <p role="status" className="map-fallback">{failure}</p>}
    <figcaption><span className="map-key" aria-hidden="true" /> {real ? <>Synthetic draft restrictions · Gray lines are real downtown Fayetteville reference streets from the <a href={fayettevilleReference.url} target="_blank" rel="noreferrer">City of Fayetteville ArcGIS Fay_streets layer</a>, a pinned snapshot dated {fayettevilleReference.retrievedOn}.</> : 'Draft restrictions · Gray lines are fictitious reference streets. No City or OSM geometry is loaded.'}</figcaption>
  </figure>
}
