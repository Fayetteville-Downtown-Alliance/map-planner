import { expect, test } from '@playwright/test'
import { chooseLocation } from './support/location-search'

test('maps and moves vendor booths, recovers a mixed draft, and publishes the reviewed items', async ({ page, request }) => {
  const response = await request.post('/api/v1/organizations/sandbox/events', {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title: 'Synthetic Hay Street market', regionId: 'fayetteville', date: '2026-11-20' },
  })
  expect(response.status()).toBe(201)
  const { id } = await response.json()
  await page.goto(`/?event=${id}`)
  const map = page.locator('[data-map-purpose=draft]')
  await expect(map).toHaveAttribute('data-map-state', 'ready')
  await chooseLocation(page, 'Street', 'Hay St', 'Hay St')
  await chooseLocation(page, 'From intersection', 'Market', 'Market Sq')
  await chooseLocation(page, 'To intersection', 'Anderson', 'Anderson St / Donaldson St')
  await page.getByRole('button', { name: 'Add restriction' }).click()

  await page.getByRole('button', { name: 'Add vendor location' }).click()
  const booth = page.getByRole('group', { name: 'Booth 01', exact: true })
  await expect(booth.getByText('Booth 01', { exact: true })).toBeFocused()
  await booth.getByRole('combobox', { name: 'Street block' }).fill('Hay St Market Sq')
  await booth.getByRole('option', { name: /Hay St.*Market/ }).first().click()
  await booth.getByLabel('Side of street').selectOption('north')
  await booth.getByRole('button', { name: 'Use approximate pin' }).click()
  await expect(booth.getByText(/Approximate pin/)).toBeVisible()
  await expect(map.getByText('Vendor locations', { exact: true })).toBeVisible()

  await booth.getByRole('button', { name: 'Move pin on map' }).click()
  await expect(page.getByText('Choose a point on the map for Booth 01.')).toBeVisible()
  await map.locator('.map-canvas').click({ position: { x: 90, y: 85 } })
  await expect(booth.getByText('Pin placed on the draft map.')).toBeVisible()
  await booth.getByText('Vendor hours and options').click()
  await booth.getByLabel('Vendor starts').fill('2026-11-20T08:00')
  await booth.getByLabel('Vendor ends').fill('2026-11-20T12:00')
  await page.getByRole('button', { name: 'Add vendor location' }).click()
  const written = page.getByRole('group', { name: 'Booth 02', exact: true })
  await written.getByLabel('Location description').fill('Inside the market entrance')
  await page.reload()
  await expect(page.getByText('Recovered your unfinished draft on this device.')).toBeVisible()
  await expect(booth.getByText('Pin placed on the draft map.')).toBeVisible()
  await expect(written.getByLabel('Location description')).toHaveValue('Inside the market entrance')
  await expect(map).toHaveAttribute('data-map-state', 'ready')
  await booth.getByText('Vendor hours and options').click()
  await expect(booth.getByLabel('Vendor starts')).toHaveValue('2026-11-20T08:00')
  await expect(booth.getByLabel('Vendor ends')).toHaveValue('2026-11-20T12:00')
  const width = test.info().project.name === 'desktop-chromium' ? 1280 : 320
  await page.setViewportSize({ width, height: 900 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()

  await page.getByText('Review and publish a saved plan', { exact: true }).click()
  await page.locator('[data-map-purpose=draft]').screenshot({ path: test.info().outputPath('vendor-layout-draft.png'), scale: 'css' })
  const optIn = page.getByLabel('Include vendor locations in this preview publication')
  await expect(optIn).not.toBeChecked()
  await optIn.check()
  await page.getByLabel('I checked the saved locations, time windows and status.').check()
  await page.getByRole('button', { name: 'Publish reviewed saved plan' }).click()
  const published = page.getByRole('link', { name: 'Open published plan', exact: true })
  await expect(published).toBeVisible()
  const mixed = await (await request.get(`/api/v1/public/sandbox/plans/${id}`)).json()
  expect(mixed.items).toMatchObject([
    { kind: 'restriction' },
    { kind: 'vendor', label: 'Booth 01', side: 'north', pinSource: 'operator', startsAtUtc: '2026-11-20T13:00:00Z' },
    { kind: 'vendor', label: 'Booth 02', geometry: null, startsAtUtc: null },
  ])
  const closure = await (await request.get('/api/v1/public/sandbox/closures?format=geojson')).json()
  expect(closure.features.filter((item: { properties: { eventId: string } }) => item.properties.eventId === id)).toHaveLength(1)
  expect(JSON.stringify(closure)).not.toContain('Booth 01')
  await published.click()
  await expect(page.getByRole('heading', { name: 'Synthetic Hay Street market' })).toBeVisible()
  await expect(page.locator('[data-map-purpose=publication]')).toHaveAttribute('data-map-state', 'ready')
  await expect(page.getByText('Inside the market entrance', { exact: false })).toBeVisible()
  await page.locator('.published-plan').screenshot({ path: test.info().outputPath('vendor-layout-published.png'), scale: 'css' })
})
