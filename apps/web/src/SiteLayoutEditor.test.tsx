// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { lonLatFromLocal, siteLayoutPresets, topBearing, type SiteLayout } from '@map-planner/domain'
import { SiteLayoutEditor } from './SiteLayoutEditor'

afterEach(cleanup)
const preset = () => structuredClone(siteLayoutPresets.find(p => p.id === 'arts-council-lot')!.layout)
function Harness({ initial, onChange }: { initial?: SiteLayout; onChange?: (value?: SiteLayout) => void }) {
  const [value, setValue] = useState(initial)
  return <SiteLayoutEditor eventId="e1" regionId="fayetteville" value={value} onChange={next => { setValue(next); onChange?.(next) }} />
}
const drawing = () => screen.getByRole('group', { name: /site layout drawing/ })

describe('event site layout editor', () => {
  it('starts the Arts Council use case from the regional preset', () => {
    const change = vi.fn()
    render(<Harness onChange={change} />)
    fireEvent.click(screen.getByRole('button', { name: /Start from Arts Council lot/ }))
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ ruleSet: 'nc-fire-code-2018' }))
    const svg = drawing()
    expect(svg.querySelectorAll('[data-kind=tent]')).toHaveLength(15)
    expect(svg.querySelectorAll('[data-kind=trash-can]')).toHaveLength(10)
    for (const name of [/Art Center \(Arts Council\)/, /Cultural performance/, /Chess Park: mahjong competition/, /Public restrooms at the Art Center/, /Public restroom at Muse & Co/, /Greg's Pottery/, /Walkway to Chess Park and Muse & Co/, /Dumpster access/])
      expect(within(svg).getByRole('button', { name })).toBeTruthy()
    expect(screen.getByText(/No spacing problems found · 2 tent groups: 8 tents, 800 sq ft; 7 tents, 700 sq ft/)).toBeTruthy()
  })

  it('is not offered outside the Fayetteville area, where a blank site is the start', () => {
    render(<SiteLayoutEditor eventId="e2" regionId="demo-west" onChange={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /Arts Council/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Start a blank site' })).toBeTruthy()
  })

  it('moves a tent with the keyboard and reports it entering the center aisle', () => {
    const change = vi.fn()
    render(<Harness initial={preset()} onChange={change} />)
    const tent = within(drawing()).getByRole('button', { name: /^Tent 01,/ })
    tent.focus()
    fireEvent.keyDown(tent, { key: 'ArrowUp', shiftKey: true })
    expect(change.mock.lastCall![0].items.find((i: { id: string }) => i.id === 'tent-1')).toMatchObject({ x: 38, y: 19 })
    expect(screen.getByText(/Tent 01 is inside Center aisle/)).toBeTruthy()
    expect(within(drawing()).getByRole('button', { name: /^Tent 01,.*has a problem/ })).toBeTruthy()
  })

  it('edits a selected tent: vendor, sidewalls and removal', () => {
    const change = vi.fn()
    render(<Harness initial={preset()} onChange={change} />)
    fireEvent.click(within(drawing()).getByRole('button', { name: /^Tent 05,/ }))
    fireEvent.change(screen.getByLabelText('Vendor'), { target: { value: 'Cape Fear Candles' } })
    fireEvent.change(screen.getByLabelText('Sides'), { target: { value: 'walls' } })
    expect(change.mock.lastCall![0].items.find((i: { id: string }) => i.id === 'tent-5')).toMatchObject({ vendor: 'Cape Fear Candles', sides: 'walls' })
    expect(screen.getByText(/Tent 05 has sidewalls/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tent 05' }))
    expect(drawing().querySelectorAll('[data-kind=tent]')).toHaveLength(14)
  })

  it('lays out 15 tents in groups of 8 with a 12 ft break on a blank site', () => {
    const change = vi.fn()
    render(<SiteLayoutEditor eventId="e3" regionId="demo-west" value={{ name: 'Blank', ruleSet: 'nc-fire-code-2018', boundary: [[0, 0], [120, 0], [120, 60], [0, 60]], items: [] }} onChange={change} />)
    fireEvent.click(screen.getByText('Lay out a row of tents'))
    fireEvent.click(screen.getByRole('button', { name: 'Lay out 15 tents' }))
    const items = change.mock.lastCall![0].items
    expect(items).toHaveLength(15)
    expect(items[8].y - items[7].y).toBe(22)
  })

  it('asks before removing the whole layout', () => {
    const change = vi.fn()
    render(<Harness initial={preset()} onChange={change} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove site layout…' }))
    expect(change).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Remove the whole site layout' }))
    expect(change).toHaveBeenLastCalledWith(undefined)
  })

  it('asks the map for placement and turns a placed site about its center', () => {
    const place = vi.fn(), change = vi.fn()
    const blank: SiteLayout = { name: 'Blank', ruleSet: 'nc-fire-code-2018', boundary: [[0, 0], [100, 0], [100, 40], [0, 40]], items: [] }
    const { rerender } = render(<SiteLayoutEditor eventId="m" regionId="demo-west" value={blank} onChange={change} onPlaceOnMap={place} />)
    fireEvent.click(screen.getByRole('button', { name: 'Place site on the draft map' }))
    expect(place).toHaveBeenCalledWith('site')
    rerender(<SiteLayoutEditor eventId="m" regionId="demo-west" value={blank} onChange={change} onPlaceOnMap={place} mapTarget="site" />)
    expect(screen.getByText('Click the draft map where the center of the site should go.')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel map placement' })[0])
    expect(place).toHaveBeenLastCalledWith('')

    const layout = preset()
    rerender(<SiteLayoutEditor eventId="m" regionId="fayetteville" value={layout} onChange={change} onPlaceOnMap={place} selectedId="tent-1" onSelect={vi.fn()} />)
    expect((screen.getByLabelText('Drawing top faces (degrees from north)') as HTMLInputElement).value).toBe('19.9')
    fireEvent.change(screen.getByLabelText('Drawing top faces (degrees from north)'), { target: { value: '0' } })
    const turned = change.mock.lastCall![0] as SiteLayout
    expect(topBearing(turned.anchor!)).toBeCloseTo(0)
    const centre = (l: SiteLayout) => lonLatFromLocal(l.anchor!, 13, -11.5)
    expect(centre(turned)[0]).toBeCloseTo(centre(layout)[0], 6); expect(centre(turned)[1]).toBeCloseTo(centre(layout)[1], 6)
    fireEvent.click(screen.getByRole('button', { name: 'Place on the draft map' }))
    expect(place).toHaveBeenLastCalledWith('tent-1')
  })

  it('keeps the drawing to one tab stop, marks the group break and frames the lot until surroundings are shown', () => {
    render(<Harness initial={preset()} />)
    const svg = drawing()
    expect(svg.querySelectorAll('[tabindex="0"]')).toHaveLength(1)
    expect(within(svg).getByRole('img', { name: 'Break between tent groups: 17 ft' })).toBeTruthy()
    const framed = svg.getAttribute('viewBox')!.split(' ').map(Number)
    fireEvent.click(screen.getByLabelText('Show surroundings'))
    const wide = drawing().getAttribute('viewBox')!.split(' ').map(Number)
    expect(wide[3]).toBeGreaterThan(framed[3] + 100) // Hay St and the Art Center front come into view
    fireEvent.click(screen.getByLabelText('Show distances'))
    expect(within(drawing()).queryByRole('img', { name: /Break between tent groups/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(drawing().getAttribute('data-zoom')).toBe('1.5')
  })

  it('reveals the item editor after a tap on a narrow screen', () => {
    const matchMedia = vi.fn(() => ({ matches: true })) as unknown as typeof window.matchMedia
    vi.stubGlobal('matchMedia', matchMedia)
    const scrolled = vi.fn(); Element.prototype.scrollIntoView = scrolled
    render(<Harness initial={preset()} />)
    fireEvent.click(within(drawing()).getByRole('button', { name: /^Tent 07,/ }))
    expect(scrolled).toHaveBeenCalled()
    expect(document.activeElement?.textContent).toBe('Edit Tent 07')
    vi.unstubAllGlobals()
  })

  it('undoes a removal and a burst of arrow moves in one step each, and redoes them', () => {
    const change = vi.fn()
    render(<Harness initial={preset()} onChange={change} />)
    const at = (id: string) => change.mock.lastCall![0].items.find((i: { id: string }) => i.id === id)
    const tent = within(drawing()).getByRole('button', { name: /^Tent 01,/ })
    tent.focus()
    for (let i = 0; i < 3; i++) fireEvent.keyDown(tent, { key: 'ArrowLeft' })
    expect(at('tent-1').x).toBe(35)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tent 01' }))
    expect(drawing().querySelectorAll('[data-kind=tent]')).toHaveLength(14)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(drawing().querySelectorAll('[data-kind=tent]')).toHaveLength(15)
    expect(at('tent-1').x).toBe(35)
    fireEvent.keyDown(screen.getByRole('button', { name: 'Undo' }), { key: 'z', ctrlKey: true })
    expect(at('tent-1').x).toBe(38) // the three arrow moves were one step
    fireEvent.keyDown(screen.getByRole('button', { name: 'Redo' }), { key: 'z', ctrlKey: true, shiftKey: true })
    expect(at('tent-1').x).toBe(35)
    // Ctrl+Z inside a text field is left to the field.
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Site name' }), { key: 'z', ctrlKey: true })
    expect(at('tent-1').x).toBe(35)
  })

  it('selects a tent group and moves, turns and removes it together', () => {
    const change = vi.fn()
    render(<Harness initial={preset()} onChange={change} />)
    const svg = () => drawing()
    fireEvent.click(within(svg()).getByRole('button', { name: /^Tent 03,/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Select tent group' }))
    expect(screen.getByRole('heading', { name: '8 items selected' })).toBeTruthy()
    const tent = within(svg()).getByRole('button', { name: /^Tent 05,/ })
    fireEvent.keyDown(tent, { key: 'ArrowUp' })
    const items = change.mock.lastCall![0].items as { id: string; y: number }[]
    expect(items.filter(i => /^tent-[1-8]$/.test(i.id)).every(i => i.y === 28)).toBe(true)
    expect(items.find(i => i.id === 'tent-9')!.y).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: 'Remove 8 items' }))
    expect(svg().querySelectorAll('[data-kind=tent]')).toHaveLength(7)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(svg().querySelectorAll('[data-kind=tent]')).toHaveLength(15)
  })

  it('adds and drops items from the selection with Shift+click', () => {
    render(<Harness initial={preset()} />)
    const pick = (n: string, shiftKey = false) => fireEvent.click(within(drawing()).getByRole('button', { name: new RegExp(`^Tent ${n},`) }), { shiftKey })
    pick('01'); pick('02', true); pick('09', true)
    expect(screen.getByRole('heading', { name: '3 items selected' })).toBeTruthy()
    pick('02', true)
    expect(screen.getByRole('heading', { name: '2 items selected' })).toBeTruthy()
    pick('12')
    expect(screen.getByRole('heading', { name: 'Edit Tent 12' })).toBeTruthy()
  })

  it('parks a food truck at the curb and asks for a parking restriction until the street plan has one', () => {
    const layout = preset()
    layout.items.push({ id: 'truck', kind: 'food-truck', label: 'Taco truck', x: 100, y: 10, width: 24, depth: 8.5, rotation: 90, cooking: true })
    const { rerender } = render(<SiteLayoutEditor eventId="c" regionId="fayetteville" value={layout} onChange={vi.fn()} selectedId="truck" onSelect={vi.fn()} />)
    expect(screen.getByText(/Taco truck extends outside the site boundary/)).toBeTruthy()
    const change = vi.fn()
    rerender(<SiteLayoutEditor eventId="c" regionId="fayetteville" value={layout} onChange={change} selectedId="truck" onSelect={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('Parked at the curb (on the street)'))
    const parked = change.mock.lastCall![0] as SiteLayout
    expect(parked.items.find(i => i.id === 'truck')).toMatchObject({ placement: 'curb' })
    rerender(<SiteLayoutEditor eventId="c" regionId="fayetteville" value={parked} onChange={change} selectedId="truck" onSelect={vi.fn()} />)
    expect(screen.queryByText(/Taco truck extends outside/)).toBeNull()
    expect(screen.getByText(/Taco truck is parked at the curb. Add a parking restriction/)).toBeTruthy()
    rerender(<SiteLayoutEditor eventId="c" regionId="fayetteville" value={parked} onChange={change} selectedId="truck" onSelect={vi.fn()} parkingRestriction />)
    expect(screen.queryByText(/parked at the curb. Add a parking restriction/)).toBeNull()
  })

  it('edits the site outline with corner fields and refuses an outline that crosses itself', async () => {
    const change = vi.fn()
    const blank: SiteLayout = { name: 'Blank', ruleSet: 'nc-fire-code-2018', boundary: [[0, 0], [100, 0], [100, 50], [0, 50]], items: [] }
    render(<Harness initial={blank} onChange={change} />)
    expect(drawing().querySelectorAll('[data-corner]')).toHaveLength(0)
    fireEvent.click(screen.getByText('Edit site outline'))
    await waitFor(() => expect(drawing().querySelectorAll('[data-corner]')).toHaveLength(4))
    fireEvent.click(screen.getByRole('button', { name: 'Add corner after 2' }))
    expect((change.mock.lastCall![0] as SiteLayout).boundary).toEqual([[0, 0], [100, 0], [100, 25], [100, 50], [0, 50]])
    fireEvent.change(screen.getByLabelText('Corner 3 left–right (ft)'), { target: { value: '-50' } })
    expect(screen.getByRole('alert').textContent).toMatch(/crosses itself.*last valid outline is kept/)
    expect((change.mock.lastCall![0] as SiteLayout).boundary).toHaveLength(5)
    fireEvent.change(screen.getByLabelText('Corner 3 left–right (ft)'), { target: { value: '120' } })
    expect((change.mock.lastCall![0] as SiteLayout).boundary[2]).toEqual([120, 25])
    fireEvent.click(screen.getByRole('button', { name: 'Remove corner 3' }))
    expect((change.mock.lastCall![0] as SiteLayout).boundary).toHaveLength(4)
  })
})
