import { useState } from 'react'
import { continuationSpans, fayettevilleStreetNames, streetContinuations, streetIntersections, streetSpans, type Region, type Road } from '@map-planner/domain'

import { LocationSearch } from './LocationSearch'
import { PlanMap } from './PlanMap'

const streets = fayettevilleStreetNames.map(name => ({ id: name, label: name }))

type LocationType = 'street' | 'intersection' | 'written'

export function RestrictionLocationPicker({ region, roads, disabled, onAdd }: {
  region: Region
  roads: Road[]
  disabled: boolean
  onAdd(road?: Road): void
}) {
  const [type, setType] = useState<LocationType>('street')
  const [street, setStreet] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [route, setRoute] = useState('')
  const [continuationId, setContinuationId] = useState('')
  const [intersection, setIntersection] = useState('')
  const ends = streetIntersections(street)
  const continuations = streetContinuations(street, from)
  const continuation = continuations.find(link => link.id === continuationId)
  const destinations = continuation ? [
    { id: 'use-original-street', label: `Use ${street} endpoints` },
    ...continuation.endpoints,
  ] : [
    ...continuations.map(link => ({
      id: `continue-${link.id}`, label: `Continue onto ${link.destination} via ${link.at}`,
      keywords: link.id === 'market-square' ? 'Market House' : undefined,
    })),
    ...ends.filter(end => end.id !== from),
  ]
  const routes = continuation ? continuationSpans(continuation.id, from, to) : streetSpans(street, from, to)
  const span = routes.length === 1 ? routes[0] : routes.find(option => option.road.id === route)
  const preview = type === 'street' && continuation && span ? span.road : undefined
  const points = roads.filter(road => road.geometry.type === 'Point').sort((a, b) => a.label.localeCompare(b.label))
  const selected = type === 'street' ? span?.road
    : type === 'intersection' ? points.find(point => point.id === intersection) : undefined

  function changeDestination(next: string) {
    const link = continuations.find(candidate => next === `continue-${candidate.id}`)
    if (next === 'use-original-street') {
      clearContinuation()
      return
    }
    if (link) {
      setContinuationId(link.id)
      setTo('')
    } else {
      setTo(next)
    }
    setRoute('')
  }

  function clearContinuation() {
    setContinuationId('')
    setTo('')
    setRoute('')
  }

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
          onChange={next => { setStreet(next); setFrom(''); clearContinuation() }} />
        <LocationSearch key={`from-${street}`} label="From intersection" placeholder={street ? 'Search cross streets' : 'Choose a street first'}
          value={from} options={ends} disabled={disabled || !street} onChange={next => {
            setFrom(next); setRoute('')
            if (next === to || continuationId) clearContinuation()
          }} />
        <div className="destination-picker">
          <LocationSearch key={`to-${street}-${from}`} label="To intersection"
            placeholder={continuation ? `Search ${continuation.destination} intersections` : from ? 'Search cross streets' : 'Choose the first end'}
            value={to} options={destinations} disabled={disabled || !from} onChange={changeDestination} />
          {continuation && <p className="hint">Continuing onto {continuation.destination} via {continuation.at}</p>}
        </div>
        {routes.length > 1 && <label className="picker-route">{continuation ? `${continuation.at} coverage` : `Route around ${street}`}
          <select value={route} disabled={disabled} onChange={event => setRoute(event.target.value)}>
            <option value="">{continuation ? 'Choose the affected part of the roundabout' : 'Choose the affected route'}</option>
            {routes.map(option => <option key={option.road.id} value={option.road.id}>
              {'choice' in option ? option.choice
                : `${option.via.length ? `Via ${option.via.join(' and ')}` : 'Direct route'} (${option.blocks} ${option.blocks === 1 ? 'block' : 'blocks'})`}
            </option>)}
          </select>
        </label>}
      </>}
      {type === 'intersection' && <LocationSearch label="Intersection" placeholder="Search intersections" value={intersection}
        options={points.map(point => ({ id: point.id, label: point.label.replace(/^Intersection · /, '') }))}
        disabled={disabled} onChange={setIntersection} />}
    </div>
    {preview && <div className="continuation-preview">
      <PlanMap region={region} purpose="route-preview" engine="openlayers" focusId={preview.id}
        plan={{ entries: [{ id: preview.id, geometry: preview.geometry, status: 'planned' }] }} />
      <p>{preview.label}</p>
    </div>}
    <div className="picker-actions">
      <button className="primary" type="button" disabled={disabled || (type !== 'written' && !selected)} onClick={() => {
        onAdd(selected)
        if (type === 'street' && continuation) clearContinuation()
      }}>Add restriction</button>
      <div role="status" className="muted">
        {type === 'street' && span && `${span.blocks}${continuation ? '' : ' connected'} ${span.blocks === 1 ? 'block' : 'blocks'} selected.`}
        {type === 'street' && from && to && !routes.length && 'No continuous mapped stretch connects these ends. Choose different ends or use a written location.'}
        {type === 'written' && 'Describe the limits in the restriction. It will appear in the list.'}
      </div>
    </div>
  </div>
}
