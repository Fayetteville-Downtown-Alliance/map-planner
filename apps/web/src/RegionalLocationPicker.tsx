import { useEffect, useState } from 'react'
import { anchorFor, clippedGeometry, fractionAt, measurementCRS, positionAlongReference, type Region, type Road } from '@map-planner/domain'
import { readRegionalStreet, searchRegionalStreets, type StreetDetails, type StreetMatch, type StreetStop } from './api'
import { LocationSearch } from './LocationSearch'
import { PlanMap } from './PlanMap'

export type StreetLimits = { label: string; startFraction: number; endFraction: number }
type End = 'start' | 'end'
const emptyMatches: StreetMatch[] = []

export function RegionalLocationPicker({ region, disabled, onAdd }: {
  region: Region
  disabled: boolean
  onAdd(road?: Road, limits?: StreetLimits): void
}) {
  const [type, setType] = useState('stretch')
  const [text, setText] = useState('')
  const [searchRetry, setSearchRetry] = useState(0)
  const [matches, setMatches] = useState<{ key: string; streets: StreetMatch[] | null; hasMore: boolean } | null>(null)
  const [selected, setSelected] = useState<StreetMatch>()
  const [detailRetry, setDetailRetry] = useState(0)
  const [result, setResult] = useState<{ key: string; details: StreetDetails | null }>()
  const [start, setStart] = useState<StreetStop>()
  const [end, setEnd] = useState<StreetStop>()
  const [mapEnd, setMapEnd] = useState<End | null>('start')
  const [mapOpen, setMapOpen] = useState(false)
  const [mapHint, setMapHint] = useState('')

  const query = text.trim()
  const searchKey = JSON.stringify([region.id, query, searchRetry])
  const search = matches?.key === searchKey ? matches.streets : undefined
  const searchEnabled = type === 'stretch' && !selected && query.length >= 2
  useEffect(() => {
    if (!searchEnabled) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void searchRegionalStreets(region.id, query, controller.signal).then(({ streets, nextPage }) => {
        if (!controller.signal.aborted) setMatches({ key: searchKey, streets, hasMore: nextPage !== null })
      }).catch(() => {
        if (!controller.signal.aborted) setMatches({ key: searchKey, streets: null, hasMore: false })
      })
    }, 180)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [query, region.id, searchEnabled, searchKey])

  const streetId = selected?.id
  const detailKey = JSON.stringify([region.id, streetId, detailRetry])
  const details = result?.key === detailKey ? result.details : undefined
  useEffect(() => {
    if (type !== 'stretch' || !streetId) return
    const controller = new AbortController()
    void readRegionalStreet(region.id, streetId, controller.signal).then(details => {
      if (!controller.signal.aborted) setResult({ key: detailKey, details })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key: detailKey, details: null })
    })
    return () => controller.abort()
  }, [detailKey, region.id, streetId, type])

  const road = details?.road
  const stops = details?.stops ?? []
  const crs = measurementCRS(region)
  const limitError = !!start && !!end && Math.abs(start.fraction - end.fraction) < .000001
  const limits = start && end && !limitError
    ? { startFraction: Math.min(start.fraction, end.fraction), endFraction: Math.max(start.fraction, end.fraction) }
    : undefined
  const geometry = road && limits ? clippedGeometry(road, anchorFor(region, road, limits.startFraction, limits.endFraction)) : undefined
  const options = selected ? [selected] : search ?? emptyMatches

  function resetLimits() {
    setStart(undefined)
    setEnd(undefined)
    setMapEnd('start')
    setMapHint('')
    setMapOpen(false)
  }

  function setLimit(which: End, value?: StreetStop) {
    if (which === 'start') setStart(value)
    else setEnd(value)
    const other = which === 'start' ? end : start
    setMapEnd(value ? (other ? null : which === 'start' ? 'end' : 'start') : which)
    if (value && other) setMapOpen(true)
    setMapHint('')
  }

  function pickMapPosition(point: [number, number], toleranceMetres: number) {
    if (!road || !mapEnd || disabled) return
    const projected = fractionAt(road, crs, point)
    if (projected.distanceMetres > toleranceMetres) {
      setMapHint('Tap closer to the highlighted street, or choose a limit above.')
      return
    }
    setLimit(mapEnd, {
      id: 'on-map', label: 'Map point', fraction: projected.fraction,
      coordinate: positionAlongReference(road, crs, projected.fraction),
    })
  }

  const limitOptions = (current?: StreetStop) => current?.id === 'on-map' ? [...stops, current] : stops
  const namedLimit = (stop: StreetStop) => stop.id === 'on-map' ? 'a map point' : stop.label

  return <div className="restriction-picker">
    {type === 'stretch' && <LocationSearch label="Search streets" placeholder="Enter a street name" options={options}
        value={selected?.id ?? ''} disabled={disabled} onQueryChange={setText}
        status={query.length < 2 ? 'Enter at least two characters.' : search === undefined ? 'Searching streets…'
          : search === null ? null : 'No matching streets. Try another name.'}
        onChange={id => { setSelected(options.find(option => option.id === id)); resetLimits() }} />}
    {searchEnabled && search && matches?.hasMore && <p className="hint">Enter more of the street name to narrow these matches.</p>}
    {type === 'stretch' && searchEnabled && search === null && <p className="hint" role="alert">
      Street search is temporarily unavailable. <button type="button" disabled={disabled} onClick={() => setSearchRetry(value => value + 1)}>Retry street search</button>
    </p>}
    {type === 'stretch' && selected && details === undefined && <p className="hint" role="status">Loading street limits…</p>}
    {type === 'stretch' && selected && details === null && <p className="hint" role="alert">
      Street limits could not load. <button type="button" disabled={disabled} onClick={() => setDetailRetry(value => value + 1)}>Retry street limits</button>
    </p>}
    {type === 'stretch' && road && <>
      <div className="picker-grid street-limits">
        <LocationSearch label="From" placeholder="Cross street or map point" options={limitOptions(start)} value={start?.id ?? ''}
          disabled={disabled} onChange={id => setLimit('start', limitOptions(start).find(stop => stop.id === id))} />
        <LocationSearch label="To" placeholder="Cross street or map point" options={limitOptions(end)} value={end?.id ?? ''}
          disabled={disabled} onChange={id => setLimit('end', limitOptions(end).find(stop => stop.id === id))} />
      </div>
      <button className="text-action" type="button" disabled={disabled} onClick={() => {
            setStart(stops[0])
            setEnd(stops.at(-1))
            setMapEnd(null)
            setMapHint('')
            setMapOpen(true)
          }}>Use full stretch</button>
      <details className="route-map" open={mapOpen} onToggle={event => setMapOpen(event.currentTarget.open)}>
        <summary>Preview and set limits on map</summary>
        {mapOpen && <div className="continuation-preview">
          <div className="actions">
            <button type="button" aria-pressed={mapEnd === 'start'} disabled={disabled} onClick={() => { setMapEnd('start'); setMapHint('') }}>Set start on map</button>
            <button type="button" aria-pressed={mapEnd === 'end'} disabled={disabled} onClick={() => { setMapEnd('end'); setMapHint('') }}>Set end on map</button>
          </div>
          <p className="hint" role="status">{mapHint || (mapEnd ? `Click or tap the highlighted street to set the ${mapEnd}.` : 'Review the highlighted stretch before adding it.')}</p>
          <PlanMap region={region} purpose="route-preview" engine="openlayers" fullReference={road}
            pickPoints={[start?.coordinate, end?.coordinate]} onPickPosition={pickMapPosition}
            plan={{ entries: geometry ? [{ id: road.id, geometry, status: 'planned' }] : [] }} />
        </div>
        }
      </details>
      {limitError && <p className="hint" role="status">Choose two different points on the street.</p>}
    </>}
    <div className="picker-actions">
      <button className="primary" type="button" disabled={disabled || (type === 'stretch' && (!road || !limits))} onClick={() => {
        if (type === 'written') onAdd()
        else if (road && start && end && limits) {
          const label = `${road.streetName} from ${namedLimit(start)} to ${namedLimit(end)}`
          onAdd(road, { ...limits, label: label.length <= 160 ? label : road.label })
          resetLimits()
        }
      }}>Add restriction</button>
      <button className="text-action" type="button" disabled={disabled} onClick={() => {
        setType(type === 'written' ? 'stretch' : 'written')
        setSelected(undefined); setText(''); resetLimits()
      }}>{type === 'written' ? 'Search for a street instead' : 'Describe the location instead'}</button>
    </div>
    {type === 'written' && <p className="hint">Add a restriction to enter its location in words.</p>}
  </div>
}
