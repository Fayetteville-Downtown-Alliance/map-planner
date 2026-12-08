import { useMemo, useState } from 'react'
import { itemName, siteItemCatalog, vendorKinds, type SiteItem } from '@map-planner/domain'

/** Vendor spots in walking order: tents by number, then tables, then food trucks. */
export function vendorSpots(items: SiteItem[]): SiteItem[] {
  const rank = { tent: 0, table: 1, 'food-truck': 2 } as Record<string, number>
  const number = (item: SiteItem) => /^\d+$/.test(item.label) ? Number(item.label) : Number.POSITIVE_INFINITY
  return items.filter(item => vendorKinds.has(item.kind))
    .sort((a, b) => rank[a.kind] - rank[b.kind] || number(a) - number(b) || a.label.localeCompare(b.label, 'en', { numeric: true }))
}

function csvCells(line: string): string[] {
  const cells: string[] = []; let cell = '', quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { cells.push(cell); cell = '' }
    else cell += ch
  }
  cells.push(cell)
  return cells.map(value => value.trim())
}
const normal = (label: string) => label.trim().replace(/^tent\s+/i, '').replace(/^0+(?=\d)/, '').toLowerCase()

export type Assignment = { id: string; spot: string; vendor: string; replaces?: string }
export type PastePreview = { assignments: Assignment[]; unmatched: string[]; skipped: number }
/**
 * Turn pasted text into assignments. A header row naming "vendor" (and "spot" or "label") matches rows to spots by label;
 * otherwise each line is one vendor, filled into spots in order. Filled spots are kept unless `replace` is set.
 */
export function previewPaste(text: string, items: SiteItem[], replace: boolean): PastePreview {
  const spots = vendorSpots(items)
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const header = lines[0] ? csvCells(lines[0]).map(cell => cell.toLowerCase()) : []
  const vendorColumn = header.indexOf('vendor'), spotColumn = header.findIndex(cell => cell === 'spot' || cell === 'label' || cell === 'tent')
  const assignments: Assignment[] = [], unmatched: string[] = []
  let skipped = 0
  const assign = (spot: SiteItem, vendor: string) => {
    if (spot.vendor && !replace) { skipped++; return }
    assignments.push({ id: spot.id, spot: itemName(spot), vendor, ...(spot.vendor && spot.vendor !== vendor ? { replaces: spot.vendor } : {}) })
  }
  if (vendorColumn >= 0 && spotColumn >= 0) {
    for (const line of lines.slice(1)) {
      const cells = csvCells(line), vendor = (cells[vendorColumn] ?? '').slice(0, 120), label = cells[spotColumn] ?? ''
      if (!vendor) continue
      const spot = spots.find(item => normal(item.label) === normal(label) || item.id === label)
      if (spot) assign(spot, vendor); else unmatched.push(`${label}: ${vendor}`)
    }
  } else {
    const names = (vendorColumn >= 0 ? lines.slice(1).map(line => csvCells(line)[vendorColumn] ?? '') : lines).map(name => name.slice(0, 120)).filter(Boolean)
    const open = replace ? spots : spots.filter(spot => !spot.vendor)
    skipped = replace ? 0 : spots.length - open.length
    names.forEach((name, i) => { if (open[i]) assign(open[i], name); else unmatched.push(name) })
  }
  return { assignments, unmatched, skipped }
}

/** One CSV cell, quoted, with spreadsheet formulas neutralised. */
export function csvCell(value: string | number): string {
  let text = String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}
export function rosterCsv(items: SiteItem[]): string {
  const rows = [['Spot', 'Kind', 'Vendor', 'Left-right ft', 'Up-down ft', 'Notes'],
    ...vendorSpots(items).map(item => [itemName(item), siteItemCatalog[item.kind].name, item.vendor ?? '', item.x, item.y, item.notes ?? ''])]
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function VendorRoster({ items, disabled, selectedId, onSelect, onAssign, fileName }: {
  items: SiteItem[]; disabled: boolean; selectedId: string; fileName: string
  onSelect(id: string): void; onAssign(vendors: Record<string, string | undefined>): void
}) {
  const spots = useMemo(() => vendorSpots(items), [items])
  const [text, setText] = useState(''), [replace, setReplace] = useState(false), [preview, setPreview] = useState<PastePreview | null>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const filled = spots.filter(spot => spot.vendor).length
  const download = () => {
    const url = URL.createObjectURL(new Blob([rosterCsv(items)], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a'); link.href = url; link.download = fileName; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section className="vendor-roster" aria-labelledby="vendor-roster-heading">
    <div className="vendor-roster-heading">
      <h3 id="vendor-roster-heading">Vendors</h3>
      <p className="layout-note">{filled} of {spots.length} spots assigned</p>
    </div>
    {spots.length === 0 ? <p className="layout-note">Add tents, tables or food trucks to assign vendors.</p> : <>
      <div className="vendor-roster-table">
        <table>
          <thead><tr><th scope="col">Spot</th><th scope="col" className="roster-kind">Kind</th><th scope="col">Vendor</th></tr></thead>
          <tbody>{spots.map(spot => <tr key={spot.id} aria-selected={spot.id === selectedId || undefined}>
            <th scope="row"><button type="button" className="link-button" aria-label={`Show ${itemName(spot)} in the drawing`} onClick={() => onSelect(spot.id)}>{itemName(spot)}</button></th>
            <td className="roster-kind">{siteItemCatalog[spot.kind].name}</td>
            <td><input aria-label={`Vendor for ${itemName(spot)}`} value={spot.vendor ?? ''} maxLength={120} disabled={disabled}
              onChange={e => onAssign({ [spot.id]: e.target.value || undefined })} /></td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="actions">
        <button type="button" disabled={disabled} aria-expanded={pasteOpen} onClick={() => { setPasteOpen(open => !open); setPreview(null) }}>Paste vendor list</button>
        <button type="button" onClick={download}>Download roster CSV</button>
      </div>
      {pasteOpen && <div className="vendor-paste">
        <label>Vendor names, one per line, or CSV with a header row such as <code>spot,vendor</code>
          <textarea rows={6} value={text} disabled={disabled} onChange={e => { setText(e.target.value); setPreview(null) }} /></label>
        <label className="layout-check"><input type="checkbox" checked={replace} disabled={disabled} onChange={e => { setReplace(e.target.checked); setPreview(null) }} />Replace vendors already assigned</label>
        <button type="button" disabled={disabled || !text.trim()} onClick={() => setPreview(previewPaste(text, items, replace))}>Preview assignments</button>
        {preview && <div className="vendor-preview" role="status">
          <p>{preview.assignments.length} {preview.assignments.length === 1 ? 'assignment' : 'assignments'}{preview.skipped ? `; ${preview.skipped} spots already assigned are kept` : ''}{preview.unmatched.length ? `; ${preview.unmatched.length} not placed` : ''}.</p>
          <ul>{preview.assignments.map(a => <li key={a.id}>{a.spot}: {a.vendor}{a.replaces ? ` (replaces ${a.replaces})` : ''}</li>)}</ul>
          {preview.unmatched.length > 0 && <p className="layout-note">Not placed: {preview.unmatched.join('; ')}. Add more spots or check the spot names.</p>}
          <button type="button" className="primary" disabled={disabled || !preview.assignments.length} onClick={() => {
            onAssign(Object.fromEntries(preview.assignments.map(a => [a.id, a.vendor])))
            setPreview(null); setText(''); setPasteOpen(false)
          }}>Assign {preview.assignments.length} vendors</button>
        </div>}
      </div>}
    </>}
  </section>
}
