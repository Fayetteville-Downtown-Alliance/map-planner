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

  await page.getByRole('textbox', { name: 'Vendor', exact: true }).fill('Synthetic Pottery Co')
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

test('organizer on a phone, vendor coordinator and fire marshal printout', async ({ page, request }) => {
  const response = await request.post('/api/v1/organizations/sandbox/events', {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title: 'Synthetic usability market', regionId: 'fayetteville', date: '2026-12-12' },
  })
  const { id } = await response.json()
  const phone = test.info().project.name !== 'desktop-chromium'
  await page.goto(`/?event=${id}`)
  await page.getByText('Event site layout', { exact: true }).click()
  await page.getByRole('button', { name: /Start from Arts Council lot/ }).click()
  const drawing = page.getByRole('group', { name: /site layout drawing/ })
  await page.getByRole('button', { name: 'Fit' }).click()

  // Every tent is at least a 44 px target at the fitted scale, and its number is readable.
  const tent = drawing.locator('[data-item-id=tent-7]')
  await tent.scrollIntoViewIfNeeded()
  const target = drawing.locator('[data-hit-for=tent-7]')
  const box = (await target.count() ? await target.boundingBox() : await tent.boundingBox())!
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
  expect(await tent.locator('text').first().evaluate(e => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(10)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)

  // Tapping a tent on a phone brings its editor into view.
  await tent.click()
  const heading = page.getByRole('heading', { name: 'Edit Tent 07' })
  if (phone) await expect(heading).toBeInViewport()
  await expect(heading).toBeVisible()

  // One tab stop for the drawing.
  expect(await drawing.locator('[tabindex="0"]').count()).toBe(1)

  // Vendor coordinator: paste 15 names, preview, assign in one action.
  await page.getByRole('button', { name: 'Paste vendor list' }).click()
  await page.getByRole('textbox', { name: /Vendor names/ }).fill(Array.from({ length: 15 }, (_, i) => `Synthetic Vendor ${i + 1}`).join('\n'))
  await page.getByRole('button', { name: 'Preview assignments' }).click()
  await page.getByRole('button', { name: 'Assign 15 vendors' }).click()
  await expect(page.getByText('15 of 15 spots assigned')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Vendor for Tent 15' })).toHaveValue('Synthetic Vendor 15')
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Vendor for Tent 01' })).toHaveValue('Synthetic Vendor 1')

  // Fire marshal: the site plan prints on at most 3 pages, without the app chrome, drawing first.
  if (test.info().project.name === 'desktop-chromium') {
    await page.evaluate(() => { document.body.dataset.print = 'site' })
    await page.emulateMedia({ media: 'print' })
    await expect(page.locator('.app-header')).toBeHidden()
    await expect(page.locator('.layout-print-title')).toContainText('Synthetic usability market')
    await expect(page.getByRole('img', { name: 'Break between tent groups: 17 ft' })).toBeVisible()
    const pdf = await page.pdf({ format: 'Letter', path: test.info().outputPath('site-plan-print.pdf') })
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length
    expect(pages).toBeGreaterThan(0)
    expect(pages).toBeLessThanOrEqual(2)
  }
})
