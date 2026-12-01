import { expect, test } from '@playwright/test'
import { chooseLocation, locationField } from './support/location-search'

const events = '/api/v1/organizations/sandbox/events'

test.beforeEach(async ({ page }) => {
  page.on('dialog', dialog => dialog.accept())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['127.0.0.1', 'localhost'].includes(url.hostname) || ['blob:', 'data:'].includes(url.protocol) ? route.continue() : route.abort()
  })
})

test('county street search previews and reloads a source-bound stretch', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto('/')
  await page.getByText('Create an event', { exact: true }).click()
  await page.getByLabel('Event title').fill('Cumberland County road test')
  await expect(page.getByRole('option', { name: 'Fayetteville city limits, NC', exact: true })).toHaveCount(1)
  await page.getByLabel('Demonstration region').selectOption('cumberland-county')
  await page.getByRole('button', { name: 'Create draft event' }).click()
  await expect(page.getByRole('heading', { name: 'Cumberland County road test' })).toBeVisible()
  await expect(page.getByLabel('Edit reference limits')).toBeHidden()
  const sourceMap = page.locator('[data-map-purpose=draft]')
  await expect(sourceMap).toHaveAttribute('data-map-state', 'ready')
  await expect(sourceMap.getByRole('link', { name: /2026 TIGER\/Line/ })).toBeVisible()

  const search = locationField(page, 'Search streets')
  const add = page.getByRole('button', { name: 'Add restriction', exact: true })
  await expect(add).toBeDisabled()
  await search.fill('Wade Stedman')
  const matches = page.getByRole('listbox', { name: 'Search streets matches' })
  await matches.getByRole('option', { name: /Wade Stedman Rd/ }).first().click()
  await expect(add).toBeDisabled()
  await page.getByRole('button', { name: 'Use full stretch' }).click()
  await expect(add).toBeEnabled()
  const routeMap = page.locator('[data-map-purpose=route-preview]')
  await expect(routeMap).toHaveAttribute('data-map-state', 'ready')
  await expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await add.click()
  await expect(page.getByLabel('Location description')).toHaveValue(/^Wade Stedman Rd from /)
  const label = await page.getByLabel('Location description').inputValue()
  await expect(sourceMap).toHaveAttribute('data-map-state', 'ready')
  await page.getByText('Advanced map tools', { exact: true }).click()
  const limits = page.getByLabel('Edit reference limits')
  const savedOption = limits.getByRole('option', { name: label })
  await expect(savedOption).toHaveCount(1)
  await limits.selectOption({ label: label })
  await page.getByLabel('Start along reference (%)').fill('20')
  await page.getByLabel('End along reference (%)').fill('80')
  await page.getByRole('button', { name: 'Apply limits to draft' }).click()
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  const id = new URL(page.url()).searchParams.get('event')
  const saved = await (await request.get(`${events}/${id}`)).json()
  const mapped = saved.plan.entries[0]
  expect(mapped.reference).toMatchObject({
    sourceId: 'us-census-tiger-roads', datasetVersion: 'tiger-2026-cumberland-v1',
    featureId: mapped.referenceId, measurementCRS: 'EPSG:2264', startFraction: .2, endFraction: .8,
  })
  expect(mapped.geometry.type).toBe('LineString')
  expect(mapped.reference.edgeIds.length).toBeGreaterThan(1)

  const rehydrated = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/regions/cumberland-county/roads') && url.searchParams.get('ids') === mapped.referenceId && response.ok()
  })
  await page.reload()
  await page.getByText('Advanced map tools', { exact: true }).click()
  await rehydrated
  await expect(sourceMap).toHaveAttribute('data-map-state', 'ready')
  await limits.selectOption({ label: label })
  await expect(page.getByLabel('Start along reference (%)')).toHaveValue('20')
  await expect(page.getByLabel('End along reference (%)')).toHaveValue('80')
  await page.getByText('Add another restriction', { exact: true }).click()
  await page.getByRole('button', { name: 'Describe the location instead' }).click()
  await add.click()
  await expect(page.getByRole('group', { name: 'Restriction 2' }).getByText('Written location', { exact: true })).toBeVisible()
})

test('city street search retries and stays within city coverage', async ({ page, request }) => {
  const created = await request.post(events, {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title: 'Fayetteville city road test', date: '2026-11-20', regionId: 'fayetteville-city' },
  })
  expect(created.status()).toBe(201)
  const event = await created.json()
  let requests = 0
  await page.route('**/regions/fayetteville-city/streets?**', async route => {
    if (new URL(route.request().url()).searchParams.has('search') && ++requests === 1) {
      await route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Temporary test failure' } } })
    } else {
      await route.fallback()
    }
  })
  await page.goto(`/?event=${event.id}`)
  const search = locationField(page, 'Search streets')
  await search.fill('Wade Stedman')
  await expect(page.getByRole('alert')).toContainText('Street search is temporarily unavailable.')
  await page.getByRole('button', { name: 'Retry street search' }).click()
  await search.focus()
  await expect(page.getByText('No matching streets. Try another name.')).toBeVisible()
  await chooseLocation(page, 'Search streets', 'Levenhall', 'Levenhall Dr')
  await locationField(page, 'From').fill('Murray Hill')
  const matches = page.getByRole('listbox', { name: 'From matches' })
  await expect(matches.getByRole('option')).toHaveCount(2)
  await matches.getByRole('option', { name: 'Murray Hill Rd (east junction)' }).click()
  await chooseLocation(page, 'To', 'dead end', 'Dead end')
  await page.getByRole('button', { name: 'Add restriction' }).click()
  await expect(page.getByLabel('Location description')).toHaveValue('Levenhall Dr from Murray Hill Rd (east junction) to Dead end')
})

test('Harlow Drive is one search result and supports two map limits', async ({ page, request }, testInfo) => {
  const created = await request.post(events, {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title: 'Harlow Drive map limits test', date: '2026-11-20', regionId: 'fayetteville-city' },
  })
  expect(created.status()).toBe(201)
  const event = await created.json()
  await page.goto(`/?event=${event.id}`)
  const street = locationField(page, 'Search streets')
  await street.fill('Harlow')
  const matches = page.getByRole('listbox', { name: 'Search streets matches' })
  await expect(matches.getByRole('option')).toHaveCount(1)
  await street.press('ArrowDown')
  await street.press('Enter')
  await expect(street).toHaveValue('Harlow Dr')
  const map = page.locator('[data-map-purpose="route-preview"]')
  await expect(map).toHaveCount(0)
  await page.getByText('Preview and set limits on map', { exact: true }).click()
  await expect(map).toHaveAttribute('data-map-state', 'ready')
  const target = map.getByRole('region')
  await target.scrollIntoViewIfNeeded()
  const points = await target.locator('canvas').evaluateAll(canvases => {
    // Find two actual rendered points along the blue street guide.
    for (const element of canvases) {
      const canvas = element as HTMLCanvasElement
      const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
      if (!pixels) continue
      const bounds = canvas.getBoundingClientRect()
      const columnPoints: { x: number; y: number }[] = []
      for (let x = 0; x < canvas.width; x += 2) {
        for (let y = 0; y < canvas.height; y += 2) {
          const offset = (y * canvas.width + x) * 4
          if (pixels[offset] === 40 && pixels[offset + 1] === 97 && pixels[offset + 2] === 140 && pixels[offset + 3] > 240) {
            columnPoints.push({ x: bounds.left + x * bounds.width / canvas.width, y: bounds.top + y * bounds.height / canvas.height })
            break
          }
        }
      }
      if (columnPoints.length > 20) return [.25, .75].map(fraction => columnPoints[Math.floor(fraction * columnPoints.length)])
    }
    return []
  })
  expect(points).toHaveLength(2)
  for (const [index, { x, y }] of points.entries()) {
    if (testInfo.project.use.hasTouch) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    await expect(locationField(page, index === 0 ? 'From' : 'To')).toHaveValue('Map point')
  }
  await page.getByRole('button', { name: 'Add restriction' }).click()
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  const saved = await (await request.get(`${events}/${event.id}`)).json()
  const reference = saved.plan.entries[0].reference
  expect(reference.edgeIds).toHaveLength(6)
  expect(reference.startFraction).toBeGreaterThan(0)
  expect(reference.endFraction).toBeLessThan(1)
  expect(reference.endFraction).toBeGreaterThan(reference.startFraction)
})
