import { expect, test } from '@playwright/test'

// Needs the API started with MAP_PLANNER_NEARBY_SOURCE=fixture: every permit record below is synthetic.
test('lists the permits the plan calls for and finds a special-event fire permit on file, privately', async ({ page, request }) => {
  const response = await request.post('/api/v1/organizations/sandbox/events', {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title: `Synthetic permit market ${test.info().project.name}`, regionId: 'fayetteville', date: '2026-12-12' },
  })
  expect(response.status()).toBe(201)
  const { id } = await response.json()
  const lookups: string[] = []
  page.on('request', r => { if (r.url().includes('/nearby')) lookups.push(r.url()) })
  await page.goto(`/?event=${id}`)
  await page.getByText('Event site layout', { exact: true }).click()
  await page.getByRole('button', { name: /Start from Arts Council lot/ }).click()

  await page.getByText('Permit checklist', { exact: true }).click()
  const panel = page.locator('details.permits')
  await expect(panel.getByRole('heading', { level: 3 })).toHaveText(['City special event permit', 'Fire Marshal special event permit', 'Crowd managers'])
  await expect(panel.getByText('Searches County permit records within 150 m of the site layout.')).toBeVisible()
  const look = panel.getByRole('button', { name: 'Look for permits on file' })
  expect((await look.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(lookups, 'nothing is fetched before the button is pressed').toEqual([])
  await look.click()

  const fire = panel.locator('.permit-list > li').filter({ has: page.getByRole('heading', { name: 'Fire Marshal special event permit' }) })
  await expect(fire.getByText('Possibly on file. Check that it is for this event:')).toBeVisible()
  await expect(fire).toContainText('FIRE-SYN-0001, Special Event/Exhibit/Trade Show, Scheduled, applied Aug 20, 2026')
  await expect(panel).not.toContainText('FIRE-SYN-0002') // a tent permit: this layout needs none
  await expect(panel).not.toContainText('TMPOWER-SYN-0003')
  expect(lookups).toHaveLength(1)
  expect(new URL(lookups[0]).searchParams.get('radius')).toBe('150')

  const width = test.info().project.name === 'desktop-chromium' ? 1280 : 320
  await page.setViewportSize({ width, height: 900 })
  await panel.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  await panel.screenshot({ path: test.info().outputPath('permit-checklist.png') })

  // Private planner context stays off paper: printing hides the checklist and the Nearby panel.
  await page.emulateMedia({ media: 'print' })
  await expect(panel).toBeHidden()
  await expect(page.locator('details.nearby')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
  await expect(panel).toBeVisible()

  // The checklist and anything found on file are never saved in the plan or published.
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  const saved = await (await request.get(`/api/v1/organizations/sandbox/events/${id}`, { headers: { 'X-Map-Planner-Sandbox': '1' } })).text()
  for (const leaked of ['FIRE-SYN-0001', 'Fire Marshal special event permit']) expect(saved).not.toContain(leaked)
})
