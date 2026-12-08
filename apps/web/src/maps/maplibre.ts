import { LngLatBounds, Map, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl'
import { geometryParts, roadsFor } from '@map-planner/domain'
import { referenceFeatures, restrictions, siteColors, siteFeatures, vendorFeatures, type MapAdapter, type MapOptions, type MapSnapshot } from './contract'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Geoman } from '@geoman-io/maplibre-geoman-free'

export function createMap(options: MapOptions, editing = false): MapAdapter {
  setWorkerUrl(workerUrl)
  const map = new Map({ container: options.container, center: options.region.center, zoom: 15,
    style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#edf3f5' } }] },
    attributionControl: false, cooperativeGestures: true })
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
  map.on('click', event => options.onPlacePosition?.([event.lngLat.wrap().lng, event.lngLat.lat]))
  let disposed = false, loaded = false, geoman: Geoman | undefined, snapshot: MapSnapshot | undefined, previous = '', focusedId = '', queue = Promise.resolve()
  let handleUpdate = 0, fitted = false
  let shownRoads = roadsFor(options.region)
  const update = () => {
    if (!loaded || disposed || !snapshot) return
    if (snapshot.referenceRoads && shownRoads !== snapshot.referenceRoads) {
      shownRoads = snapshot.referenceRoads
      ;(map.getSource('reference') as GeoJSONSource).setData(referenceFeatures(shownRoads))
    }
    ;(map.getSource('restrictions') as GeoJSONSource).setData(restrictions(snapshot.plan))
    ;(map.getSource('vendors') as GeoJSONSource).setData(vendorFeatures(snapshot.plan))
    ;(map.getSource('site') as GeoJSONSource).setData(siteFeatures(snapshot.plan))
    map.setFilter('site-selected', ['==', ['id'], snapshot.plan.siteSelectionId ?? ''])
    const { focusId, plan } = snapshot
    const active = [...plan.entries.filter(entry => entry.status !== 'cancelled'), ...(plan.placements ?? []),
      ...(plan.site?.features ?? []).filter(feature => feature.id === 'site-boundary').map(feature => ({ id: feature.id, geometry: { type: 'LineString' as const, coordinates: feature.geometry.coordinates[0] } }))].filter(entry => entry.geometry)
    const added = focusId && focusId !== focusedId ? active.find(entry => entry.id === focusId)?.geometry : null
    const coverage = added ? [added] : options.fitRestrictions && !fitted ? active.flatMap(entry => entry.geometry ?? []) : []
    if (coverage.length) {
      fitted = true
      if (added) focusedId = focusId
      const bounds = new LngLatBounds()
      coverage.forEach(geometry => geometryParts(geometry).flat().forEach(point => bounds.extend(point)))
      const siteOnly = added ? focusId === 'site-boundary' : coverage.length === 1 && !!plan.site?.features.length && active.length === 1
      map.fitBounds(bounds, { padding: 28, maxZoom: siteOnly ? 20 : 16, duration: 0 })
    }
    const next = JSON.stringify([snapshot.selectionId, snapshot.handles])
    if (geoman && next !== previous) {
      previous = next
      const updateId = ++handleUpdate
      const handles = snapshot.handles
      const instance = geoman
      options.container.setAttribute('aria-busy', 'true')
      queue = queue.then(async () => {
        if (disposed || updateId !== handleUpdate) return
        await instance.disableGlobalDragMode()
        await instance.features.deleteAll()
        if (disposed || updateId !== handleUpdate) return
        if (handles) {
          await instance.features.importGeoJson({ type: 'FeatureCollection', features: handles.map((p, i) => ({ type: 'Feature', id: `limit-${i}`, geometry: { type: 'Point', coordinates: p }, properties: { limitIndex: i } })) })
          if (!disposed && updateId === handleUpdate) await instance.enableGlobalDragMode()
        }
        if (!disposed && updateId === handleUpdate) options.container.setAttribute('aria-busy', 'false')
      }).catch(() => {
        if (!disposed && updateId === handleUpdate) {
          options.container.setAttribute('aria-busy', 'false')
          options.onFailure()
        }
      })
    }
  }
  map.on('load', () => {
    if (disposed) return
    map.addSource('reference', { type: 'geojson', data: referenceFeatures(shownRoads) })
    map.addLayer({ id: 'reference-line', type: 'line', source: 'reference', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#9aaeb5', 'line-width': 6 } })
    const kindColor = (index: 0 | 1) => ['match', ['get', 'kind'], ...Object.entries(siteColors).flatMap(([kind, colors]) => [kind, colors[index]]), '#5f7178'] as unknown as string
    map.addSource('site', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: undefined })
    map.addLayer({ id: 'site-fill', type: 'fill', source: 'site', paint: { 'fill-color': kindColor(0) } })
    map.addLayer({ id: 'site-line', type: 'line', source: 'site', paint: { 'line-color': kindColor(1), 'line-width': 1.5 } })
    map.addLayer({ id: 'site-selected', type: 'line', source: 'site', filter: ['==', ['id'], ''], paint: { 'line-color': '#0b63ce', 'line-width': 4 } })
    map.addSource('restrictions', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
    map.addLayer({ id: 'restriction-line', type: 'line', source: 'restrictions', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#b83f27', 'line-width': 8, 'line-dasharray': [2, 1] } })
    map.addLayer({ id: 'restriction-point', type: 'circle', source: 'restrictions', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': '#b83f27', 'circle-radius': 10, 'circle-stroke-width': 3, 'circle-stroke-color': '#fff' } })
    map.addSource('vendors', { type: 'geojson', data: vendorFeatures({ entries: [] }) })
    map.addLayer({ id: 'vendor-point', type: 'circle', source: 'vendors', paint: { 'circle-color': '#fff', 'circle-radius': 8, 'circle-stroke-width': 4, 'circle-stroke-color': '#1b5783' } })
    loaded = true; update()
    if (!editing) { options.onReady(); return }
    void import('./geoman').then(async ({ createGeoman }) => {
      if (disposed) return
      const instance = createGeoman(map); geoman = instance
      await instance.waitForGeomanLoaded()
      if (disposed) return
      instance.setGlobalEventsListener(event => {
        if (event.name !== 'gm:dragend') return
        const points = instance.features.exportGeoJson().features.filter(f => f.geometry.type === 'Point').sort((a, b) => Number(a.properties?.limitIndex) - Number(b.properties?.limitIndex))
        if (points.length === 2 && points.every(f => f.geometry.type === 'Point')) {
          previous = ''
          options.onHandles(points.map(f => (f.geometry as GeoJSON.Point).coordinates) as [number[], number[]])
          update() // Restore the last canonical snapshot if the consumer rejects a gesture.
        }
      })
      update(); await queue
      if (!disposed) options.onReady()
    }).catch(() => { if (!disposed) options.onFailure() })
  })
  map.on('error', () => { if (!disposed) options.onFailure() })
  return { update(value) { snapshot = value; update() }, dispose() { disposed = true; options.container.removeAttribute('aria-busy'); if (geoman) void geoman.destroy({ removeSources: false }).catch(() => {}); map.remove() } }
}
