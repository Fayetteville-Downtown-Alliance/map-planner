import { expect, test } from '@playwright/test'

const events = '/api/v1/organizations/sandbox/events'

test.beforeEach(async ({ page }) => {
  page.on('dialog', dialog => dialog.accept())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['127.0.0.1', 'localhost'].includes(url.hostname) || ['blob:', 'data:'].includes(url.protocol) ? route.continue() : route.abort()
  })
})

test('county roads search, page, preview, save, and reload full source segments', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByText('Create an event', { exact: true }).click()
  await page.getByLabel('Event title').fill('Cumberland County road test')
  await expect(page.getByRole('option', { name: 'Fayetteville city limits, NC', exact: true })).toHaveCount(1)
  await page.getByLabel('Demonstration region').selectOption('cumberland-county')
  await page.getByRole('button', { name: 'Create draft event' }).click()
  await expect(page.getByRole('heading', { name: 'Cumberland County road test' })).toBeVisible()
  const sourceMap = page.locator('[data-map-purpose=draft]')
  await expect(sourceMap).toHaveAttribute('data-map-state', 'ready')
  await expect(sourceMap.getByRole('link', { name: /2026 TIGER\/Line/ })).toBeVisible()

  const search = page.getByRole('searchbox', { name: 'Search streets' })
  const add = page.getByRole('button', { name: 'Add restriction', exact: true })
  await expect(add).toBeDisabled()
  await search.fill('Wade Stedman')
  await page.getByRole('button', { name: 'Next street matches' }).click()
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible()
  const matches = page.getByRole('group', { name: 'Choose the affected segment' })
  const road = matches.getByRole('radio', { name: /Wade Stedman Rd/ }).first()
  const label = await road.evaluate(input => (input as HTMLInputElement).labels?.[0]?.textContent?.trim() ?? '')
  expect(label).toMatch(/Wade Stedman Rd/)
  await road.check()
  await expect(add).toBeEnabled()
  const routeMap = page.locator('[data-map-purpose=route-preview]')
  await expect(routeMap).toHaveAttribute('data-map-state', 'ready')
  await expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await add.click()
  await expect(page.getByLabel('Location description')).toHaveValue(label)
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

  const rehydrated = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/regions/cumberland-county/roads') && url.searchParams.get('ids') === mapped.referenceId && response.ok()
  })
  await page.reload()
  await rehydrated
  await expect(sourceMap).toHaveAttribute('data-map-state', 'ready')
  await limits.selectOption({ label: label })
  await expect(page.getByLabel('Start along reference (%)')).toHaveValue('20')
  await expect(page.getByLabel('End along reference (%)')).toHaveValue('80')
  await page.getByLabel('Location type').selectOption('written')
  await add.click()
  await expect(page.getByText('Restriction 2 · Written limits — unmapped')).toBeVisible()
})

test('city street search retries and stays within city coverage', async ({ page, request }) => {
  const created = await request.post(events, {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title: 'Fayetteville city road test', date: '2026-11-20', regionId: 'fayetteville-city' },
  })
  expect(created.status()).toBe(201)
  const event = await created.json()
  let requests = 0
  await page.route('**/regions/fayetteville-city/roads?**', async route => {
    if (new URL(route.request().url()).searchParams.has('search') && ++requests === 1) {
      await route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Temporary test failure' } } })
    } else {
      await route.fallback()
    }
  })
  await page.goto(`/?event=${event.id}`)
  const search = page.getByRole('searchbox', { name: 'Search streets' })
  await search.fill('Wade Stedman')
  await expect(page.getByRole('alert')).toHaveText('Street search is temporarily unavailable. Retry or choose a written location.')
  await page.getByRole('button', { name: 'Retry street search' }).click()
  await expect(page.getByText('No matching streets. Try another name or choose a written location.')).toBeVisible()
  await search.fill('Hay St')
  await expect(page.getByRole('radio', { name: /^Hay St · near/ }).first()).toBeVisible()
})
