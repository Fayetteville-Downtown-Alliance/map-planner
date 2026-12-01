import Map from 'ol/Map.js'
import View from 'ol/View.js'
import GeoJSON from 'ol/format/GeoJSON.js'
import Modify from 'ol/interaction/Modify.js'
import Snap from 'ol/interaction/Snap.js'
import VectorLayer from 'ol/layer/Vector.js'
import VectorSource from 'ol/source/Vector.js'
import Feature from 'ol/Feature.js'
import Point from 'ol/geom/Point.js'
import { fromLonLat, getPointResolution, toLonLat } from 'ol/proj.js'
import { Circle, Fill, Stroke, Style, Text } from 'ol/style.js'
import { roadsFor } from '@map-planner/domain'
import { referenceFeatures, restrictions, type MapAdapter, type MapOptions } from './contract'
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
  const draft = new VectorSource(), handles = new VectorSource<Feature<Point>>()
  const street = new VectorSource(), limitPoints = new VectorSource<Feature<Point>>()
  const markerStyles = ['Start', 'End'].map(text => new Style({
    image: new Circle({ radius: 7, fill: new Fill({ color: '#153c41' }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
    text: new Text({ text, offsetY: -17, font: 'bold 12px sans-serif', fill: new Fill({ color: '#153c41' }), stroke: new Stroke({ color: '#fff', width: 4 }) }),
  }))
  const red = new Style({ stroke: new Stroke({ color: '#b83f27', width: 8, lineDash: [12, 6] }), image: new Circle({ radius: 10, fill: new Fill({ color: '#b83f27' }), stroke: new Stroke({ color: '#fff', width: 3 }) }) })
  const map = new Map({ target: options.container, layers: [
    new VectorLayer({ source: reference, style: referenceStyle, declutter: !!options.region.regionalRoads || shownRoads.some(road => !!road.streetName) }),
    new VectorLayer({ source: street, style: new Style({ stroke: new Stroke({ color: '#28618c', width: 6 }) }) }),
    new VectorLayer({ source: draft, style: red }),
    new VectorLayer({ source: limitPoints, style: feature => markerStyles[Number(feature.getId())] }),
    new VectorLayer({ source: handles, style: new Style({ image: new Circle({ radius: 12, fill: new Fill({ color: '#153c41' }), stroke: new Stroke({ color: '#fff', width: 3 }) }) }) }),
  ], view: new View({ center: fromLonLat(options.region.center), zoom: 16 }), controls: [] })
  let canonicalHandles: import('./contract').Handles = null
  const modify = new Modify({ source: handles, pixelTolerance: 18, deleteCondition: () => false })
  if (options.onPickPosition) {
    map.on('singleclick', event => {
      const view = map.getView()
      const resolution = view.getResolution()!
      const metres = getPointResolution(view.getProjection(), resolution, event.coordinate, 'm')
      options.onPickPosition?.(toLonLat(event.coordinate) as [number, number], Math.min(60, 20 * metres))
    })
  } else {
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
        ? draft.getFeatureById(snapshot.focusId)?.getGeometry()
        : null
      if (added) {
        fitted = true
        focusedId = snapshot.focusId
        map.getView().fit(added.getExtent(), { padding: [28, 28, 28, 28], maxZoom: 16 })
      }
      const extent = options.fitRestrictions && !fitted && !draft.isEmpty() ? draft.getExtent() : null
      if (extent) {
        fitted = true
        map.getView().fit(extent, { padding: [28, 28, 28, 28], maxZoom: 16 })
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
