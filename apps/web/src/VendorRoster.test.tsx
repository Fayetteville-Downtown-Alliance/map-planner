// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { siteLayoutPresets, type SiteItem } from '@map-planner/domain'
import { csvCell, previewPaste, rosterCsv, VendorRoster, vendorSpots } from './VendorRoster'

afterEach(cleanup)
const items = () => structuredClone(siteLayoutPresets.find(p => p.id === 'arts-council-lot')!.layout.items)
const names = Array.from({ length: 15 }, (_, i) => `Vendor ${i + 1}`)

describe('vendor roster helpers', () => {
  it('orders spots by tent number, then tables and food trucks', () => {
    const extra: SiteItem[] = [{ id: 'truck', kind: 'food-truck', label: 'Taco truck', x: 0, y: 0, width: 24, depth: 8.5, rotation: 0 }]
    expect(vendorSpots([...items(), ...extra]).map(s => s.label)).toEqual([...Array.from({ length: 15 }, (_, i) => String(i + 1).padStart(2, '0')), 'Taco truck'])
  })

  it('fills open spots in order from a pasted list and keeps assigned vendors unless told to replace them', () => {
    const list = items(); list.find(i => i.id === 'tent-2')!.vendor = 'Already here'
    const kept = previewPaste(names.slice(0, 3).join('\n'), list, false)
    expect(kept.assignments.map(a => [a.spot, a.vendor])).toEqual([['Tent 01', 'Vendor 1'], ['Tent 03', 'Vendor 2'], ['Tent 04', 'Vendor 3']])
    expect(kept.skipped).toBe(1)
    const replaced = previewPaste(names.slice(0, 2).join('\n'), list, true)
    expect(replaced.assignments[1]).toEqual({ id: 'tent-2', spot: 'Tent 02', vendor: 'Vendor 2', replaces: 'Already here' })
    expect(previewPaste([...names, 'Sixteen'].join('\n'), items(), false).unmatched).toEqual(['Sixteen'])
  })

  it('matches CSV rows by spot label, including quoted names', () => {
    const preview = previewPaste('spot,vendor\n07,"Cape Fear Candles, LLC"\nTent 15,Hay St Honey\n99,Nobody', items(), false)
    expect(preview.assignments.map(a => [a.id, a.vendor])).toEqual([['tent-7', 'Cape Fear Candles, LLC'], ['tent-15', 'Hay St Honey']])
    expect(preview.unmatched).toEqual(['99: Nobody'])
  })

  it('neutralises spreadsheet formulas in the CSV export', () => {
    expect(csvCell('=HYPERLINK(1)')).toBe(`"'=HYPERLINK(1)"`)
    expect(csvCell('-5')).toBe(`"'-5"`)
    expect(csvCell('Say "hi"')).toBe('"Say ""hi"""')
    const list = items(); list[0].vendor = '=HYPERLINK(1)'
    expect(rosterCsv(list).split('\r\n')[1]).toContain(`"'=HYPERLINK(1)"`)
  })
})

describe('vendor roster table', () => {
  it('assigns 15 pasted vendors in one action after a preview', () => {
    const assign = vi.fn()
    render(<VendorRoster items={items()} disabled={false} selectedId="" onSelect={vi.fn()} onAssign={assign} fileName="v.csv" />)
    expect(screen.getByText('0 of 15 spots assigned')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Paste vendor list' }))
    fireEvent.change(screen.getByRole('textbox', { name: /Vendor names/ }), { target: { value: names.join('\n') } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview assignments' }))
    expect(screen.getByText('Tent 15: Vendor 15')).toBeTruthy()
    expect(assign).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Assign 15 vendors' }))
    expect(assign).toHaveBeenCalledTimes(1)
    expect(Object.keys(assign.mock.lastCall![0])).toHaveLength(15)
    expect(assign.mock.lastCall![0]['tent-9']).toBe('Vendor 9')
  })

  it('edits one vendor inline and shows a spot in the drawing', () => {
    const assign = vi.fn(), select = vi.fn()
    render(<VendorRoster items={items()} disabled={false} selectedId="" onSelect={select} onAssign={assign} fileName="v.csv" />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Vendor for Tent 04' }), { target: { value: 'Pottery' } })
    expect(assign).toHaveBeenLastCalledWith({ 'tent-4': 'Pottery' })
    fireEvent.click(screen.getByRole('button', { name: 'Show Tent 04 in the drawing' }))
    expect(select).toHaveBeenCalledWith('tent-4')
  })
})
