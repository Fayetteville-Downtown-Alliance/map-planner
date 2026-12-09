import { expect, test } from '@playwright/test'

// Needs the API started with MAP_PLANNER_NEARBY_SOURCE=fixture: every record below is synthetic.
test('checks nearby development and permits around the site, privately and only on request', async ({ page, request }) => {
  const response = await request.post('/api/v1/organizations/sandbox/events', {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title: `Synthetic nearby market ${test.info().project.name}`, regionId: 'fayetteville', date: '2026-12-12' },
  })
  expect(response.status()).toBe(201)
  const { id } = await response.json()
  const lookups: string[] = []
  page.on('request', r => { if (r.url().includes('/nearby')) lookups.push(r.url()) })
  await page.goto(`/?event=${id}`)
  await page.getByText('Event site layout', { exact: true }).click()
  await page.getByRole('button', { name: /Start from Arts Council lot/ }).click()

  await page.getByText('Nearby development and permits', { exact: true }).click()
  const panel = page.locator('details.nearby')
  await expect(panel.getByText('Centered on the site layout.')).toBeVisible()
  await expect(panel.getByText('Public City and County records. Private to planners; never published.')).toBeVisible()
  const check = panel.getByRole('button', { name: 'Check nearby' })
  expect((await check.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(lookups, 'nothing is fetched before the button is pressed').toEqual([])
  await check.click()

  const group = (name: string) => panel.locator('.nearby-group').filter({ has: page.getByRole('heading', { name, exact: true }) })
  await expect(group('Development reviews')).toContainText('Synthetic Hay Street Lofts')
  await expect(group('Development reviews')).toContainText('Review meeting Dec 2, 2026')
  await expect(group('Event permits')).toContainText('FIRE-SYN-0001')
  await expect(group('Building permits')).toContainText('BDCOM-SYN-0005')
  await expect(panel).not.toContainText('BDCOM-SYN-0004') // about 400 m away, outside the 300 m radius
  await expect(panel.getByText(/^County permits: newest record Sep 7, 2026\. Newer permits are missing, so an empty list does not mean nothing is nearby\.$/)).toBeVisible()
  await expect(panel.getByText(/City development reviews: newest record/)).toHaveCount(0)
  await expect(panel.getByText(/Cumberland County EnerGov permits, read/)).toBeVisible()
  expect(lookups).toHaveLength(1)
  expect(new URL(lookups[0]).searchParams.get('radius')).toBe('300')

  const text = await page.locator('body').innerText()
  for (const hidden of ['Synthetic Far Field', 'PRIVATE-FIXTURE', 'SEPTIC-SYN-0006']) expect(text).not.toContain(hidden)

  const width = test.info().project.name === 'desktop-chromium' ? 1280 : 320
  await page.setViewportSize({ width, height: 900 })
  await panel.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  await panel.screenshot({ path: test.info().outputPath('nearby-panel.png') })

  // Nearby results are never saved in the plan or published.
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  const saved = await (await request.get(`/api/v1/organizations/sandbox/events/${id}`, { headers: { 'X-Map-Planner-Sandbox': '1' } })).text()
  expect(saved).toContain('Arts Council')
  for (const leaked of ['Synthetic Hay Street Lofts', 'FIRE-SYN-0001']) expect(saved).not.toContain(leaked)
  const closures = await request.get('/api/v1/public/sandbox/closures?format=geojson')
  expect(closures.status()).toBe(200)
  const feed = await closures.text()
  expect(feed).toContain('FeatureCollection')
  for (const leaked of ['Synthetic Hay Street Lofts', 'FIRE-SYN-0001', 'PRIVATE-FIXTURE']) expect(feed).not.toContain(leaked)
})
