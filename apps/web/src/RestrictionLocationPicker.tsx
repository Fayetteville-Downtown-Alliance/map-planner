import { useState } from 'react'
import { fayettevilleStreetNames, streetIntersections, streetSpans, type Road } from '@map-planner/domain'

import { LocationSearch } from './LocationSearch'

const streets = fayettevilleStreetNames.map(name => ({ id: name, label: name }))

type LocationType = 'street' | 'intersection' | 'written'

export function RestrictionLocationPicker({ roads, disabled, onAdd }: {
  roads: Road[]
  disabled: boolean
  onAdd(road?: Road): void
}) {
  const [type, setType] = useState<LocationType>('street')
  const [street, setStreet] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [route, setRoute] = useState('')
  const [intersection, setIntersection] = useState('')
  const ends = streetIntersections(street)
  const routes = streetSpans(street, from, to)
  const span = routes.length === 1 ? routes[0] : routes.find(option => option.road.id === route)
  const points = roads.filter(road => road.geometry.type === 'Point').sort((a, b) => a.label.localeCompare(b.label))
  const selected = type === 'street' ? span?.road
    : type === 'intersection' ? points.find(point => point.id === intersection) : undefined

  return <div className="restriction-picker">
    <div className="picker-grid">
      <label>Location type
        <select value={type} disabled={disabled} onChange={event => setType(event.target.value as LocationType)}>
          <option value="street">Street stretch</option>
          <option value="intersection">Intersection</option>
          <option value="written">Written location</option>
        </select>
      </label>
      {type === 'street' && <>
        <LocationSearch label="Street" placeholder="Search streets" value={street} options={streets} disabled={disabled}
          onChange={next => { setStreet(next); setFrom(''); setTo(''); setRoute('') }} />
        <LocationSearch key={`from-${street}`} label="From intersection" placeholder={street ? 'Search cross streets' : 'Choose a street first'}
          value={from} options={ends} disabled={disabled || !street} onChange={next => {
            setFrom(next); setRoute('')
            if (next === to) setTo('')
          }} />
        <LocationSearch key={`to-${street}-${from}`} label="To intersection" placeholder={from ? 'Search cross streets' : 'Choose the first end'}
          value={to} options={ends.filter(end => end.id !== from)} disabled={disabled || !from}
          onChange={next => { setTo(next); setRoute('') }} />
        {routes.length > 1 && <label className="picker-route">Route around {street}
          <select value={route} disabled={disabled} onChange={event => setRoute(event.target.value)}>
            <option value="">Choose the affected route</option>
            {routes.map(option => <option key={option.road.id} value={option.road.id}>
              {option.via.length ? `Via ${option.via.join(' and ')}` : 'Direct route'} ({option.blocks} {option.blocks === 1 ? 'block' : 'blocks'})
            </option>)}
          </select>
        </label>}
      </>}
      {type === 'intersection' && <LocationSearch label="Intersection" placeholder="Search intersections" value={intersection}
        options={points.map(point => ({ id: point.id, label: point.label.replace(/^Intersection · /, '') }))}
        disabled={disabled} onChange={setIntersection} />}
    </div>
    <div className="picker-actions">
      <button type="button" disabled={disabled || (type !== 'written' && !selected)} onClick={() => onAdd(selected)}>Add restriction</button>
      <div role="status" className="muted">
        {type === 'street' && span && `${span.blocks} connected ${span.blocks === 1 ? 'block' : 'blocks'} selected.`}
        {type === 'street' && from && to && !routes.length && 'No continuous mapped stretch connects these ends. Choose different ends or use a written location.'}
        {type === 'written' && 'Describe the limits in the restriction. It will appear in the list.'}
      </div>
    </div>
  </div>
}
