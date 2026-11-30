import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { PlannerStore } from './store'
import { emptyPlan } from '@map-planner/domain'
it('adds one empty Fayetteville practice event to a returning workspace without changing existing records', () => {
  const directory = mkdtempSync(join(tmpdir(), 'map-planner-store-'))
  const path = join(directory, 'migrate.sqlite')
  let store: PlannerStore | undefined
  try {
    store = new PlannerStore(path)
    const existing = store.create('sandbox', 'seed-event-v1', { title: 'Demonstration street festival', date: '2026-11-20', regionId: 'demo-east' })
    const saved = store.update('sandbox', existing.id, randomUUID(), 0, 'save', { ...emptyPlan(), notes: 'Keep me' })
    store.close(); store = new PlannerStore(path)
    store.seed(); store.seed()
    store.close(); store = new PlannerStore(path)
    store.seed()
    const events = store.list('sandbox')
    const fayetteville = events.filter(event => event.regionId === 'fayetteville')
    expect(events).toHaveLength(2)
    expect(fayetteville).toHaveLength(1)
    expect(fayetteville[0]).toMatchObject({ title: 'Downtown Fayetteville practice plan', date: '2026-11-20', revision: 0, publication: null })
    expect(fayetteville[0].plan).toEqual(emptyPlan())
    expect(store.receipt('sandbox', 'seed-fayetteville-v1').id).toBe(fayetteville[0].id)
    expect(store.get('sandbox', existing.id)).toEqual(saved)
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }) }
})
it('retains data and receipts after restart and rejects a second connection stale write', () => {
  const directory = mkdtempSync(join(tmpdir(), 'map-planner-store-'))
  const path = join(directory, 'test.sqlite')
  let first: PlannerStore | undefined
  let second: PlannerStore | undefined
  try {
    first = new PlannerStore(path)
    const key = randomUUID()
    const event = first.create('sandbox', key, { title: 'Persistence fixture', date: '2026-11-20', regionId: 'demo-west' })
    first.close(); first = new PlannerStore(path)
    second = new PlannerStore(path)
    expect(first.receipt('sandbox', key).id).toBe(event.id)
    first.update('sandbox', event.id, randomUUID(), 0, 'save', { ...emptyPlan(), notes: 'Accepted revision' })
    expect(() => second!.update('sandbox', event.id, randomUUID(), 0, 'save', emptyPlan())).toThrow(/changed elsewhere/)
    expect(second.get('sandbox', event.id).plan.notes).toBe('Accepted revision')
  } finally { first?.close(); second?.close(); rmSync(directory, { recursive: true, force: true }) }
})
