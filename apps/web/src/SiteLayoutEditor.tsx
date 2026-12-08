import React, { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { VendorRoster } from './VendorRoster'
import { arrangeTents, blankSiteLayout, footprint, outlineProblem, moveItems, removeItems, rotateItems, rotateSite, tentGroupOf, siteDimensions, topBearing, itemName, maxSiteItems, newSiteItem, presetsForRegion, reviewSiteLayout, siteItemCatalog,
  siteItemKinds, vendorKinds, type SiteItem, type SiteItemKind, type SiteLayout } from '@map-planner/domain'

const addableKinds: SiteItemKind[] = ['tent', 'table', 'food-truck', 'trash-can', 'seating', 'generator', 'extinguisher', 'activity',
  'restroom', 'keep-clear', 'entrance', 'dumpster', 'obstacle', 'building', 'street']
const placedKindsForFocus = new Set<SiteItemKind>(['tent', 'table', 'food-truck', 'trash-can', 'seating', 'generator', 'extinguisher'])
const round = (n: number, step = 0.5) => Math.round(n / step) * step
const svgCss = `
.sl-lot{fill:#e6eae8;stroke:#5f7178;stroke-width:var(--sl-line)}
.sl-grid{stroke:#cfd7d5;stroke-width:calc(var(--sl-line)*.3)}
.sl-text{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-weight:650;fill:#1f2d33}
.sl-muted{fill:#4f6269;font-weight:500}
.sl-tent{fill:#f2d9a6;stroke:#8a5a1c;stroke-width:var(--sl-line)}
.sl-tent-walls{stroke:#b4372c;stroke-width:calc(var(--sl-line)*3)}
.sl-seam{stroke:#8a5a1c;stroke-width:calc(var(--sl-line)*.35);opacity:.5}
.sl-table{fill:#fff;stroke:#8a5a1c;stroke-width:calc(var(--sl-line)*.5)}
.sl-truck{fill:#d5ebf0;stroke:#1f6f86;stroke-width:var(--sl-line)}
.sl-can{fill:#1f2d33}
.sl-seating{fill:rgba(94,84,145,.13);stroke:#5e5491;stroke-width:calc(var(--sl-line)*.8);stroke-dasharray:1.4 .9}
.sl-generator{fill:#fff3c4;stroke:#8a6d00;stroke-width:var(--sl-line)}
.sl-extinguisher{fill:#c7342a}
.sl-dumpster{fill:rgba(180,55,44,.12);stroke:#b4372c;stroke-width:var(--sl-line)}
.sl-keep{fill:url(#sl-hatch);stroke:#b4372c;stroke-width:calc(var(--sl-line)*.8);stroke-dasharray:1.6 1}
.sl-hatch{stroke:#b4372c;stroke-width:.3;opacity:.5}
.sl-entrance{fill:rgba(31,111,134,.18);stroke:#1f6f86;stroke-width:calc(var(--sl-line)*1.5)}
.sl-obstacle{fill:rgba(63,122,77,.18);stroke:#3f7a4d;stroke-width:calc(var(--sl-line)*.7)}
.sl-building{fill:#d5dad8;stroke:#5f7178;stroke-width:calc(var(--sl-line)*.7)}
.sl-street{fill:#c3c9c7}
.sl-activity{fill:rgba(26,110,120,.12);stroke:#1a6e78;stroke-width:var(--sl-line);stroke-dasharray:2.2 1.2}
.sl-restroom{fill:#fff;stroke:#1a6e78;stroke-width:var(--sl-line)}
.sl-problem{stroke:#c7342a;stroke-width:calc(var(--sl-line)*2.2);fill:none}
.sl-selected{stroke:#0b63ce;stroke-width:calc(var(--sl-line)*2);fill:none;stroke-dasharray:2 1}
.sl-focus{fill:none;stroke:none}.sl-item{cursor:grab}.sl-item:focus{outline:none}.sl-item:focus-visible .sl-focus{stroke:#0b63ce;stroke-width:calc(var(--sl-line)*2.5);fill:none}
.sl-scale{stroke:#1f2d33;stroke-width:calc(var(--sl-line)*.8);fill:none}
.sl-hit{fill:transparent;stroke:none;pointer-events:all}
.sl-corner{fill:#fff;stroke:#0b63ce;stroke-width:calc(var(--sl-line)*2);cursor:move;touch-action:none}
.sl-dim{stroke:#0b4f6c;stroke-width:calc(var(--sl-line)*1.2);fill:none}
.sl-dim-text{fill:#0b4f6c;font-weight:750;paint-order:stroke;stroke:#fff;stroke-width:calc(var(--sl-line)*3)}`
const shapeClass: Record<SiteItemKind, string> = {
  tent: 'sl-tent', table: 'sl-table', 'food-truck': 'sl-truck', 'trash-can': 'sl-can', seating: 'sl-seating', generator: 'sl-generator',
  extinguisher: 'sl-extinguisher', dumpster: 'sl-dumpster', 'keep-clear': 'sl-keep', entrance: 'sl-entrance', obstacle: 'sl-obstacle',
  building: 'sl-building', street: 'sl-street', activity: 'sl-activity', restroom: 'sl-restroom',
}
const drawOrder: SiteItemKind[] = ['street', 'building', 'activity', 'keep-clear', 'obstacle', 'entrance', 'dumpster', 'seating', 'food-truck', 'generator', 'tent', 'table', 'trash-can', 'restroom', 'extinguisher']

export function SiteLayoutEditor({ eventId, regionId, value, disabled = false, onChange, selectedId: controlledId, onSelect, mapTarget = '', onPlaceOnMap, printTitle = '', parkingRestriction = false, trace }: {
  eventId: string; regionId: string; value?: SiteLayout; disabled?: boolean; onChange(value: SiteLayout | undefined): void
  /** Selection shared with the draft map; the editor keeps its own when used alone. */
  selectedId?: string; onSelect?(id: string): void
  /** '' when idle, 'site' while the next map click places the site, or the id of the item being placed. */
  mapTarget?: string; onPlaceOnMap?(target: string): void
  /** Event title and date for the printed site plan. */
  printTitle?: string
  /** True when the street plan has an active parking or full restriction, which covers curbside placements. */
  parkingRestriction?: boolean
  /** Outline tracing on the map: corners clicked so far, how to finish, and why the last attempt failed. */
  trace?: { count: number; error: string; onFinish(): void }
}) {
  const [ownId, setOwnId] = useState('')
  const selectedId = controlledId ?? ownId
  const setSelectedId = (id: string) => { setOwnId(id); onSelect?.(id) }
  const [confirmRemove, setConfirmRemove] = useState(false)
  const presets = presetsForRegion(regionId)
  if (!value) return <details className="event-layout">
    <summary>Event site layout</summary>
    <div className="event-layout-content">
      <p className="layout-description">Sketch a parking lot, plaza or park to scale in feet. Place tents, tables, food trucks, trash cans, seating and keep-clear zones, then check spacing against the fire code before you submit a site plan. The layout stays private to this plan.</p>
      <div className="layout-start">
        {presets.map(preset => <div key={preset.id} className="layout-preset"><button type="button" disabled={disabled} onClick={() => onChange(structuredClone(preset.layout))}>Start from {preset.name}</button><p>{preset.description}</p></div>)}
        <BlankSite disabled={disabled} onStart={layout => onChange(layout)} />
      </div>
    </div>
  </details>
  return <details className="event-layout" open>
    <summary>Event site layout</summary>
    <LayoutWorkspace key={eventId} eventId={eventId} layout={value} disabled={disabled} selectedId={selectedId} onSelect={setSelectedId}
      onChange={onChange} confirmRemove={confirmRemove} setConfirmRemove={setConfirmRemove} mapTarget={mapTarget} onPlaceOnMap={onPlaceOnMap} printTitle={printTitle} parkingRestriction={parkingRestriction} trace={trace} />
  </details>
}

function BlankSite({ disabled, onStart }: { disabled: boolean; onStart(layout: SiteLayout): void }) {
  const [width, setWidth] = useState(120), [depth, setDepth] = useState(60)
  return <fieldset className="layout-preset"><legend>Blank rectangular site</legend>
    <div className="layout-fields">
      <NumberField label="Site width (ft)" value={width} min={10} max={1000} onCommit={setWidth} disabled={disabled} />
      <NumberField label="Site depth (ft)" value={depth} min={10} max={1000} onCommit={setDepth} disabled={disabled} />
      <button type="button" disabled={disabled} onClick={() => onStart(blankSiteLayout(width, depth))}>Start a blank site</button>
    </div>
  </fieldset>
}

/**
 * Undo history for the layout. Every change counts, including map placements made outside this editor; bursts that
 * share a key (typing in one field, repeated arrow moves of one selection) within a second become one step.
 */
function useLayoutHistory(layout: SiteLayout, onChange: (value: SiteLayout | undefined) => void) {
  const known = useRef(layout), past = useRef<SiteLayout[]>([]), future = useRef<SiteLayout[]>([])
  const last = useRef({ key: '', at: 0 }), pendingKey = useRef('')
  const [, rerender] = useState(0)
  useEffect(() => {
    if (layout === known.current) return
    const key = pendingKey.current, now = performance.now()
    pendingKey.current = ''
    if (!key || key !== last.current.key || now - last.current.at > 1000) past.current = [...past.current.slice(-49), known.current]
    last.current = { key, at: now }
    future.current = []; known.current = layout; rerender(n => n + 1)
  }, [layout])
  const step = (from: React.MutableRefObject<SiteLayout[]>, to: React.MutableRefObject<SiteLayout[]>) => {
    const target = from.current.at(-1)
    if (!target) return
    from.current = from.current.slice(0, -1); to.current = [...to.current, known.current]
    known.current = target; last.current = { key: '', at: 0 }
    onChange(target); rerender(n => n + 1)
  }
  return {
    change: (next: SiteLayout, key = '') => { pendingKey.current = key; onChange(next) },
    undo: () => step(past, future), redo: () => step(future, past),
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
  }
}

function LayoutWorkspace({ eventId, layout, disabled, selectedId, onSelect, onChange, confirmRemove, setConfirmRemove, mapTarget, onPlaceOnMap, printTitle, parkingRestriction, trace }: {
  eventId: string; layout: SiteLayout; disabled: boolean; selectedId: string; onSelect(id: string): void
  onChange(value: SiteLayout | undefined): void; confirmRemove: boolean; setConfirmRemove(value: boolean): void
  mapTarget: string; onPlaceOnMap?(target: string): void; printTitle: string; parkingRestriction: boolean
  trace?: { count: number; error: string; onFinish(): void }
}) {
  const [addKind, setAddKind] = useState<SiteItemKind>('tent')
  const editorHeading = useRef<HTMLHeadingElement>(null)
  const [reveal, setReveal] = useState(0)
  // On a phone the editor sits below the drawing; bring it into view when an item is tapped.
  const activate = (id: string, additive = false) => {
    if (additive) { select(chosen.includes(id) ? chosen.filter(other => other !== id) : [...chosen, id]); return }
    select([id])
    if (window.matchMedia?.('(max-width: 760px)').matches) setReveal(n => n + 1)
  }
  useEffect(() => {
    if (!reveal) return
    editorHeading.current?.scrollIntoView?.({ block: 'start' }); editorHeading.current?.focus({ preventScroll: true })
  }, [reveal])
  const review = useMemo(() => reviewSiteLayout(layout, { parkingRestriction }), [layout, parkingRestriction])
  const [outlineOpen, setOutlineOpen] = useState(false), [outlineError, setOutlineError] = useState('')
  const setOutline = (points: [number, number][]) => {
    const problem = outlineProblem(points)
    setOutlineError(problem ?? '')
    if (!problem) history.change({ ...layout, boundary: points }, 'outline')
    return problem
  }
  const selected = layout.items.find(item => item.id === selectedId)
  const problemIds = new Set(review.findings.filter(f => f.severity === 'problem').flatMap(f => f.itemIds))
  const history = useLayoutHistory(layout, onChange)
  const update = (items: SiteItem[], key = '') => history.change({ ...layout, items }, key)
  const patchItem = (id: string, patch: Partial<SiteItem>) => update(layout.items.map(item => item.id === id ? { ...item, ...patch } : item), `${id}:${Object.keys(patch).join(',')}`)
  // The primary selection is shared with the map; Shift adds more items for group moves.
  const [selection, setSelection] = useState<string[]>(selectedId ? [selectedId] : [])
  useEffect(() => { setSelection(current => !selectedId ? [] : current.includes(selectedId) ? current : [selectedId]) }, [selectedId])
  const chosen = selection.filter(id => layout.items.some(item => item.id === id))
  const select = (ids: string[]) => { setSelection(ids); onSelect(ids.at(-1) ?? '') }
  const removeItem = (id: string) => { update(layout.items.filter(item => item.id !== id)); select([]) }
  const moveSelection = (ids: string[], dx: number, dy: number) => history.change(moveItems(layout, ids, dx, dy), `move:${ids.join(',')}`)
  const rotateSelection = (ids: string[]) => history.change(rotateItems(layout, ids))
  const removeSelection = (ids: string[]) => { history.change(removeItems(layout, ids)); select([]) }
  const undoKeys = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || disabled) return
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable]')) return // fields keep their own undo
    const key = event.key.toLowerCase()
    if (key === 'z' && !event.shiftKey) { event.preventDefault(); history.undo() }
    else if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault(); history.redo() }
  }
  const add = (kind: SiteItemKind) => { const item = newSiteItem(kind, layout); update([...layout.items, item]); select([item.id]) }
  const counts = siteItemKinds.map(kind => [kind, layout.items.filter(item => item.kind === kind).length] as const).filter(([, n]) => n > 0)
  const full = layout.items.length >= maxSiteItems

  return <div className="event-layout-content" onKeyDown={undoKeys}>
    <div className="layout-print-title"><p>{printTitle}</p><h2>{layout.name}</h2></div>
    <div className="layout-heading">
      <label>Site name<input value={layout.name} maxLength={120} disabled={disabled} onChange={e => e.target.value.trim().length >= 2 && history.change({ ...layout, name: e.target.value }, 'name')} /></label>
      {layout.source && <p className="layout-source">{layout.source}</p>}
    </div>
    <div className="layout-toolbar" role="group" aria-label="Site layout tools">
      <label>Item to add<select value={addKind} disabled={disabled || full} onChange={e => setAddKind(e.target.value as SiteItemKind)}>{addableKinds.map(kind => <option key={kind} value={kind}>{siteItemCatalog[kind].name}</option>)}</select></label>
      <button type="button" disabled={disabled || full} onClick={() => add(addKind)}>Add to site</button>
      <button type="button" disabled={disabled || !history.canUndo} onClick={history.undo} aria-keyshortcuts="Control+Z Meta+Z">Undo</button>
      <button type="button" disabled={disabled || !history.canRedo} onClick={history.redo} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y">Redo</button>
      <button type="button" onClick={() => downloadSvg(eventId, layout.name)}>Download SVG</button>
      <button type="button" onClick={printSitePlan}>Print site plan</button>
      {confirmRemove
        ? <><button type="button" className="quiet" onClick={() => { setConfirmRemove(false); onChange(undefined) }}>Remove the whole site layout</button><button type="button" onClick={() => setConfirmRemove(false)}>Keep it</button></>
        : <button type="button" className="quiet" disabled={disabled} onClick={() => setConfirmRemove(true)}>Remove site layout…</button>}
    </div>
    {onPlaceOnMap && <MapControls layout={layout} disabled={disabled} mapTarget={mapTarget} onChange={next => history.change(next)} onPlaceOnMap={onPlaceOnMap} trace={trace} />}
    {full && <p className="layout-note" role="status">This layout has the maximum of {maxSiteItems} items. Remove one to add another.</p>}
    <SiteDrawing eventId={eventId} layout={layout} disabled={disabled} selection={chosen} problemIds={problemIds} onSelect={id => select(id ? [id] : [])} onActivate={activate}
      onMoveSelection={moveSelection} onRotateSelection={rotateSelection} onRemoveSelection={removeSelection}
      editOutline={outlineOpen && !disabled} onOutline={setOutline} />
    <p className="layout-help">Drag an item, or select it and use the arrow keys (Shift moves 10 ft). Shift+click adds items to the selection, so a whole row moves together. Press R to turn, Delete to remove, Escape to deselect, and Ctrl+Z (⌘Z) to undo. Tab reaches the drawing once; choose other items from the list below. 1 grid square is 10 ft.</p>
    <div className="layout-panels">
      <section className="layout-panel" aria-labelledby={`layout-checks-${eventId}`}>
        <h3 id={`layout-checks-${eventId}`}>Spacing and fire code checks</h3>
        <Findings review={review} onSelect={onSelect} />
      </section>
      <section className="layout-panel layout-panel-item" aria-labelledby={`layout-item-${eventId}`}>
        <h3 id={`layout-item-${eventId}`} ref={editorHeading} tabIndex={-1}>{chosen.length > 1 ? `${chosen.length} items selected` : selected ? `Edit ${itemName(selected)}` : 'Selected item'}</h3>
        {selected && <button type="button" className="link-button layout-back" onClick={() => (document.querySelector(`#site-layout-svg-${eventId} [data-item-id="${selected.id}"]`) as SVGElement | null)?.focus()}>Back to the drawing</button>}
        {chosen.length > 1 ? <div className="layout-item-editor">
          <p className="layout-note">{chosen.map(id => itemName(layout.items.find(item => item.id === id)!)).join(', ')}</p>
          <p className="layout-note">Drag any of them, or use the arrow keys in the drawing, to move them together.</p>
          <div className="actions">
            <button type="button" disabled={disabled} onClick={() => rotateSelection(chosen)}>Turn group 90°</button>
            <button type="button" className="quiet" disabled={disabled} onClick={() => removeSelection(chosen)}>Remove {chosen.length} items</button>
            <button type="button" onClick={() => select([])}>Clear selection</button>
          </div>
        </div> : selected ? <ItemEditor key={selected.id} item={selected} disabled={disabled} onPatch={patch => patchItem(selected.id, patch)}
          onPlaceOnMap={onPlaceOnMap && layout.anchor ? () => onPlaceOnMap(selected.id) : undefined}
          onSelectGroup={selected.kind === 'tent' && tentGroupOf(layout, selected.id).length > 1 ? () => select(tentGroupOf(layout, selected.id)) : undefined}
          onRemove={() => removeItem(selected.id)} onDuplicate={() => {
            const copy = { ...newSiteItem(selected.kind, layout), ...selected, id: newSiteItem(selected.kind, layout).id, x: selected.x + selected.width + 1 }
            update([...layout.items, copy]); select([copy.id])
          }} full={full} /> : <p className="layout-note">Select an item in the drawing or the list below to edit it.</p>}
        <label className="layout-picker">Choose an item<select value={selectedId} onChange={e => select(e.target.value ? [e.target.value] : [])}>
          <option value="">None selected</option>
          {layout.items.map(item => <option key={item.id} value={item.id}>{itemName(item)}{item.vendor ? ` (${item.vendor})` : ''}</option>)}
        </select></label>
      </section>
    </div>
    <VendorRoster items={layout.items} disabled={disabled} selectedId={selectedId} onSelect={activate}
      fileName={`${layout.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site'}-vendors.csv`}
      onAssign={vendors => update(layout.items.map(item => item.id in vendors ? { ...item, vendor: vendors[item.id] } : item))} />
    <OutlineEditor boundary={layout.boundary} disabled={disabled} open={outlineOpen} onToggle={setOutlineOpen} error={outlineError} onOutline={setOutline} />
    <TentArranger layout={layout} disabled={disabled} onArrange={items => update(items)} />
    <section className="layout-inventory" aria-label="Site inventory">
      <h3>On this site</h3>
      <ul>{counts.map(([kind, n]) => <li key={kind}>{siteItemCatalog[kind].name}: <strong>{n}</strong></li>)}</ul>
      <p className="layout-sources">Rules: {review.rules.name}. {review.rules.sources.map((source, i) => <span key={source.url}>{i ? ' · ' : ''}<a href={source.url} target="_blank" rel="noreferrer">{source.label}</a></span>)}. These checks help you prepare; the fire official decides permits and clearances.</p>
    </section>
  </div>
}

function MapControls({ layout, disabled, mapTarget, onChange, onPlaceOnMap, trace }: {
  layout: SiteLayout; disabled: boolean; mapTarget: string; onChange(value: SiteLayout): void; onPlaceOnMap(target: string): void
  trace?: { count: number; error: string; onFinish(): void }
}) {
  const anchor = layout.anchor
  const placingItem = mapTarget && mapTarget !== 'site' && mapTarget !== 'outline' ? layout.items.find(item => item.id === mapTarget) : undefined
  return <div className="layout-map" role="group" aria-label="Site on the draft map">
    {mapTarget === 'site' && <p className="layout-note" role="status">Click the draft map where the center of the site should go.</p>}
    {placingItem && <p className="layout-note" role="status">Click the draft map where {itemName(placingItem)} should go.</p>}
    {mapTarget === 'outline' && trace && <>
      <p className="layout-note" role="status">Click each corner of the site on the draft map, in order around the edge. {trace.count} {trace.count === 1 ? 'corner' : 'corners'} placed.</p>
      {trace.error && <p className="error" role="alert">{trace.error}</p>}
      <button type="button" className="primary" disabled={trace.count < 3} onClick={trace.onFinish}>Finish outline</button>
    </>}
    {mapTarget && <button type="button" onClick={() => onPlaceOnMap('')}>Cancel map placement</button>}
    {!mapTarget && (anchor ? <>
      <p className="layout-note">This site is on the draft map. Click an item there to select it here.</p>
      <NumberField label="Drawing top faces (degrees from north)" value={Math.round(topBearing(anchor) * 10) / 10} min={0} max={359.9} step={1} disabled={disabled}
        onCommit={top => { const next = rotateSite(layout, top); if (next) onChange({ ...layout, anchor: next }) }} />
      <button type="button" disabled={disabled} onClick={() => onPlaceOnMap('site')}>Move site on the map</button>
      {trace && <button type="button" disabled={disabled} onClick={() => onPlaceOnMap('outline')}>Trace outline on the map</button>}
      <button type="button" className="quiet" disabled={disabled} onClick={() => onChange({ ...layout, anchor: undefined })}>Take site off the map</button>
    </> : <>
      <p className="layout-note">This site is not on the map yet. Place it to see tents, trucks and activities beside the street plan.</p>
      <button type="button" disabled={disabled} onClick={() => onPlaceOnMap('site')}>Place site on the draft map</button>
    </>)}
  </div>
}

function Findings({ review, onSelect }: { review: ReturnType<typeof reviewSiteLayout>; onSelect(id: string): void }) {
  const problems = review.findings.filter(f => f.severity === 'problem')
  return <>
    <p className={`layout-summary ${problems.length ? 'has-problems' : ''}`} role="status">
      {problems.length ? `${problems.length} ${problems.length === 1 ? 'problem' : 'problems'} to fix` : 'No spacing problems found'}
      {review.groups.length > 0 && ` · ${review.groups.length} tent ${review.groups.length === 1 ? 'group' : 'groups'}: ${review.groups.map(g => `${g.labels.length} tents, ${g.areaSqFt.toLocaleString('en-US')} sq ft`).join('; ')}`}
    </p>
    <ul className="layout-findings">{review.findings.map((finding, i) => <li key={`${finding.code}-${i}`} data-severity={finding.severity}>
      <span className="finding-badge">{finding.severity === 'problem' ? 'Fix' : 'Confirm'}</span>
      <span>{finding.message}{finding.itemIds[0] && <> <button type="button" className="link-button" onClick={() => onSelect(finding.itemIds[0])}>Select</button></>}</span>
    </li>)}</ul>
  </>
}

const contextKinds = new Set<SiteItemKind>(['building', 'street', 'activity', 'restroom'])
/** Read-only drawing of a published site layout; selecting a spot names who is there. */
export function SitePlanView({ id, layout }: { id: string; layout: SiteLayout }) {
  const [selected, setSelected] = useState('')
  const item = layout.items.find(candidate => candidate.id === selected)
  const ignore = () => undefined
  return <div className="site-plan-view">
    <SiteDrawing eventId={id} layout={layout} disabled readOnly selection={selected ? [selected] : []} problemIds={noProblems}
      onSelect={setSelected} onActivate={next => setSelected(current => current === next ? '' : next)}
      onMoveSelection={ignore} onRotateSelection={ignore} onRemoveSelection={ignore} />
    <p role="status" className="layout-note site-plan-selection">{item
      ? [`${itemName(item)}${item.vendor ? `: ${item.vendor}` : ''}`,
        itemName(item).toLowerCase().startsWith(siteItemCatalog[item.kind].name.toLowerCase()) ? '' : siteItemCatalog[item.kind].name,
        item.placement === 'curb' ? 'Parked at the curb' : ''].filter(Boolean).join('. ') + '.'
      : 'Select a spot in the drawing to see who is there.'}</p>
  </div>
}
const noProblems = new Set<string>()

function SiteDrawing({ eventId, layout, disabled, readOnly = false, selection, problemIds, onSelect, onActivate, onMoveSelection, onRotateSelection, onRemoveSelection, editOutline = false, onOutline }: {
  eventId: string; layout: SiteLayout; disabled: boolean; readOnly?: boolean; selection: string[]; problemIds: Set<string>
  onSelect(id: string): void; onActivate(id: string, additive?: boolean): void
  onMoveSelection(ids: string[], dx: number, dy: number): void; onRotateSelection(ids: string[]): void; onRemoveSelection(ids: string[]): void
  editOutline?: boolean; onOutline?(points: [number, number][]): string | null
}) {
  const selectedId = selection.at(-1) ?? ''
  const [corner, setCorner] = useState<{ index: number; x: number; y: number } | null>(null)
  const boundary = corner ? layout.boundary.map((p, i) => i === corner.index ? [corner.x, corner.y] as [number, number] : p) : layout.boundary
  const svgRef = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<{ id: string; ids: string[]; additive: boolean; offsetX: number; offsetY: number; x: number; y: number; moved: boolean } | null>(null)
  // Pointer capture retargets the click to the svg, so a tap is handled on pointer-up; the click that may follow is ignored.
  const pointerHandledAt = useRef(Number.NEGATIVE_INFINITY)
  const [zoom, setZoom] = useState(1), [surroundings, setSurroundings] = useState(false), [distances, setDistances] = useState(!readOnly)
  const [pxPerFt, setPxPerFt] = useState(0)
  // Frame the lot and what stands on it; context such as buildings and streets is one toggle away.
  const [xs0, ys0] = [layout.boundary.map(p => p[0]), layout.boundary.map(p => p[1])]
  const inLot = (item: SiteItem) => item.x >= Math.min(...xs0) - 20 && item.x <= Math.max(...xs0) + 20 && item.y >= Math.min(...ys0) - 20 && item.y <= Math.max(...ys0) + 20
  const framed = surroundings ? layout.items : layout.items.filter(item => !contextKinds.has(item.kind) && inLot(item))
  const points = [...layout.boundary, ...framed.flatMap(footprint)]
  const minX = Math.min(...points.map(p => p[0])) - 10, maxX = Math.max(...points.map(p => p[0])) + 10
  const minY = Math.min(...points.map(p => p[1])) - 10, maxY = Math.max(...points.map(p => p[1])) + 14
  const span = Math.max(maxX - minX, maxY - minY)
  useEffect(() => {
    const svg = svgRef.current
    if (!svg || typeof ResizeObserver === 'undefined') return
    const measure = () => setPxPerFt(svg.getBoundingClientRect().width / (maxX - minX))
    measure()
    const observer = new ResizeObserver(measure); observer.observe(svg)
    return () => observer.disconnect()
  }, [maxX, minX, zoom])
  const scale = pxPerFt || 4 // jsdom and the first frame have no layout; 4 px per foot is a typical desktop scale.
  // Keep labels readable (at least 11 px) and every item at least a 44 px target, whatever the zoom.
  const minText = 11 / scale, hit = 44.5 / scale
  const text = Math.min(Math.max(10, minText), Math.max(2.4, span / 85, minText)), line = Math.max(.2, span / 900)
  const items = [...layout.items].sort((a, b) => drawOrder.indexOf(a.kind) - drawOrder.indexOf(b.kind))
  const tabTarget = layout.items.some(item => item.id === selectedId) ? selectedId : items.find(item => placedKindsForFocus.has(item.kind))?.id ?? items[0]?.id
  const inView = ([x, y]: [number, number]) => x >= minX && x <= maxX && y >= minY && y <= maxY
  const dims = distances ? siteDimensions(layout).filter(d => inView(d.from) && inView(d.to)) : []
  const toLocal = (event: PointerEvent) => {
    const matrix = svgRef.current?.getScreenCTM()
    if (!matrix) return null
    const inverse = matrix.inverse()
    return { x: inverse.a * event.clientX + inverse.c * event.clientY + inverse.e, y: inverse.b * event.clientX + inverse.d * event.clientY + inverse.f }
  }
  const keyMove = (item: SiteItem, event: KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 1
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onActivate(item.id, event.shiftKey); return }
    if (event.key === 'Escape') { event.preventDefault(); onSelect(''); return }
    if (disabled || event.ctrlKey || event.metaKey) return
    const ids = selection.includes(item.id) ? selection : [item.id]
    if (moves[event.key]) { event.preventDefault(); if (!selection.includes(item.id)) onSelect(item.id); onMoveSelection(ids, moves[event.key][0], moves[event.key][1]) }
    else if (event.key === 'r' || event.key === 'R') { event.preventDefault(); onRotateSelection(ids) }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); onRemoveSelection(ids) }
  }
  const startDrag = (item: SiteItem) => (event: PointerEvent) => {
    if (disabled || event.button !== 0) return
    const p = toLocal(event); if (!p) return
    ;(event.currentTarget as SVGElement).ownerSVGElement?.setPointerCapture?.(event.pointerId)
    const ids = selection.includes(item.id) && !event.shiftKey ? selection : [item.id]
    setDrag({ id: item.id, ids, additive: event.shiftKey, offsetX: p.x - item.x, offsetY: p.y - item.y, x: item.x, y: item.y, moved: false })
  }
  const tapped = (item: SiteItem) => (event: React.MouseEvent) => { if (performance.now() - pointerHandledAt.current > 500) onActivate(item.id, event.shiftKey) }
  // While dragging, every item in the dragged selection follows the pointer.
  const anchorItem = drag ? layout.items.find(i => i.id === drag.id) : undefined
  const dragDx = drag && anchorItem ? drag.x - anchorItem.x : 0, dragDy = drag && anchorItem ? drag.y - anchorItem.y : 0
  const shownFor = (item: SiteItem) => drag?.ids.includes(item.id) ? { ...item, x: item.x + dragDx, y: item.y + dragDy } : item
  const up = layout.anchor ? layout.anchor.bearing - 90 : null
  return <figure className="layout-figure-wrap">
    <div className="layout-view-tools" role="group" aria-label="Drawing view">
      <button type="button" onClick={() => setZoom(z => Math.min(6, z * 1.5))} disabled={zoom >= 6}>Zoom in</button>
      <button type="button" onClick={() => setZoom(z => Math.max(1, z / 1.5))} disabled={zoom <= 1}>Zoom out</button>
      <button type="button" onClick={() => setZoom(1)}>Fit</button>
      <label className="layout-check"><input type="checkbox" checked={surroundings} onChange={e => setSurroundings(e.target.checked)} />Show surroundings</label>
      <label className="layout-check"><input type="checkbox" checked={distances} onChange={e => setDistances(e.target.checked)} />Show distances</label>
    </div>
    <div className="layout-figure">
    <svg ref={svgRef} id={`site-layout-svg-${eventId}`} viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} role="group"
      aria-label={`${layout.name} site layout drawing`} style={{ ['--sl-line' as string]: line, width: readOnly
        // Visitors see the whole lot without scrolling: fit the frame's height as well as its width.
        ? `min(${zoom * 100}%, ${(zoom * 78 * (maxX - minX) / (maxY - minY)).toFixed(2)}vh)` : `${zoom * 100}%` }} data-zoom={zoom}
      onPointerMove={event => {
        if (corner) { const p = toLocal(event); if (p) setCorner({ ...corner, x: round(p.x), y: round(p.y) }); return }
        if (!drag) return
        const p = toLocal(event); if (!p) return
        const x = round(p.x - drag.offsetX), y = round(p.y - drag.offsetY)
        setDrag({ ...drag, x, y, moved: drag.moved || Math.hypot(x - layout.items.find(i => i.id === drag.id)!.x, y - layout.items.find(i => i.id === drag.id)!.y) >= .5 })
      }}
      onPointerUp={() => {
        if (corner) { onOutline?.(boundary); setCorner(null); return }
        if (!drag) return
        pointerHandledAt.current = performance.now()
        if (drag.moved) { onMoveSelection(drag.ids, dragDx, dragDy); if (!selection.includes(drag.id)) onSelect(drag.id) } else onActivate(drag.id, drag.additive)
        setDrag(null)
      }}
      onPointerCancel={() => { setDrag(null); setCorner(null) }}>
      <style>{svgCss}</style>
      <defs><pattern id="sl-hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="3" className="sl-hatch" /></pattern></defs>
      <polygon points={boundary.map(p => p.join(',')).join(' ')} className="sl-lot" />
      {Array.from({ length: Math.floor((maxX - minX) / 10) + 1 }, (_, i) => Math.ceil(minX / 10) * 10 + i * 10).map(x => <line key={`gx${x}`} x1={x} x2={x} y1={minY} y2={maxY} className="sl-grid" />)}
      {Array.from({ length: Math.floor((maxY - minY) / 10) + 1 }, (_, i) => Math.ceil(minY / 10) * 10 + i * 10).map(y => <line key={`gy${y}`} y1={y} y2={y} x1={minX} x2={maxX} className="sl-grid" />)}
      {/* Enlarged touch targets sit under every drawn shape, so a tap on a shape always selects that shape. */}
      <g className="sl-hit-layer" aria-hidden="true">{items.filter(item => placedKindsForFocus.has(item.kind)).map(item => {
        const shown = shownFor(item)
        const hw = Math.max(shown.width, hit), hd = Math.max(shown.depth, hit)
        if (hw === shown.width && hd === shown.depth) return null
        return <rect key={item.id} className="sl-hit" data-hit-for={item.id} x={shown.x - hw / 2} y={shown.y - hd / 2} width={hw} height={hd}
          transform={`rotate(${shown.rotation} ${shown.x} ${shown.y})`} onPointerDown={startDrag(item)} onClick={tapped(item)} />
      })}</g>
      {items.map(item => {
        const shown = shownFor(item)
        return <g key={item.id} className="sl-item" role="button" tabIndex={item.id === tabTarget ? 0 : -1} data-kind={item.kind} data-item-id={item.id}
          aria-label={`${itemName(item)}${item.vendor ? `, ${item.vendor}` : ''}, ${siteItemCatalog[item.kind].name.toLowerCase()}, ${item.width} by ${item.depth} ft${problemIds.has(item.id) ? ', has a problem' : ''}`}
          aria-pressed={selection.includes(item.id)}
          onClick={tapped(item)} onKeyDown={event => keyMove(item, event)} onPointerDown={startDrag(item)}>
          <ItemShape item={shown} text={text} minText={minText} />
          <rect className="sl-focus" x={shown.x - shown.width / 2} y={shown.y - shown.depth / 2} width={shown.width} height={shown.depth} transform={`rotate(${shown.rotation} ${shown.x} ${shown.y})`} />
          {problemIds.has(item.id) && <rect className="sl-problem" x={shown.x - shown.width / 2 - .6} y={shown.y - shown.depth / 2 - .6} width={shown.width + 1.2} height={shown.depth + 1.2} transform={`rotate(${shown.rotation} ${shown.x} ${shown.y})`} />}
          {selection.includes(item.id) && <rect className="sl-selected" x={shown.x - shown.width / 2 - 1.2} y={shown.y - shown.depth / 2 - 1.2} width={shown.width + 2.4} height={shown.depth + 2.4} transform={`rotate(${shown.rotation} ${shown.x} ${shown.y})`} />}
        </g>
      })}
      {dims.map((d, i) => {
        const [x1, y1] = d.from, [x2, y2] = d.to, len = Math.hypot(x2 - x1, y2 - y1) || 1
        const nx = -(y2 - y1) / len * 1.4, ny = (x2 - x1) / len * 1.4
        return <g key={`dim-${i}`} className="sl-dimension" data-dimension={d.kind} aria-label={`${d.kind === 'group-break' ? 'Break between tent groups' : 'Tent to building'}: ${d.label}`} role="img">
          <path className="sl-dim" d={`M${x1} ${y1}L${x2} ${y2}M${x1 - nx} ${y1 - ny}L${x1 + nx} ${y1 + ny}M${x2 - nx} ${y2 - ny}L${x2 + nx} ${y2 + ny}`} />
          <text x={(x1 + x2) / 2 + text * .4} y={(y1 + y2) / 2 + text * .35} fontSize={text * .85} className="sl-text sl-dim-text">{d.label}</text>
        </g>
      })}
      {editOutline && boundary.map(([x, y], index) => <circle key={`corner-${index}`} className="sl-corner" data-corner={index} cx={x} cy={y} r={Math.max(1.2, hit / 2.5)}
        aria-label={`Outline corner ${index + 1}`} role="img"
        onPointerDown={event => { if (event.button !== 0) return; event.stopPropagation(); (event.currentTarget as SVGElement).ownerSVGElement?.setPointerCapture?.(event.pointerId); setCorner({ index, x, y }) }} />)}
      <g aria-hidden="true">
        <path className="sl-scale" d={`M${minX + 4} ${maxY - 5}h50M${minX + 4} ${maxY - 6.5}v3M${minX + 29} ${maxY - 6.5}v3M${minX + 54} ${maxY - 6.5}v3`} />
        <text x={minX + 4} y={maxY - 7.5} fontSize={text * .85} className="sl-text">0</text>
        <text x={minX + 54} y={maxY - 7.5} fontSize={text * .85} textAnchor="middle" className="sl-text">50 ft</text>
        {up !== null && <g transform={`translate(${maxX - 8} ${maxY - 9}) rotate(${-up})`}><path className="sl-scale" d="M0 4V-4M-1.8 -1.2L0 -4L1.8 -1.2" /><text y={-5.2} fontSize={text * .85} textAnchor="middle" className="sl-text">N</text></g>}
      </g>
    </svg>
    </div>
  </figure>
}

function ItemShape({ item, text, minText = 0 }: { item: SiteItem; text: number; minText?: number }) {
  const x0 = item.x - item.width / 2, y0 = item.y - item.depth / 2
  const tall = item.depth > item.width * 1.6
  const label = item.label
  const labelSize = Math.max(minText, item.kind === 'tent' ? Math.min(text, item.width / 3) : text * (item.kind === 'building' || item.kind === 'activity' || item.kind === 'street' ? 1 : .8))
  return <g transform={`rotate(${item.rotation} ${item.x} ${item.y})`}>
    {item.kind === 'extinguisher'
      ? <circle cx={item.x} cy={item.y} r={Math.max(item.width, 1.2) / 2 + .3} className="sl-extinguisher" />
      : <rect x={x0} y={y0} width={item.width} height={item.depth} rx={item.kind === 'food-truck' || item.kind === 'seating' || item.kind === 'trash-can' ? Math.min(1.5, item.width / 4) : 0}
        className={`${shapeClass[item.kind]}${item.kind === 'tent' && item.sides === 'walls' ? ' sl-tent-walls' : ''}`} />}
    {item.kind === 'tent' && <path className="sl-seam" d={`M${x0} ${y0}L${x0 + item.width} ${y0 + item.depth}M${x0 + item.width} ${y0}L${x0} ${y0 + item.depth}`} />}
    {item.kind === 'tent' && Array.from({ length: item.tables ?? 0 }, (_, i) => <rect key={i} className="sl-table" x={item.x - Math.min(3, item.width * .3)} y={item.y + item.depth * .12 + i * 2.8} width={Math.min(6, item.width * .6)} height={2.2} />)}
    {item.kind === 'seating' && Array.from({ length: Math.max(1, Math.floor(item.width / 9)) * Math.max(1, Math.floor((item.depth - 4) / 6)) }, (_, i) => {
      const cols = Math.max(1, Math.floor(item.width / 9))
      return <rect key={i} className="sl-table" x={x0 + 2 + (i % cols) * 9} y={y0 + 4 + Math.floor(i / cols) * 6} width={5} height={2.4} />
    })}
    {item.kind === 'restroom' && <text x={item.x} y={item.y + text * .3} fontSize={Math.min(text * .8, item.width * .5)} textAnchor="middle" className="sl-text">WC</text>}
    {label && item.kind !== 'trash-can' && item.kind !== 'extinguisher' && item.kind !== 'restroom' && (
      tall && (item.kind === 'street' || label.length * labelSize * .56 > item.width)
        ? <text x={item.x} y={item.y} fontSize={labelSize} textAnchor="middle" className="sl-text sl-muted" transform={`rotate(90 ${item.x} ${item.y})`}>{label}</text>
        : <text x={item.x} y={item.kind === 'tent' ? item.y - item.depth * .08 : item.kind === 'building' || item.kind === 'activity' ? y0 + labelSize * 1.4 : item.y + labelSize * .35}
          fontSize={labelSize} textAnchor="middle" className={`sl-text${item.kind === 'building' || item.kind === 'street' || item.kind === 'obstacle' ? ' sl-muted' : ''}`}>
          {wrap(label, item.kind === 'tent' ? Infinity : item.width - 2, labelSize).map((line, i) => <tspan key={i} x={item.x} dy={i ? labelSize * 1.15 : 0}>{line}</tspan>)}</text>)}
    {item.vendor && <text x={item.x} y={y0 + item.depth + text} fontSize={text * .7} textAnchor="middle" className="sl-text sl-muted">{fitText(item.vendor, item.width + 1, text * .7)}</text>}
    {item.notes && (item.kind === 'building' || item.kind === 'activity') && item.width > 30 && <text x={item.x} y={y0 + labelSize * (1.4 + 1.15 * wrap(label, item.width - 2, labelSize).length) + text * .4} fontSize={text * .7} textAnchor="middle" className="sl-text sl-muted">
      {wrap(item.notes, item.width - 2, text * .7).map((line, i) => <tspan key={i} x={item.x} dy={i ? text * .8 : 0}>{line}</tspan>)}</text>}
  </g>
}

/** Shorten a single line to fit a width, ending in an ellipsis. */
function fitText(value: string, widthFt: number, size: number): string {
  const max = Math.max(3, Math.floor(widthFt / (size * .56)))
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`
}

/** Greedy word wrap using an approximate glyph width, so labels stay inside their area. */
function wrap(value: string, widthFt: number, size: number): string[] {
  const perLine = Math.max(4, Math.floor(widthFt / (size * .56)))
  const lines: string[] = []
  for (const word of value.split(/\s+/)) {
    const last = lines.at(-1)
    if (last !== undefined && (last + ' ' + word).length <= perLine) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  return lines.slice(0, 4)
}

function ItemEditor({ item, disabled, full, onPatch, onRemove, onDuplicate, onPlaceOnMap, onSelectGroup }: {
  item: SiteItem; disabled: boolean; full: boolean; onPatch(patch: Partial<SiteItem>): void; onRemove(): void; onDuplicate(): void; onPlaceOnMap?(): void; onSelectGroup?(): void
}) {
  return <div className="layout-item-editor">
    <p className="layout-note">{siteItemCatalog[item.kind].name}</p>
    <div className="layout-fields">
      <label>Label<input value={item.label} maxLength={80} disabled={disabled} onChange={e => onPatch({ label: e.target.value })} /></label>
      {vendorKinds.has(item.kind) && <label>Vendor<input value={item.vendor ?? ''} maxLength={120} disabled={disabled} onChange={e => onPatch({ vendor: e.target.value || undefined })} /></label>}
      <NumberField label="Left–right position (ft)" value={item.x} min={-2000} max={2000} step={0.5} disabled={disabled} onCommit={x => onPatch({ x })} />
      <NumberField label="Up–down position (ft)" value={item.y} min={-2000} max={2000} step={0.5} disabled={disabled} onCommit={y => onPatch({ y })} />
      <NumberField label="Width (ft)" value={item.width} min={0.5} max={1000} step={0.5} disabled={disabled} onCommit={width => onPatch({ width })} />
      <NumberField label="Depth (ft)" value={item.depth} min={0.5} max={1000} step={0.5} disabled={disabled} onCommit={depth => onPatch({ depth })} />
      <NumberField label="Rotation (degrees)" value={item.rotation} min={0} max={359} step={15} integer disabled={disabled} onCommit={rotation => onPatch({ rotation })} />
      {item.kind === 'tent' && <label>Sides<select value={item.sides ?? 'open'} disabled={disabled} onChange={e => onPatch({ sides: e.target.value as 'open' | 'walls' })}>
        <option value="open">Open on all sides</option><option value="walls">Sidewalls on</option></select></label>}
      {item.kind === 'tent' && <NumberField label="Tables in tent" value={item.tables ?? 0} min={0} max={4} integer disabled={disabled} onCommit={tables => onPatch({ tables })} />}
      {vendorKinds.has(item.kind) && <label className="layout-check"><input type="checkbox" checked={item.placement === 'curb'} disabled={disabled} onChange={e => onPatch({ placement: e.target.checked ? 'curb' : undefined })} />Parked at the curb (on the street)</label>}
      {(item.kind === 'tent' || item.kind === 'food-truck') && <label className="layout-check"><input type="checkbox" checked={item.kind === 'food-truck' ? item.cooking !== false : !!item.cooking} disabled={disabled} onChange={e => onPatch({ cooking: e.target.checked })} />Cooks with flame, grease or sparks</label>}
      <label className="layout-wide">Notes<input value={item.notes ?? ''} maxLength={240} disabled={disabled} onChange={e => onPatch({ notes: e.target.value || undefined })} /></label>
    </div>
    <div className="actions">
      {onSelectGroup && <button type="button" onClick={onSelectGroup}>Select tent group</button>}
      {onPlaceOnMap && <button type="button" disabled={disabled} onClick={onPlaceOnMap}>Place on the draft map</button>}
      <button type="button" disabled={disabled || full} onClick={onDuplicate}>Duplicate</button>
      <button type="button" className="quiet" disabled={disabled} onClick={onRemove}>Remove {itemName(item)}</button>
    </div>
  </div>
}

function OutlineEditor({ boundary, disabled, open, onToggle, error, onOutline }: {
  boundary: [number, number][]; disabled: boolean; open: boolean; onToggle(open: boolean): void; error: string
  onOutline(points: [number, number][]): string | null
}) {
  const set = (index: number, axis: 0 | 1, value: number) => onOutline(boundary.map((p, i) => i === index ? (axis ? [p[0], value] : [value, p[1]]) as [number, number] : p))
  const addAfter = (index: number) => {
    const a = boundary[index], b = boundary[(index + 1) % boundary.length]
    onOutline([...boundary.slice(0, index + 1), [round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2)], ...boundary.slice(index + 1)])
  }
  return <details className="layout-arranger" open={open} onToggle={event => onToggle(event.currentTarget.open)}>
    <summary>Edit site outline</summary>
    <p className="layout-note">Drag the round corner handles in the drawing, or type positions in feet. Corners go in order around the edge. Use Trace outline on the map to start from the real lot.</p>
    {error && <p className="error" role="alert">{error} The last valid outline is kept.</p>}
    <ol className="outline-corners">{boundary.map(([x, y], index) => <li key={index}>
      <div className="layout-fields">
        <NumberField label={`Corner ${index + 1} left–right (ft)`} value={x} min={-2000} max={2000} step={0.5} disabled={disabled} onCommit={value => set(index, 0, value)} />
        <NumberField label={`Corner ${index + 1} up–down (ft)`} value={y} min={-2000} max={2000} step={0.5} disabled={disabled} onCommit={value => set(index, 1, value)} />
        <div className="actions">
          <button type="button" disabled={disabled || boundary.length >= 64} onClick={() => addAfter(index)}>Add corner after {index + 1}</button>
          <button type="button" className="quiet" disabled={disabled || boundary.length <= 3} onClick={() => onOutline(boundary.filter((_, i) => i !== index))}>Remove corner {index + 1}</button>
        </div>
      </div>
    </li>)}</ol>
  </details>
}

function TentArranger({ layout, disabled, onArrange }: { layout: SiteLayout; disabled: boolean; onArrange(items: SiteItem[]): void }) {
  const xs = layout.boundary.map(p => p[0]), ys = layout.boundary.map(p => p[1])
  const [form, setForm] = useState({ count: 15, perGroup: 8, gapFt: 1, breakFt: 12, width: 10, depth: 10, startX: Math.min(...xs) + 4, startY: Math.min(...ys) + 4, groupsOnNewRows: true, replace: true })
  const set = (patch: Partial<typeof form>) => setForm(value => ({ ...value, ...patch }))
  const kept = form.replace ? layout.items.filter(item => item.kind !== 'tent') : layout.items
  const tooMany = kept.length + form.count > maxSiteItems
  return <details className="layout-arranger">
    <summary>Lay out a row of tents</summary>
    <p className="layout-note">Numbers tents in order. Gaps under 12 ft count as one side-by-side group for the fire code; a break of 12 ft or more starts a new group.</p>
    <div className="layout-fields">
      <NumberField label="Number of tents" value={form.count} min={1} max={150} integer disabled={disabled} onCommit={count => set({ count })} />
      <NumberField label="Tents per group" value={form.perGroup} min={1} max={150} integer disabled={disabled} onCommit={perGroup => set({ perGroup })} />
      <NumberField label="Gap between tents (ft)" value={form.gapFt} min={0} max={50} step={0.5} disabled={disabled} onCommit={gapFt => set({ gapFt })} />
      <NumberField label="Break between groups (ft)" value={form.breakFt} min={0} max={100} step={0.5} disabled={disabled} onCommit={breakFt => set({ breakFt })} />
      <NumberField label="Tent width (ft)" value={form.width} min={4} max={60} step={0.5} disabled={disabled} onCommit={width => set({ width })} />
      <NumberField label="Tent depth (ft)" value={form.depth} min={4} max={60} step={0.5} disabled={disabled} onCommit={depth => set({ depth })} />
      <NumberField label="First tent left edge (ft)" value={form.startX} min={-2000} max={2000} step={0.5} disabled={disabled} onCommit={startX => set({ startX })} />
      <NumberField label="First tent top edge (ft)" value={form.startY} min={-2000} max={2000} step={0.5} disabled={disabled} onCommit={startY => set({ startY })} />
      <label className="layout-check"><input type="checkbox" checked={form.groupsOnNewRows} disabled={disabled} onChange={e => set({ groupsOnNewRows: e.target.checked })} />Start each group on a new row</label>
      <label className="layout-check"><input type="checkbox" checked={form.replace} disabled={disabled} onChange={e => set({ replace: e.target.checked })} />Replace the tents already placed</label>
    </div>
    {tooMany && <p className="layout-note" role="status">That would exceed {maxSiteItems} site items.</p>}
    <button type="button" disabled={disabled || tooMany} onClick={() => onArrange([...kept, ...arrangeTents(form, kept.map(item => item.id))])}>Lay out {form.count} tents</button>
  </details>
}

function NumberField({ label, value, min, max, step = 1, integer = false, disabled, onCommit }: {
  label: string; value: number; min: number; max: number; step?: number; integer?: boolean; disabled?: boolean; onCommit(value: number): void
}) {
  const [text, setText] = useState(String(value))
  useEffect(() => { setText(current => Number(current) === value ? current : String(value)) }, [value])
  const valid = (n: number) => Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n))
  return <label>{label}<input type="number" inputMode="decimal" value={text} min={min} max={max} step={step} disabled={disabled}
    aria-invalid={!valid(Number(text)) || text === '' ? true : undefined}
    onChange={e => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && valid(n)) onCommit(n) }}
    onBlur={() => { if (text === '' || !valid(Number(text))) setText(String(value)) }} /></label>
}

/** Print only the site plan: the title block and drawing on page 1, then the checks, vendors and inventory. */
function printSitePlan() {
  document.body.dataset.print = 'site'
  const done = () => { delete document.body.dataset.print; window.removeEventListener('afterprint', done) }
  window.addEventListener('afterprint', done)
  window.print()
}

function downloadSvg(eventId: string, name: string) {
  const current = document.getElementById(`site-layout-svg-${eventId}`) as SVGSVGElement | null
  if (!current) return
  const copy = current.cloneNode(true) as SVGSVGElement
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  copy.querySelectorAll('.sl-selected,.sl-focus').forEach(node => node.remove())
  const [, , w, h] = (copy.getAttribute('viewBox') ?? '0 0 100 100').split(' ').map(Number)
  copy.setAttribute('width', String(Math.round(w * 4))); copy.setAttribute('height', String(Math.round(h * 4)))
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml;charset=utf-8' }))
  const link = document.createElement('a'); link.href = url
  link.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site'}-layout.svg`; link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
