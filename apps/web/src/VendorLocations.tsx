import { useMemo } from 'react'
import {
  anchorFor, measurementCRS, metresPerUnit, positionAlongReference,
  projectPosition, unprojectPosition, type Region, type Road, type VendorPlacement,
} from '@map-planner/domain'
import { LocationSearch } from './LocationSearch'

export const vendorSideLabels = { '': '', north: 'North side', east: 'East side', south: 'South side', west: 'West side' }
const offsetDirection = { north: [0, 1], east: [1, 0], south: [0, -1], west: [-1, 0] }

export function VendorLocations({ region, roads, items, disabled, placementTarget, onEdit, onRemove, onPick, onApproximate }: {
  region: Region
  roads: Road[]
  items: VendorPlacement[]
  disabled: boolean
  placementTarget: string
  onEdit(id: string, patch: Partial<VendorPlacement>): void
  onRemove(id: string): void
  onPick(id: string): void
  onApproximate(id: string, point: [number, number]): void
}) {
  const blocks = useMemo(() => roads.filter(road => road.geometry.type === 'LineString'), [roads])
  const options = useMemo(() => blocks.map(road => ({ id: road.id, label: road.label })), [blocks])

  if (!items.length) return null
  return <section className="vendor-locations" aria-labelledby="vendor-locations-heading">
    <h2 id="vendor-locations-heading">Vendor locations</h2>
    {items.map(item => {
      const road = blocks.find(block => block.id === item.block?.featureId)
      const approximate = () => {
        if (!road || !item.side) return
        const crs = measurementCRS(region)
        const [x, y] = projectPosition(positionAlongReference(road, crs, .5), crs)
        const offset = 8 / metresPerUnit(crs)
        const [east, north] = offsetDirection[item.side]
        onApproximate(item.id, unprojectPosition([x + offset * east, y + offset * north], crs))
      }
      const updateSide = (side: VendorPlacement['side']) => onEdit(item.id, { side,
        ...(item.pinSource === 'approximate' ? { geometry: null, pinSource: null } : {}),
      })
      return <fieldset key={item.id} className="vendor-location" disabled={disabled}>
        <legend id={`vendor-${item.id}`} tabIndex={-1}>{item.label.trim() || 'Vendor location'}</legend>
        <label>Booth label<input value={item.label} maxLength={120} onChange={event => onEdit(item.id, { label: event.target.value })} /></label>
        {options.length > 0 && <LocationSearch label="Street block" placeholder="Search for a block" options={options}
          value={road?.id ?? ''} disabled={disabled} onChange={id => {
            const next = blocks.find(block => block.id === id)
            const block = next && anchorFor(region, next)
            onEdit(item.id, {
              block: block ? { sourceId: block.sourceId, datasetVersion: block.datasetVersion, featureId: block.featureId } : undefined,
              ...(next ? { location: next.label } : {}),
              ...(item.pinSource === 'approximate' ? { geometry: null, pinSource: null } : {}),
            })
          }} />}
        <label>Side of street<select value={item.side} onChange={event => updateSide(event.target.value as VendorPlacement['side'])}>
          <option value="">Choose a side</option>
          <option value="north">North side</option><option value="east">East side</option>
          <option value="south">South side</option><option value="west">West side</option>
        </select></label>
        <label>Location description<input value={item.location} maxLength={160} placeholder="Describe the spot or use the map" onChange={event => onEdit(item.id, { location: event.target.value })} /></label>
        <div className="vendor-pin-actions">
          <button type="button" id={`vendor-pin-${item.id}`} aria-pressed={placementTarget === item.id} onClick={() => onPick(item.id)}>{item.geometry ? 'Move pin on map' : 'Place pin on map'}</button>
          {road && item.side && !item.geometry && <button type="button" onClick={approximate}>Use approximate pin</button>}
        </div>
        <p role="status" className="hint">{item.pinSource === 'approximate' ? 'Approximate pin. Check the actual sidewalk position on the map.'
          : item.geometry ? 'Pin placed on the draft map.' : 'You can describe the location in words.'}</p>
        <details>
          <summary>Vendor hours and options</summary>
          <div className="disclosure-body">
            <div className="form-grid">
              <label>Vendor starts<input type="datetime-local" value={item.startsAt} onChange={event => onEdit(item.id, { startsAt: event.target.value })} /></label>
              <label>Vendor ends<input type="datetime-local" value={item.endsAt} onChange={event => onEdit(item.id, { endsAt: event.target.value })} /></label>
            </div>
            {item.geometry && <button type="button" onClick={() => onEdit(item.id, { geometry: null, pinSource: null })}>Remove map pin</button>}
            <button type="button" className="quiet" onClick={() => onRemove(item.id)}>Remove vendor location</button>
          </div>
        </details>
      </fieldset>
    })}
  </section>
}
