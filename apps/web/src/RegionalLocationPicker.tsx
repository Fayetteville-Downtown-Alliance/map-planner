import { useEffect, useId, useState } from 'react'
import type { Region, Road } from '@map-planner/domain'
import { readRegionalRoads, type RegionalRoadPage } from './api'
import { PlanMap } from './PlanMap'

export function RegionalLocationPicker({ region, disabled, onAdd }: {
  region: Region
  disabled: boolean
  onAdd(road?: Road): void
}) {
  const choiceName = useId()
  const searchId = useId()
  const [type, setType] = useState('segment')
  const [text, setText] = useState('')
  const [page, setPage] = useState(1)
  const [retry, setRetry] = useState(0)
  const [settled, setSettled] = useState<{ key: string; data: RegionalRoadPage | null } | null>(null)
  const [selected, setSelected] = useState<Road | null>(null)
  const search = text.trim()
  const key = JSON.stringify([region.id, search, page, retry])
  const active = type === 'segment' && search.length >= 2
  const current = active && settled?.key === key ? settled : null

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void readRegionalRoads(region.id, { search, page: String(page) }, controller.signal).then(data => {
        if (!controller.signal.aborted) setSettled({ key, data })
      }).catch(() => {
        if (!controller.signal.aborted) setSettled({ key, data: null })
      })
    }, 220)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [active, key, page, region.id, search])

  function changePage(next: number) {
    setSelected(null)
    setPage(next)
  }

  return <div className="restriction-picker">
    <div className="picker-grid">
      <label>Location type
        <select value={type} disabled={disabled} onChange={event => { setSelected(null); setType(event.target.value) }}>
          <option value="segment">Street segment</option>
          <option value="written">Written location</option>
        </select>
      </label>
      {type === 'segment' && <div>
        <label htmlFor={searchId}>Search streets</label>
        <input id={searchId} type="search" value={text} maxLength={100} autoComplete="off" spellCheck={false}
          placeholder="Enter a street name" disabled={disabled}
          onChange={event => { setText(event.target.value); changePage(1) }} />
      </div>}
    </div>
    {type === 'segment' && <>
      {!active && <p className="hint">Enter at least two characters to search in {region.name}.</p>}
      {active && !current && <p className="hint" role="status">Searching streets…</p>}
      {current && !current.data && <div className="actions">
        <p role="alert">Street search is temporarily unavailable. Retry or choose a written location.</p>
        <button type="button" disabled={disabled} onClick={() => setRetry(value => value + 1)}>Retry street search</button>
      </div>}
      {current?.data && <>
        {current.data.roads.length ? <fieldset className="segment-results" disabled={disabled}>
          <legend>Choose the affected segment</legend>
          {current.data.roads.map(road => <label key={road.id} className="segment-choice">
            <input type="radio" name={choiceName} checked={selected?.id === road.id} onChange={() => setSelected(road)} />
            {road.label}
          </label>)}
        </fieldset> : <p className="hint" role="status">No matching streets. Try another name or choose a written location.</p>}
        {(page > 1 || current.data.nextPage !== null) && <div className="actions" aria-label="Street search pages">
          <button type="button" disabled={disabled || page === 1} onClick={() => changePage(page - 1)}>Previous street matches</button>
          {current.data.nextPage !== null && <button type="button" disabled={disabled}
            onClick={() => { if (current.data?.nextPage) changePage(current.data.nextPage) }}>Next street matches</button>}
          <span className="hint">Page {page}</span>
        </div>}
      </>}
      {selected && <div className="continuation-preview">
        <PlanMap region={region} purpose="route-preview" engine="openlayers" focusId={selected.id}
          plan={{ entries: [{ id: selected.id, geometry: selected.geometry, status: 'planned' }] }} />
        <p>{selected.label}</p>
      </div>}
    </>}
    <div className="picker-actions">
      <button type="button" disabled={disabled || (type === 'segment' && !selected)} onClick={() => {
        onAdd(selected ?? undefined)
        setSelected(null)
      }}>Add restriction</button>
      {type === 'written' && <p className="hint">Describe the limits in the restriction. It will appear in the list.</p>}
    </div>
  </div>
}
