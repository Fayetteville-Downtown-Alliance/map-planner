import { expect, test, type APIRequestContext } from '@playwright/test'

const api = '/api/v1/organizations/sandbox'
const sandboxHeaders = () => ({ 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() })
const emptyMessage = 'No published restrictions for this date.'
const unavailable = 'Published closures are temporarily unavailable.'

test.beforeEach(async ({ page }) => {
  page.on('dialog', dialog => dialog.accept())
  // Loopback only: no upstream City/provider requests from the browser.
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['127.0.0.1', 'localhost'].includes(url.hostname) || ['blob:', 'data:'].includes(url.protocol) ? route.continue() : route.abort()
  })
})

// The local runner shares one database across projects.
const dates: Record<string, string> = {
  'desktop-chromium': '2037-04-12',
  'phone-chromium': '2037-05-12',
  'phone-webkit': '2037-06-12',
}

function dayBefore(date: string) {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

async function publishFixture(request: APIRequestContext, date: string) {
  const created = await request.post(`${api}/events`, {
    headers: sandboxHeaders(),
    data: { title: `Published closures ${test.info().project.name} ${crypto.randomUUID()}`, date, regionId: 'fayetteville' },
  })
  expect(created.status()).toBe(201)
  const id = (await created.json()).id as string

  const roadsResponse = await request.get('/api/v1/regions/fayetteville/roads')
  expect(roadsResponse.ok()).toBe(true)
  const { roads } = await roadsResponse.json() as { region: unknown; roads: { id: string; label: string; geometry: unknown }[] }
  const road = roads.find(r => r.id === 'city-2772')
  expect(road, 'city-2772 must exist in the Fayetteville reference roads').toBeTruthy()

  const common = {
    impact: 'full', status: 'planned', direction: 'both',
    startsAt: `${date}T09:00`, endsAt: `${date}T12:00`,
    parkingStartsAt: '', accessNotes: 'PRIVATE', sourceUrl: '', detour: '',
  }
  const entries = [
    // Mapped: reference geometry plus referenceId, no `reference` object (legacy-valid shape).
    { ...common, id: crypto.randomUUID(), label: road!.label, referenceId: road!.id, geometry: road!.geometry },
    // Written: no reference and no geometry.
    { ...common, id: crypto.randomUUID(), label: 'Written closure location', referenceId: '', geometry: null },
  ]
  const plan = await request.patch(`${api}/events/${id}/plan`, {
    headers: sandboxHeaders(),
    data: { expectedRevision: 0, plan: { version: 1, entries, notes: 'PRIVATE', noRoadClosuresConfirmed: false } },
  })
  expect(plan.ok(), await plan.text()).toBe(true)
  const published = await request.post(`${api}/events/${id}/publish`, { headers: sandboxHeaders(), data: { expectedRevision: 1 } })
  expect(published.ok(), await published.text()).toBe(true)

  let withdrawn = false
  return {
    async withdraw() {
      if (withdrawn) return
      const response = await request.post(`${api}/events/${id}/withdraw`, { headers: sandboxHeaders(), data: { expectedRevision: 2 } })
      expect(response.ok(), await response.text()).toBe(true)
      withdrawn = true
    },
  }
}

test('published closures show an upcoming date, open it on a ready map and drop it after withdrawal', async ({ page, request }) => {
  const date = dates[test.info().project.name]
  const before = dayBefore(date)
  const fixture = await publishFixture(request, date)
  try {
    const privateFetches: string[] = []
    page.on('request', req => {
      if (new URL(req.url()).pathname.startsWith('/api/v1/organizations/')) privateFetches.push(`${req.method()} ${new URL(req.url()).pathname}`)
    })

    // Read-only public API agrees with what the page should show.
    const publicApi = await request.get(`/api/v1/public/sandbox/closures?date=${before}&include=upcoming`)
    expect(publicApi.ok()).toBe(true)
    expect(JSON.stringify(await publicApi.json())).not.toContain('PRIVATE')

    await page.goto(`/?view=closures&date=${before}`)
    await expect(page.getByRole('heading', { name: 'Published closures', exact: true })).toBeVisible()
    await expect(page.getByLabel('Closure date')).toHaveValue(before)
    await expect(page.getByText(emptyMessage)).toBeVisible()

    const upcoming = page.getByRole('link', { name: date, exact: true })
    await expect(upcoming).toBeVisible()
    await upcoming.click()

    await expect(page.getByLabel('Closure date')).toHaveValue(date)
    await expect(page.getByText(emptyMessage)).toHaveCount(0)
    await expect(page.locator('.map-figure')).toHaveAttribute('data-map-state', 'ready', { timeout: 25_000 })
    await expect(page.getByText('Hay St · Market Sq to Anderson St / Donaldson St', { exact: true })).toBeVisible()
    await expect(page.getByText('Written location only.', { exact: true })).toBeVisible()
    await expect(page.getByText('Written closure location')).toBeVisible()
    await expect(page.locator('body')).not.toContainText('PRIVATE')
    expect(privateFetches, 'closures view must not fetch private draft routes').toEqual([])

    await page.getByLabel('Closure date').fill(before)
    await page.getByRole('button', { name: 'Show closures' }).click()
    await expect(page.getByText(emptyMessage)).toBeVisible()
    await page.goBack()
    await expect(page.getByText('Written closure location')).toBeVisible()
    await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null })
    await page.reload()
    await expect(page.getByText('Map rendering is unavailable. The written restrictions are available below.')).toBeVisible()
    await expect(page.getByText('Written closure location')).toBeVisible()

    await fixture.withdraw()
    await page.reload()
    await expect(page.getByLabel('Closure date')).toHaveValue(date)
    await expect(page.getByText(emptyMessage)).toBeVisible()
    await expect(page.getByText('Written closure location')).toHaveCount(0)
  } finally {
    await fixture.withdraw().catch(() => undefined)
  }
})

test('a 503 and malformed feed show the unavailable state, then Retry recovers at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 })
  let calls = 0
  await page.route(/\/api\/v1\/public\/sandbox\/closures/, route => {
    calls++
    if (calls === 1) return route.fulfill({ status: 503, json: { error: 'unavailable' } })
    if (calls === 2) return route.fulfill({ json: { mode: 'synthetic', date: '2099-12-30', events: [{ id: 'invalid', entries: [null] }], upcoming: [] } })
    return route.continue()
  })

  await page.goto('/?view=closures&date=2099-12-30')
  await expect(page.getByRole('heading', { name: 'Published closures', exact: true })).toBeVisible()
  await expect(page.getByText(unavailable)).toBeVisible()
  await expect(page.getByText(emptyMessage)).toHaveCount(0)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText(unavailable)).toBeVisible()
  await expect(page.getByText(emptyMessage)).toHaveCount(0)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText(unavailable)).toHaveCount(0)
  await expect(page.getByText(emptyMessage)).toBeVisible()
  expect(calls).toBe(3)

  await expect(page.getByLabel('Closure date')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Show closures' })).toBeVisible()
  const overflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }))
  expect(overflow.scroll, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.width)
})
