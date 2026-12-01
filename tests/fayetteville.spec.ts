import { expect, test } from '@playwright/test'

const api = '/api/v1/organizations/sandbox'
test.beforeEach(async ({ page }) => {
  page.on('dialog', dialog => dialog.accept())
  // Real City reference data is a pinned local snapshot; the browser makes no upstream requests.
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['127.0.0.1', 'localhost'].includes(url.hostname) || ['blob:', 'data:'].includes(url.protocol) ? route.continue() : route.abort()
  })
})

test('default root opens the seeded Downtown Fayetteville practice plan on a ready map', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Downtown Fayetteville practice plan' })).toBeVisible()
  await expect(page.getByText('Downtown Fayetteville, NC · 2026-11-20', { exact: true })).toBeVisible()
  await expect(page.getByText('No restrictions are recorded.')).toBeVisible()
  await expect(page.locator('.map-figure')).toHaveAttribute('data-map-state', 'ready', { timeout: 25_000 })
  const streets = page.getByRole('combobox', { name: 'Street', exact: true })
  await expect(streets.locator('option')).toHaveCount(68)
  await expect(streets.locator('option[value="Hay St"]')).toHaveCount(1)
  await expect(page.getByRole('combobox', { name: 'From intersection', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Add restriction' })).toBeDisabled()
  await page.getByRole('combobox', { name: 'Location type', exact: true }).selectOption('intersection')
  const intersections = page.getByRole('combobox', { name: 'Intersection', exact: true })
  await expect(intersections.locator('option[value^="intersection-"]')).toHaveCount(127)
  await intersections.selectOption({ index: 1 })
  await page.getByRole('button', { name: 'Add restriction' }).click()
  await expect(page.getByText('Restriction 1 · One location')).toBeVisible()
  await page.getByRole('combobox', { name: 'Location type', exact: true }).selectOption('written')
  await page.getByRole('button', { name: 'Add restriction' }).click()
  await expect(page.getByText('Restriction 2 · Written limits — unmapped')).toBeVisible()
})

test('real City street saves with its pinned source anchor and visible attribution', async ({ page, request }) => {
  const created = await request.post(`${api}/events`, {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title: `Fayetteville street ${test.info().project.name} ${crypto.randomUUID()}`, date: '2026-11-20', regionId: 'fayetteville' },
  })
  expect(created.status()).toBe(201)
  const event = await created.json()
  expect(event.regionId).toBe('fayetteville')

  await page.goto(`/?event=${event.id}&map=openlayers`)
  await expect(page.locator('.map-figure')).toHaveAttribute('data-map-engine', 'openlayers')
  await expect(page.locator('.map-figure')).toHaveAttribute('data-map-state', 'ready', { timeout: 25_000 })
  await expect(page.getByText(/City of Fayetteville/).first()).toBeVisible()
  await expect(page.getByText(/2026-10-11/).first()).toBeVisible()

  await page.getByRole('combobox', { name: 'Street', exact: true }).selectOption('Hay St')
  await page.getByRole('combobox', { name: 'From intersection', exact: true }).selectOption({ label: 'Market Sq' })
  await page.getByRole('combobox', { name: 'To intersection', exact: true }).selectOption({ label: 'Anderson St / Donaldson St' })
  await page.getByRole('button', { name: 'Add restriction' }).click()
  await expect(page.getByLabel('Location description')).toHaveValue(/Hay St/)
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()

  const saved = await (await request.get(`${api}/events/${event.id}`)).json()
  expect(saved.plan.entries).toHaveLength(1)
  const entry = saved.plan.entries[0]
  expect(entry.referenceId).toBe('city-2772')
  expect(entry.label).toMatch(/Hay St/)
  expect(entry.reference).toMatchObject({ sourceId: 'fayetteville-fay-streets', datasetVersion: 'dta-2026-10-11', featureId: 'city-2772', measurementCRS: 'EPSG:2264', startFraction: 0, endFraction: 1 })
  // Real geometry is WGS84 near downtown, not the synthetic fixture offsets around the demo center.
  expect(entry.geometry.type).toBe('LineString')
  expect(entry.geometry.coordinates.length).toBeGreaterThanOrEqual(2)
  for (const [lon, lat] of entry.geometry.coordinates as [number, number][]) {
    expect(lon).toBeGreaterThan(-78.89); expect(lon).toBeLessThan(-78.87)
    expect(lat).toBeGreaterThan(35.045); expect(lat).toBeLessThan(35.06)
  }
  expect(JSON.stringify(entry)).not.toContain('synthetic')
})

test('asks for a specific Market Square route and blocks disconnected endpoints', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/')
  const street = page.getByRole('combobox', { name: 'Street', exact: true })
  const from = page.getByRole('combobox', { name: 'From intersection', exact: true })
  const to = page.getByRole('combobox', { name: 'To intersection', exact: true })
  const add = page.getByRole('button', { name: 'Add restriction' })
  await street.selectOption('Market Sq')
  await street.focus()
  await page.keyboard.press('Tab')
  await expect(from).toBeFocused()
  await from.selectOption({ label: 'Hay St' })
  await to.selectOption({ label: 'Green St' })
  await expect(add).toBeDisabled()
  const route = page.getByRole('combobox', { name: 'Route around Market Sq', exact: true })
  await expect(route.locator('option')).toHaveCount(3)
  await route.selectOption({ label: 'Via Gillespie St and Person St (3 blocks)' })
  await expect(page.getByText('3 connected blocks selected.')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  const targets = page.locator('.restriction-picker').getByRole('combobox')
  expect(await targets.evaluateAll(controls => controls.every(control => control.getBoundingClientRect().height >= 44))).toBe(true)
  await expect(add).toBeEnabled()
  await street.selectOption('Winslow St')
  await expect(from).toHaveValue('')
  await expect(to).toBeDisabled()
  await from.selectOption({ label: 'Blount St' })
  await to.selectOption({ label: 'Franklin St' })
  await expect(page.getByText(/No continuous mapped stretch connects these ends/)).toBeVisible()
  await expect(add).toBeDisabled()
})
