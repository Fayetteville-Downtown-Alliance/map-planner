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
  const streets = page.getByRole('combobox', { name: /^Location/ })
  // 175 real line blocks plus the written-location option; synthetic fixtures are not offered here.
  await expect(streets.locator('option[value^="city-"]')).toHaveCount(175)
  await expect(streets.locator('option[value^="intersection-"]')).toHaveCount(127)
  await expect(streets.locator('option[value="city-2772"]')).toContainText('Hay St')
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

  await page.getByRole('combobox', { name: /^Location/ }).selectOption('city-2772')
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
