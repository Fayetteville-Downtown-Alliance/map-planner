import { useState } from 'react'
import { fayettevilleStreetNames, streetIntersections, streetSpans, type Road } from '@map-planner/domain'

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
        <label>Street
          <select value={street} disabled={disabled} onChange={event => {
            setStreet(event.target.value); setFrom(''); setTo(''); setRoute('')
          }}>
            <option value="">Choose a street</option>
            {fayettevilleStreetNames.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label>From intersection
          <select value={from} disabled={disabled || !street} onChange={event => {
            const next = event.target.value
            setFrom(next); setRoute('')
            if (next === to) setTo('')
          }}>
            <option value="">Choose the first end</option>
            {ends.map(end => <option key={end.id} value={end.id}>{end.label}</option>)}
          </select>
        </label>
        <label>To intersection
          <select value={to} disabled={disabled || !from} onChange={event => { setTo(event.target.value); setRoute('') }}>
            <option value="">Choose the other end</option>
            {ends.filter(end => end.id !== from).map(end => <option key={end.id} value={end.id}>{end.label}</option>)}
          </select>
        </label>
        {routes.length > 1 && <label className="picker-route">Route around {street}
          <select value={route} disabled={disabled} onChange={event => setRoute(event.target.value)}>
            <option value="">Choose the affected route</option>
            {routes.map(option => <option key={option.road.id} value={option.road.id}>
              {option.via.length ? `Via ${option.via.join(' and ')}` : 'Direct route'} ({option.blocks} {option.blocks === 1 ? 'block' : 'blocks'})
            </option>)}
          </select>
        </label>}
      </>}
      {type === 'intersection' && <label>Intersection
        <select value={intersection} disabled={disabled} onChange={event => setIntersection(event.target.value)}>
          <option value="">Choose an intersection</option>
          {points.map(point => <option key={point.id} value={point.id}>{point.label.replace(/^Intersection · /, '')}</option>)}
        </select>
      </label>}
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
