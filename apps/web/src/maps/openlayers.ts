import Map from 'ol/Map.js'
import View from 'ol/View.js'
import GeoJSON from 'ol/format/GeoJSON.js'
import Modify from 'ol/interaction/Modify.js'
import Snap from 'ol/interaction/Snap.js'
import VectorLayer from 'ol/layer/Vector.js'
import VectorSource from 'ol/source/Vector.js'
import Feature from 'ol/Feature.js'
import Point from 'ol/geom/Point.js'
import { extend as extendExtent } from 'ol/extent.js'
import { fromLonLat, getPointResolution, toLonLat } from 'ol/proj.js'
import { Circle, Fill, Stroke, Style, Text } from 'ol/style.js'
import { roadsFor } from '@map-planner/domain'
import { referenceFeatures, restrictions, siteColors, siteFeatures, vendorFeatures, type MapAdapter, type MapOptions } from './contract'
import 'ol/ol.css'

export function createMap(options: MapOptions): MapAdapter {
  const format = new GeoJSON({ featureProjection: 'EPSG:3857' })
  let shownRoads = roadsFor(options.region)
  const reference = new VectorSource({ features: format.readFeatures(referenceFeatures(shownRoads)) })
  const roadStyle = new Style({ stroke: new Stroke({ color: '#9aaeb5', width: 6 }) })
  const labelStyles: Record<string, Style> = {}
  // Labels exist only for real reference streets; synthetic fixtures keep the plain gray style.
  const referenceStyle = (feature: { get(key: string): unknown }) => {
    const name = feature.get('streetName')
    if (typeof name !== 'string' || !name) return roadStyle
    return labelStyles[name] ??= new Style({ stroke: roadStyle.getStroke()!, text: new Text({ text: name, placement: 'line', overflow: false, font: '12px sans-serif', fill: new Fill({ color: '#153c41' }), stroke: new Stroke({ color: '#fff', width: 3 }) }) })
  }
  const vendorMarker = new Circle({ radius: 8, declutterMode: 'none', fill: new Fill({ color: '#fff' }), stroke: new Stroke({ color: '#1b5783', width: 4 }) })
  const vendorStyle = new Style({ image: vendorMarker, text: new Text({
    font: 'bold 12px sans-serif', offsetY: -16, fill: new Fill({ color: '#183c58' }), stroke: new Stroke({ color: '#fff', width: 4 }),
  }) })
  const draft = new VectorSource(), vendors = new VectorSource(), site = new VectorSource(), handles = new VectorSource<Feature<Point>>()
  let siteSelection = ''
  const siteStyles: Record<string, Style> = {}
  const siteLabel = new Text({ font: 'bold 11px sans-serif', overflow: false, fill: new Fill({ color: '#1f2d33' }), stroke: new Stroke({ color: '#fff', width: 3 }) })
  const selectedStyle = new Style({ stroke: new Stroke({ color: '#0b63ce', width: 4 }), zIndex: 10 })
  // Labels only where there is room: tents and trucks once zoomed in, areas and buildings a little earlier.
  const labelled = (kind: string, resolution: number) => ['activity', 'building', 'street'].includes(kind) ? resolution < 1.2
    : ['tent', 'food-truck', 'seating', 'keep-clear', 'dumpster', 'entrance'].includes(kind) ? resolution < .35 : false
  const siteStyle = (feature: { get(key: string): unknown; getId(): unknown }, resolution: number) => {
    const kind = String(feature.get('kind'))
    const base = siteStyles[kind] ??= new Style({ fill: new Fill({ color: siteColors[kind]?.[0] ?? 'rgba(0,0,0,0)' }), stroke: new Stroke({ color: siteColors[kind]?.[1] ?? '#5f7178', width: kind === 'boundary' ? 2 : 1.5, lineDash: kind === 'keep-clear' || kind === 'activity' ? [6, 4] : undefined }) })
    const styles = [base]
    if (labelled(kind, resolution)) {
      const label = String(feature.get('label') ?? ''), vendor = feature.get('vendor')
      styles.push(new Style({ text: siteLabel.clone(), zIndex: 5 }))
      styles[1].getText()!.setText(kind === 'tent' ? label.replace(/^Tent /, '') + (vendor && resolution < .2 ? `\n${String(vendor)}` : '') : label)
    }
    if (feature.getId() === siteSelection) styles.push(selectedStyle)
    return styles
  }
  const street = new VectorSource(), limitPoints = new VectorSource<Feature<Point>>()
  const markerStyles = ['Start', 'End'].map(text => new Style({
    image: new Circle({ radius: 7, fill: new Fill({ color: '#153c41' }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
    text: new Text({ text, offsetY: -17, font: 'bold 12px sans-serif', fill: new Fill({ color: '#153c41' }), stroke: new Stroke({ color: '#fff', width: 4 }) }),
  }))
  const red = new Style({ stroke: new Stroke({ color: '#b83f27', width: 8, lineDash: [12, 6] }), image: new Circle({ radius: 10, fill: new Fill({ color: '#b83f27' }), stroke: new Stroke({ color: '#fff', width: 3 }) }) })
  const map = new Map({ target: options.container, layers: [
    new VectorLayer({ source: reference, style: referenceStyle, declutter: !!options.region.regionalRoads || shownRoads.some(road => !!road.streetName) }),
    new VectorLayer({ source: site, style: siteStyle, declutter: 'site' }),
    new VectorLayer({ source: street, style: new Style({ stroke: new Stroke({ color: '#28618c', width: 6 }) }) }),
    new VectorLayer({ source: draft, style: red }),
    new VectorLayer({ source: vendors, declutter: 'vendors', style: feature => {
      const label = String(feature.get('label') ?? '')
      vendorStyle.getText()!.setText(label.length > 24 ? `${label.slice(0, 23)}…` : label)
      return vendorStyle
    } }),
    new VectorLayer({ source: limitPoints, style: feature => markerStyles[Number(feature.getId())] }),
    new VectorLayer({ source: handles, style: new Style({ image: new Circle({ radius: 12, fill: new Fill({ color: '#153c41' }), stroke: new Stroke({ color: '#fff', width: 3 }) }) }) }),
  ], view: new View({ center: fromLonLat(options.region.center), zoom: 16 }), controls: [] })
  let canonicalHandles: import('./contract').Handles = null
  const modify = new Modify({ source: handles, pixelTolerance: 18, deleteCondition: () => false })
  map.on('singleclick', event => {
    const point = toLonLat(event.coordinate) as [number, number]
    options.onPlacePosition?.(point)
    if (options.onPickPosition) {
      const view = map.getView()
      const resolution = view.getResolution()!
      const metres = getPointResolution(view.getProjection(), resolution, event.coordinate, 'm')
      options.onPickPosition(point, Math.min(60, 20 * metres))
    }
  })
  if (!options.onPickPosition) {
    map.addInteraction(modify)
    map.addInteraction(new Snap({ source: reference, pixelTolerance: 12 }))
  }
  modify.on('modifyend', () => {
    const features = handles.getFeatures().sort((a, b) => String(a.getId()).localeCompare(String(b.getId())))
    if (features.length === 2) {
      const points = features.map(f => toLonLat(f.getGeometry()!.getCoordinates())) as [number[], number[]]
      // Restore canonical positions even when the consumer rejects the gesture.
      canonicalHandles?.forEach((p, i) => features[i].getGeometry()!.setCoordinates(fromLonLat(p)))
      options.onHandles(points)
    }
  })
  map.once('rendercomplete', options.onReady)
  let previous = ''
  let fitted = false, focusedId = '', streetId = ''
  return {
    update(snapshot) {
      if (snapshot.referenceRoads && shownRoads !== snapshot.referenceRoads) {
        shownRoads = snapshot.referenceRoads
        reference.clear()
        reference.addFeatures(format.readFeatures(referenceFeatures(shownRoads)))
      }
      canonicalHandles = snapshot.handles
      draft.clear(); draft.addFeatures(format.readFeatures(restrictions(snapshot.plan)))
      vendors.clear(); vendors.addFeatures(format.readFeatures(vendorFeatures(snapshot.plan)))
      siteSelection = snapshot.plan.siteSelectionId ?? ''
      site.clear(); site.addFeatures(format.readFeatures(siteFeatures(snapshot.plan)))
      if (snapshot.streetGuide && snapshot.streetGuide.id !== streetId) {
        streetId = snapshot.streetGuide.id
        street.clear()
        street.addFeatures(format.readFeatures(referenceFeatures([snapshot.streetGuide])))
        const extent = street.getExtent()
        if (extent) map.getView().fit(extent, { padding: [28, 28, 28, 28], maxZoom: 17 })
        fitted = true
      }
      if (snapshot.limitPoints) {
        limitPoints.clear()
        snapshot.limitPoints.forEach((point, i) => {
          if (!point) return
          const feature = new Feature(new Point(fromLonLat(point)))
          feature.setId(i)
          limitPoints.addFeature(feature)
        })
      }
      const added = snapshot.focusId && snapshot.focusId !== focusedId
        ? (draft.getFeatureById(snapshot.focusId) ?? vendors.getFeatureById(snapshot.focusId) ?? site.getFeatureById(snapshot.focusId))?.getGeometry()
        : null
      if (added) {
        fitted = true
        focusedId = snapshot.focusId
        map.getView().fit(added.getExtent(), { padding: [28, 28, 28, 28], maxZoom: snapshot.focusId === 'site-boundary' ? 20 : 16 })
      }
      if (options.fitRestrictions && !fitted && (!draft.isEmpty() || !vendors.isEmpty() || !site.isEmpty())) {
        const extents = [draft, vendors, site].flatMap(source => { const extent = source.isEmpty() ? null : source.getExtent(); return extent ? [extent] : [] })
        const extent = extents.length ? extents.slice(1).reduce((all, next) => extendExtent(all, next), extents[0].slice()) : null
        if (extent) {
          fitted = true
          map.getView().fit(extent, { padding: [28, 28, 28, 28], maxZoom: draft.isEmpty() && vendors.isEmpty() ? 19 : 16 })
        }
      }
      const next = JSON.stringify([snapshot.selectionId, snapshot.handles])
      if (next !== previous) {
        previous = next; handles.clear()
        snapshot.handles?.forEach((p, i) => { const f = new Feature(new Point(fromLonLat(p))); f.setId(String(i)); handles.addFeature(f) })
      }
      map.render()
    },
    dispose() { map.setTarget(undefined); map.dispose() },
  }
}
