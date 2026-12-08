import { expect, test } from '@playwright/test'

test('plans the Arts Council lot: 15 open tents, drag checks, save and reload', async ({ page, request }) => {
  const response = await request.post('/api/v1/organizations/sandbox/events', {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title: 'Synthetic Arts Council vendor market', regionId: 'fayetteville', date: '2026-12-12' },
  })
  expect(response.status()).toBe(201)
  const { id } = await response.json()
  await page.goto(`/?event=${id}`)
  await page.getByText('Event site layout', { exact: true }).click()
  await page.getByRole('button', { name: /Start from Arts Council lot/ }).click()

  const drawing = page.getByRole('group', { name: /site layout drawing/ })
  await expect(drawing.locator('[data-kind=tent]')).toHaveCount(15)
  await expect(drawing.locator('[data-kind=trash-can]')).toHaveCount(10)
  await expect(drawing.getByRole('button', { name: /Chess Park: mahjong competition/ })).toBeVisible()
  await expect(drawing.getByRole('button', { name: /Cultural performance/ })).toBeVisible()
  await expect(page.getByText(/No spacing problems found · 2 tent groups/)).toBeVisible()
  await drawing.scrollIntoViewIfNeeded()
  await drawing.screenshot({ path: test.info().outputPath('arts-council-layout.png'), scale: 'css' })

  // Drag tent 01 north into the center aisle; the check reports it, then the keyboard moves it back.
  const tent = drawing.getByRole('button', { name: /^Tent 01,/ })
  await tent.scrollIntoViewIfNeeded()
  const box = (await tent.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - box.height, { steps: 6 })
  await page.mouse.up()
  await expect(page.getByText(/Tent 01 is inside Center aisle/)).toBeVisible()
  await expect(drawing.getByRole('button', { name: /^Tent 01,.*has a problem/ })).toBeVisible()
  await page.getByLabel('Up–down position (ft)').fill('29')
  await expect(page.getByText(/No spacing problems found/)).toBeVisible()

  await page.getByLabel('Vendor').fill('Synthetic Pottery Co')
  const width = test.info().project.name === 'desktop-chromium' ? 1280 : 320
  await page.setViewportSize({ width, height: 900 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()

  await page.reload()
  await expect(page.getByRole('group', { name: /site layout drawing/ }).locator('[data-kind=tent]')).toHaveCount(15)
  await expect(page.getByRole('group', { name: /site layout drawing/ }).getByRole('button', { name: /^Tent 01, Synthetic Pottery Co/ })).toBeVisible()
  const saved = await (await request.get(`/api/v1/organizations/sandbox/events/${id}`, { headers: { 'X-Map-Planner-Sandbox': '1' } })).json()
  expect(saved.plan.siteLayout.items.find((item: { id: string }) => item.id === 'tent-1')).toMatchObject({ x: 38, y: 29, vendor: 'Synthetic Pottery Co' })
})
