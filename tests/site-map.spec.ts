import { expect, test, type Page } from '@playwright/test'

async function newEvent(page: Page, request: import('@playwright/test').APIRequestContext, title: string) {
  const response = await request.post('/api/v1/organizations/sandbox/events', {
    headers: { 'X-Map-Planner-Sandbox': '1', 'Idempotency-Key': crypto.randomUUID() },
    data: { title, regionId: 'fayetteville', date: '2026-12-12' },
  })
  expect(response.status()).toBe(201)
  const { id } = await response.json()
  await page.goto(`/?event=${id}`)
  await expect(page.locator('[data-map-purpose=draft]')).toHaveAttribute('data-map-state', 'ready')
  return id as string
}
const canvas = (page: Page) => page.locator('[data-map-purpose=draft] .map-canvas')
async function clickMap(page: Page, dx = 0, dy = 0) {
  await canvas(page).scrollIntoViewIfNeeded()
  const box = (await canvas(page).boundingBox())!
  await canvas(page).click({ position: { x: box.width / 2 + dx, y: box.height / 2 + dy } })
}

test('places a blank site on the draft map, then places and selects items there', async ({ page, request }) => {
  const id = await newEvent(page, request, 'Synthetic site placement')
  await page.getByText('Event site layout', { exact: true }).click()
  await page.getByRole('button', { name: 'Start a blank site' }).click()
  await page.getByRole('button', { name: 'Place site on the draft map' }).click()
  await expect(page.getByText('Choose a point on the map for the center of Event site.')).toBeVisible()
  await clickMap(page)
  const map = page.locator('[data-map-purpose=draft]')
  await expect(map).toHaveAttribute('data-site-items', '0')
  await expect(page.getByText('This site is on the draft map.', { exact: false })).toBeVisible()

  // A new tent lands at the site centre, which the map has just centred and zoomed to.
  await page.getByLabel('Item to add').selectOption('tent')
  await page.getByRole('button', { name: 'Add to site' }).click()
  await page.getByLabel('Item to add').selectOption('food-truck')
  await page.getByRole('button', { name: 'Add to site' }).click()
  await expect(map).toHaveAttribute('data-site-items', '2')
  await expect(page.getByText(/Food truck 1 cooks 0 ft from Tent 01/)).toBeVisible()

  // Place the truck on the map well away from the tent, then select the tent by clicking it on the map.
  await page.getByRole('button', { name: 'Place on the draft map' }).click()
  await expect(page.getByText('Choose a point on the map for Food truck 1.')).toBeVisible()
  const box = (await canvas(page).boundingBox())!
  await clickMap(page, box.width * .3, 0)
  await expect(page.getByLabel('Left–right position (ft)')).not.toHaveValue('60')
  await page.getByLabel('Choose an item').selectOption('')
  await clickMap(page)
  await expect(page.getByRole('heading', { name: 'Edit Tent 01' })).toBeVisible()

  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  const saved = await (await request.get(`/api/v1/organizations/sandbox/events/${id}`, { headers: { 'X-Map-Planner-Sandbox': '1' } })).json()
  expect(saved.plan.siteLayout.anchor).toMatchObject({ bearing: 90 })
  expect(saved.plan.siteLayout.items.find((item: { kind: string }) => item.kind === 'food-truck').x).toBeGreaterThan(60)
})

test('shows the Arts Council layout on the map at its measured position', async ({ page, request }) => {
  await newEvent(page, request, 'Synthetic Arts Council map')
  await page.getByText('Event site layout', { exact: true }).click()
  await page.getByRole('button', { name: /Start from Arts Council lot/ }).click()
  const map = page.locator('[data-map-purpose=draft]')
  await expect(map).toHaveAttribute('data-site-items', /^\d+$/)
  expect(Number(await map.getAttribute('data-site-items'))).toBeGreaterThan(30)
  await expect(page.getByLabel('Drawing top faces (degrees from north)')).toHaveValue('19.9')
  await page.reload()
  await expect(map).toHaveAttribute('data-map-state', 'ready')
  await map.scrollIntoViewIfNeeded()
  await map.screenshot({ path: test.info().outputPath('arts-council-on-map.png'), scale: 'css' })
})

test('draws the site layer with the MapLibre renderer as well', async ({ page, request }) => {
  test.skip(test.info().project.name !== 'desktop-chromium', 'WebGL renderer check runs on desktop Chromium')
  const id = await newEvent(page, request, 'Synthetic MapLibre site')
  await page.getByText('Event site layout', { exact: true }).click()
  await page.getByRole('button', { name: /Start from Arts Council lot/ }).click()
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByText('Draft saved. The published version has not changed.')).toBeVisible()
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  await page.goto(`/?event=${id}&map=maplibre`)
  const map = page.locator('[data-map-purpose=draft]')
  await expect(map).toHaveAttribute('data-map-engine', 'maplibre')
  await expect(map).toHaveAttribute('data-map-state', 'ready')
  expect(Number(await map.getAttribute('data-site-items'))).toBeGreaterThan(30)
  expect(errors).toEqual([])
})

test('traces a site outline on the draft map and undoes it', async ({ page, request }) => {
  await newEvent(page, request, 'Synthetic outline trace')
  await page.getByText('Event site layout', { exact: true }).click()
  await page.getByRole('button', { name: /Start from Arts Council lot/ }).click()
  await expect(page.getByText(/No spacing problems found/)).toBeVisible()
  await page.getByRole('button', { name: 'Trace outline on the map' }).click()
  await expect(page.getByText('Choose a point on the map for outline corner 1.')).toBeVisible()
  // OpenLayers holds a single click about 250 ms to rule out a double-click, so wait for each corner to register.
  for (const [i, [dx, dy]] of [[-40, -30], [40, -30], [40, 30], [-40, 30]].entries()) {
    await clickMap(page, dx, dy)
    await expect(page.getByText(new RegExp(`${i + 1} corners? placed`))).toBeVisible()
  }
  await page.getByRole('button', { name: 'Finish outline' }).click()
  await expect(page.getByText(/problems? to fix/)).toBeVisible()
  await page.getByText('Edit site outline').click()
  await expect(page.getByLabel('Corner 4 up–down (ft)')).toBeVisible()
  await expect(page.getByLabel('Corner 5 up–down (ft)')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText(/No spacing problems found/)).toBeVisible()
  await expect(page.getByLabel('Corner 8 up–down (ft)')).toBeVisible()
})
