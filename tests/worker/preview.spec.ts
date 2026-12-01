import { expect, test } from '@playwright/test'
import { chooseLocation } from '../support/location-search'

test('isolates browser workspaces, denies forged sessions and preserves transactional receipts', async ({ playwright, baseURL }) => {
  const first = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: !process.env.MAP_PLANNER_PREVIEW_URL }), second = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: !process.env.MAP_PLANNER_PREVIEW_URL })
  try {
    expect((await first.get('/')).status()).toBe(200)
    expect((await second.get('/?view=closures&date=2026-11-20')).status()).toBe(200)
    expect((await second.get('/api/v1/public/sandbox/closures?date=2026-11-20&include=upcoming')).status()).toBe(200)
    const a = await (await first.get('/api/v1/session')).json(), b = await (await second.get('/api/v1/session')).json()
    expect(a.mode).toBe('isolated-synthetic-preview'); expect(a.draftScope).not.toBe(b.draftScope)
    const operationId = crypto.randomUUID(), headers = { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': operationId }
    const data = { title: 'Isolated preview fixture', date: '2026-11-20', regionId: 'demo-east' }
    const created = await first.post('/api/v1/organizations/sandbox/events', { headers, data })
    expect(created.status()).toBe(201)
    const event = await created.json()
    expect((await second.get(`/api/v1/organizations/sandbox/events/${event.id}`)).status()).toBe(404)
    expect((await second.get(`/api/v1/organizations/sandbox/operations/${operationId}`)).status()).toBe(404)
    expect((await (await first.post('/api/v1/organizations/sandbox/events', { headers, data })).json()).id).toBe(event.id)
    expect((await first.post('/api/v1/organizations/sandbox/events', { headers, data: { ...data, title: 'Different body' } })).status()).toBe(409)
    expect((await first.patch(`/api/v1/organizations/sandbox/events/${event.id}/plan`, { headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data: { expectedRevision: 4, plan: { version: 1, entries: [], notes: '', noRoadClosuresConfirmed: false } } })).status()).toBe(409)
    expect((await first.get('/api/v1/reference-sources/fayetteville-streets/metadata')).status()).toBe(403)
    expect((await first.get('/api/v1/session', { headers: { Origin: 'https://untrusted.example' } })).status()).toBe(403)
    const forged = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: !process.env.MAP_PLANNER_PREVIEW_URL, extraHTTPHeaders: { Cookie: '__Host-mapplanner_preview=v1.'+'0'.repeat(64)+'.1800000000.'+'0'.repeat(64) } })
    expect((await forged.get('/api/v1/organizations/sandbox/events')).status()).toBe(401)
    await forged.dispose()
    const missing = await first.get('/assets/not-an-asset.js'); expect(missing.status()).toBe(404); expect(missing.headers()['cache-control']).toBe('no-store')
  } finally { await first.dispose(); await second.dispose() }
})
test('hosted preview edits, recovers, publishes and withdraws its own synthetic plan', async ({ page, context, playwright, baseURL }) => {
  test.setTimeout(60_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByText('Hosted preview', { exact: true })).toBeVisible()
  await expect(page.locator('[data-map-purpose=draft]')).toHaveAttribute('data-map-state', 'ready')
  await expect(page.getByLabel('Map renderer')).toBeHidden()
  await page.getByText('Advanced map tools', { exact: true }).click()
  await expect(page.locator('.map-figure')).toHaveAttribute('data-map-state', 'ready')
  for (const engine of ['geoman', 'maplibre', 'openlayers']) {
    await page.getByLabel('Map renderer').selectOption(engine)
    await expect(page.locator('.map-figure')).toHaveAttribute('data-map-state', 'ready', { timeout: 20000 })
  }
  await chooseLocation(page, 'Street', 'hay street', 'Hay St')
  await chooseLocation(page, 'From intersection', 'old ray', 'Old St / Ray Ave')
  await chooseLocation(page, 'To intersection', 'person', 'Continue onto Person St via Market Square')
  await chooseLocation(page, 'To intersection', 'bow', 'Bow St / Ottis F Jones Pkwy')
  await page.getByRole('combobox', { name: 'Market Square coverage' }).selectOption({ label: 'Both approaches only' })
  await expect(page.getByText('4 blocks selected.')).toBeVisible()
  await page.getByRole('button', { name: 'Add restriction' }).click()
  await page.locator('summary', { hasText: 'Advanced restriction options' }).click()
  await page.getByLabel('Private access instructions (optional)').fill('PRIVATE PREVIEW SENTINEL')
  await page.reload()
  await page.locator('summary', { hasText: 'Advanced restriction options' }).click()
  await expect(page.getByLabel('Private access instructions (optional)')).toHaveValue('PRIVATE PREVIEW SENTINEL')
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  await page.getByText('Review and publish a saved plan').click()
  await page.getByLabel('I checked the saved locations, time windows and status.').check()
  await page.getByRole('button', { name: 'Publish reviewed saved plan' }).click()
  await expect(page.getByText('Reviewed version published in your preview workspace.')).toBeVisible()
  const published = await context.request.get('/api/v1/public/sandbox/closures?format=geojson')
  const snapshot = await published.json()
  expect(snapshot.features).toHaveLength(1)
  expect(snapshot.features[0]).toMatchObject({
    geometry: { type: 'MultiLineString' },
    properties: {
      sourceId: 'fayetteville-fay-streets', featureId: 'corr_market-square_city-2769-from_city-4836-from_approaches',
      sourceBlockIds: ['city-2770', 'city-2771', 'city-2772', 'city-7894'], geometryStatus: 'source-bound-city-reference',
    },
  })
  const day = (await (await context.request.get('/api/v1/public/sandbox/closures')).json()).events[0].date as string
  const dtaGeo = await context.request.get(`/api/v1/public/sandbox/closures?contract=dta&format=geojson&date=${day}`)
  expect(dtaGeo.status()).toBe(200)
  const sheets = (await dtaGeo.json()).features
  expect(sheets).toHaveLength(2)
  expect(sheets.map((feature: { id: string }) => feature.id)).toEqual([
    `${snapshot.features[0].id}:part-1`, `${snapshot.features[0].id}:part-2`,
  ])
  expect(sheets.map((feature: { geometry: { coordinates: unknown } }) => feature.geometry.coordinates)).toEqual(snapshot.features[0].geometry.coordinates)
  expect(new Set(sheets.map((feature: { properties: { closure_id: string } }) => feature.properties.closure_id)).size).toBe(1)
  expect(JSON.stringify(snapshot)).not.toContain('PRIVATE')
  const dayPage = await context.newPage()
  try {
    const draftReads: string[] = []
    dayPage.on('request', request => {
      if (new URL(request.url()).pathname.startsWith('/api/v1/organizations/')) draftReads.push(request.url())
    })
    await dayPage.goto(`/?view=closures&date=${day}`)
    await expect(dayPage.getByRole('heading', { name: 'Published closures', exact: true })).toBeVisible()
    await expect(dayPage.getByText('Hay St at Old St / Ray Ave to Person St at Bow St / Ottis F Jones Pkwy · approaches only', { exact: true })).toBeVisible()
    await expect(dayPage.locator('.map-figure')).toHaveAttribute('data-map-state', 'ready')
    await expect(dayPage.getByText('PRIVATE PREVIEW SENTINEL', { exact: true })).toHaveCount(0)
    expect(draftReads).toEqual([])
  } finally { await dayPage.close() }
  const next = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)
  const previous = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)
  const rangePath = `/api/v1/public/sandbox/closures?from=${day}&to=${next}`
  const geoRangePath = `${rangePath}&format=geojson`
  const upcomingPath = `/api/v1/public/sandbox/closures?date=${previous}&include=upcoming`
  const ranged = await context.request.get(rangePath)
  expect(ranged.status()).toBe(200)
  expect(ranged.headers()['cache-control']).toBe('private, no-store')
  const rangedBody = await ranged.json()
  expect(rangedBody).toMatchObject({ mode: 'synthetic', from: day, to: next })
  expect(rangedBody.days.map((d: { date: string }) => d.date)).toEqual([day, next])
  expect(rangedBody.days.some((d: { events: unknown[] }) => d.events.length > 0)).toBe(true)
  expect(JSON.stringify(rangedBody)).not.toContain('PRIVATE')

  const etag = ranged.headers()['etag']
  expect(etag).toBeTruthy()
  const unchanged = await context.request.head(rangePath, { headers: { 'If-None-Match': etag } })
  expect(unchanged.status()).toBe(304)
  // The edge can weaken the compressed GET validator while preserving its value.
  expect(unchanged.headers()['etag']?.replace(/^W\//, '')).toBe(etag.replace(/^W\//, ''))
  expect(unchanged.headers()['cache-control']).toBe('private, no-store')

  const rangedGeo = await context.request.get(geoRangePath)
  expect(rangedGeo.headers()['cache-control']).toBe('private, no-store')
  const rangedGeoBody = await rangedGeo.json()
  expect(rangedGeoBody.metadata).toEqual({ from: day, to: next })
  expect(rangedGeoBody.features.map((f: { id: string }) => f.id)).toEqual(snapshot.features.map((f: { id: string }) => f.id))

  const overviewResponse = await context.request.get(upcomingPath)
  expect(overviewResponse.status()).toBe(200)
  expect(overviewResponse.headers()['cache-control']).toBe('private, no-store')
  const overview = await overviewResponse.json()
  expect(overview).toMatchObject({ date: previous, events: [], upcoming: [rangedBody.days[0]] })
  expect(JSON.stringify(overview)).not.toContain('PRIVATE')

  const dtaPath = `/api/v1/public/sandbox/closures?contract=dta&date=${day}`
  const dtaResponse = await context.request.get(dtaPath)
  expect(dtaResponse.status()).toBe(200)
  expect(dtaResponse.headers()['cache-control']).toBe('private, no-store')
  const dta = await dtaResponse.json()
  expect(dta).toMatchObject({ success: true, api_version: 'dta-preview-1', mode: 'synthetic', timezone: 'America/New_York' })
  expect(dta.data.items.map((item: { id: string }) => item.id)).toEqual(rangedBody.days[0].events.map((event: { id: string }) => event.id))
  expect(dta.data.items[0].entries).toHaveLength(1)
  expect(dta.data.items[0].entries[0].id).toBe(sheets[0].properties.closure_id)
  expect(JSON.stringify(dta)).not.toContain('PRIVATE')
  const other = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: !process.env.MAP_PLANNER_PREVIEW_URL })
  try {
    expect((await other.get('/')).status()).toBe(200)
    const otherRange = await other.get(rangePath, { headers: { 'If-None-Match': etag } })
    expect(otherRange.status()).toBe(200)
    const otherBody = await otherRange.json()
    expect(otherBody.days).toEqual([{ date: day, events: [] }, { date: next, events: [] }])
    expect((await (await other.get(geoRangePath)).json()).features).toHaveLength(0)
    expect((await (await other.get(upcomingPath)).json()).upcoming).toEqual([])
    expect((await (await other.get(dtaPath)).json()).data).toEqual({ date: day, items: [], upcoming: [] })
  } finally { await other.dispose() }
  await page.getByRole('button', { name: 'Withdraw publication' }).click()
  await expect(page.getByText('Publication withdrawn. The saved draft remains available.')).toBeVisible()
  expect((await (await context.request.get('/api/v1/public/sandbox/closures?format=geojson')).json()).features).toHaveLength(0)
  expect((await (await context.request.get(rangePath)).json()).days).toEqual([{ date: day, events: [] }, { date: next, events: [] }])
  expect((await (await context.request.get(upcomingPath)).json()).upcoming).toEqual([])
  expect((await (await context.request.get(dtaPath)).json()).data.items).toEqual([])
  expect(errors).toEqual([])
  await page.screenshot({ path: `worker-test-results/${test.info().project.name}-hosted-preview.png`, fullPage: true, scale: 'css' })

  const cityRoads = '/api/v1/regions/fayetteville-city/roads'
  const city = await context.request.get(`${cityRoads}?search=Person+Street`)
  expect(city.status()).toBe(200)
  expect(await city.json()).toMatchObject({ roads: expect.arrayContaining([expect.objectContaining({ streetName: 'Person St' })]) })
  const outside = await context.request.get(`${cityRoads}?search=Wade+Stedman+Road`)
  expect(outside.status()).toBe(200)
  expect(await outside.json()).toMatchObject({ roads: [] })

  await page.getByText('Create an event', { exact: true }).click()
  await page.getByLabel('Event title').fill('Cumberland County preview fixture')
  await page.getByLabel('Demonstration region').selectOption('cumberland-county')
  await page.getByRole('button', { name: 'Create draft event' }).click()
  await expect(page.getByRole('heading', { name: 'Cumberland County preview fixture' })).toBeVisible()
  await page.getByLabel('Search streets').fill('Wade Stedman Road')
  const street = page.getByRole('listbox', { name: 'Search streets matches' }).getByRole('option', { name: /Wade Stedman Rd/ }).first()
  await street.click()
  await page.getByRole('button', { name: 'Use full stretch' }).click()
  await expect(page.locator('[data-map-purpose="route-preview"]')).toHaveAttribute('data-map-state', 'ready')
  await page.getByRole('button', { name: 'Add restriction' }).click()
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  await page.reload()
  await page.getByText('Advanced map tools', { exact: true }).click()
  await expect(page.getByLabel('Edit reference limits').locator('option')).toHaveCount(2)
  await page.getByText('Review and publish a saved plan').click()
  await page.getByLabel('I checked the saved locations, time windows and status.').check()
  await page.getByRole('button', { name: 'Publish reviewed saved plan' }).click()
  await expect(page.getByText('Reviewed version published in your preview workspace.')).toBeVisible()
  const regional = await (await context.request.get('/api/v1/public/sandbox/closures?format=geojson')).json()
  expect(regional.features).toEqual([expect.objectContaining({ geometry: expect.objectContaining({ type: 'LineString' }), properties: expect.objectContaining({
    sourceId: 'us-census-tiger-roads', datasetVersion: 'tiger-2026-cumberland-v1', geometryStatus: 'source-bound-regional-reference',
    sourceEdgeIds: expect.any(Array),
  }) })])
  await page.getByRole('button', { name: 'Withdraw publication' }).click()
  await expect(page.getByText('Publication withdrawn. The saved draft remains available.')).toBeVisible()
  expect(errors).toEqual([])
})

test('publishes vendor locations in the browser workspace without creating closures', async ({ page, context, request }) => {
  await page.goto('/')
  await expect(page.getByText('Hosted preview', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add vendor location' }).click()
  const booth = page.getByRole('group', { name: 'Booth 01', exact: true })
  await booth.getByLabel('Location description').fill('Market entrance beside the information desk')
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  await page.getByText('Review and publish a saved plan', { exact: true }).click()
  await page.getByLabel('Include vendor locations in this preview publication').check()
  await page.getByLabel('I checked the saved locations, time windows and status.').check()
  await page.getByRole('button', { name: 'Publish reviewed saved plan' }).click()
  const published = page.getByRole('link', { name: 'Open published plan', exact: true })
  await expect(published).toBeVisible()
  const id = new URL(await published.getAttribute('href') ?? '', page.url()).searchParams.get('event')
  const endpoint = `/api/v1/public/sandbox/plans/${id}`
  expect((await request.get(endpoint)).status()).toBe(401)
  const result = await context.request.get(endpoint)
  expect(result.status()).toBe(200)
  expect((await result.json()).items).toMatchObject([{ kind: 'vendor', label: 'Booth 01' }])
  expect((await (await context.request.get('/api/v1/public/sandbox/closures?format=geojson')).json()).features).toEqual([])
  await published.click()
  await expect(page.getByText(/Market entrance beside the information desk/)).toBeVisible()
  await page.getByRole('link', { name: 'Back to planner' }).click()
  await page.getByText('Review and publish a saved plan', { exact: true }).click()
  await page.getByRole('button', { name: 'Withdraw publication' }).click()
  await expect(page.getByText('Publication withdrawn. The saved draft remains available.')).toBeVisible()
  expect((await context.request.get(endpoint)).status()).toBe(404)
})
