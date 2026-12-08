// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
})
