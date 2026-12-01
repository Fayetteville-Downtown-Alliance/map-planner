import { expect, test } from '@playwright/test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

const closures = '/api/v1/public/sandbox/closures'

async function withClient(baseURL: string, run: (client: Client) => Promise<void>) {
  const client = new Client({ name: 'map-planner-test', version: '1.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', baseURL)))
    await run(client)
  } finally {
    await client.close()
  }
}

test('discovers three read tools and returns pinned region coverage', async ({ baseURL }) => {
  await withClient(baseURL!, async client => {
    expect(client.getNegotiatedProtocolVersion()).toBeTruthy()
    const { tools } = await client.listTools()
    expect(tools.map(tool => tool.name).sort()).toEqual(['get_published_closures', 'get_published_plan', 'list_regions'])
    for (const tool of tools) {
      expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
      expect(tool.outputSchema?.type).toBe('object')
      expect(tool.annotations?.readOnlyHint).toBe(true)
    }
    const result = await client.callTool({ name: 'list_regions', arguments: {} })
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).toMatchObject({
      schemaVersion: '1.0',
      mode: 'synthetic',
      regions: expect.arrayContaining([expect.objectContaining({
        id: 'fayetteville', timeZone: 'America/New_York',
        reference: expect.objectContaining({ datasetVersion: 'dta-2026-10-11', attribution: expect.stringContaining('City of Fayetteville') }),
      }), ...[
        ['fayetteville-city', 'tiger-2026-fayetteville-v1', [-79.112921, 34.97141, -78.773454, 35.208731]],
        ['cumberland-county', 'tiger-2026-cumberland-v1', [-79.112921, 34.8348619, -78.4946779, 35.266914]],
      ].map(([id, datasetVersion, bounds]) => expect.objectContaining({ id, timeZone: 'America/New_York', reference: {
        datasetVersion, bounds, attribution: expect.stringContaining('Census Bureau'), sourceUrl: expect.stringContaining('/2026/'),
      } }))]),
    })
  })
})

test('matches HTTP content and validators with the same published-only fixture', async ({ baseURL, request }) => {
  const cases = [
    { query: 'date=2030-06-15', args: { date: '2030-06-15' }, expected: { events: [expect.objectContaining({ id: 'fixture-june', publicationVersion: 1 })] } },
    { query: 'date=2030-06-13&include=upcoming', args: { date: '2030-06-13', includeUpcoming: true }, expected: {
      events: [], upcoming: [expect.objectContaining({ date: '2030-06-14' }), expect.objectContaining({ date: '2030-06-15' })],
    } },
    { query: 'from=2030-06-14&to=2030-06-17', args: { from: '2030-06-14', to: '2030-06-17' }, expected: { days: expect.arrayContaining([
      { date: '2030-06-16', events: [] }, { date: '2030-06-17', events: [] },
    ]) } },
    { query: 'from=2030-06-14&to=2030-06-17&format=geojson', args: { from: '2030-06-14', to: '2030-06-17', format: 'geojson' }, expected: {
      type: 'FeatureCollection',
      features: [
        expect.objectContaining({ id: 'fixture-june:hay-st-line', geometry: expect.objectContaining({ type: 'LineString' }), properties: expect.objectContaining({ status: 'planned', geometryStatus: 'source-bound-city-reference' }) }),
        expect.objectContaining({ geometry: expect.objectContaining({ type: 'Point' }), properties: expect.objectContaining({ parkingStartsAtUtc: '2030-06-15T00:00:00Z' }) }),
        expect.objectContaining({ geometry: null }),
      ],
    } },
    { query: 'date=2030-09-01', args: { date: '2030-09-01' }, expected: { events: [] } },
  ]
  await withClient(baseURL!, async client => {
    for (const { query, args, expected } of cases) {
      const result = await client.callTool({ name: 'get_published_closures', arguments: args })
      const native = await request.get(`${closures}?${query}`)
      expect(native.status()).toBe(200)
      expect(result.isError, query).toBeFalsy()
      expect(result.structuredContent).toEqual({
        schemaVersion: '1.0', mode: 'synthetic', etag: native.headers().etag, data: await native.json(),
      })
      expect(result.structuredContent).toMatchObject({ data: expected })
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE-FIXTURE|Unpublished edit|accessNotes|fixture-withdrawn/)
    }
  })
})

test('rejects invalid dates, mixed selections, oversized ranges and user-provided tenants', async ({ baseURL }) => {
  await withClient(baseURL!, async client => {
    for (const args of [{ date: '2030-02-30' }, {}, { from: '2030-06-01' }, { date: '2030-06-15', to: '2030-06-16' },
      { from: '2030-06-16', to: '2030-06-14' }, { from: '2030-06-01', to: '2030-07-15' },
      { date: '2030-06-15', format: 'geojson', includeUpcoming: true }, { date: '2030-06-15', tenant: 'foreign' }]) {
      const result = await client.callTool({ name: 'get_published_closures', arguments: args })
      expect(result.isError, JSON.stringify(args)).toBe(true)
      expect(result.structuredContent).toBeUndefined()
    }
  })
})

test('denies foreign origins, oversized requests and draft or write access', async ({ request }) => {
  const options = { headers: { Accept: 'application/json, text/event-stream' } }
  const initialized = await request.post('/mcp', {
    ...options,
    data: {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'cache-check', version: '1.0' } },
    },
  })
  expect(initialized.status()).toBe(200)
  expect(initialized.headers()['cache-control']).toBe('no-store')
  expect((await request.post('/mcp', { headers: { ...options.headers, Origin: 'https://foreign.example' } })).status()).toBe(403)
  expect((await request.post('/mcp', { ...options, data: { padding: 'x'.repeat(128 * 1024) } })).status()).toBe(413)
  expect((await request.get('/api/v1/organizations/sandbox/events')).status()).toBe(404)
  expect((await request.post(closures)).status()).toBe(404)
  const first = await request.get(`${closures}?date=2030-06-15`)
  expect(first.headers().etag).toMatch(/^"[0-9a-f]{64}"$/)
  const conditional = await request.get(`${closures}?date=2030-06-15`, { headers: { 'If-None-Match': first.headers().etag } })
  expect(conditional.status()).toBe(304)
  expect(conditional.headers()['cache-control']).toBe('no-store')
})

test('reads the same reviewed mixed plan over HTTP and MCP', async ({ baseURL, request }) => {
  await withClient(baseURL!, async client => {
    const endpoint = '/api/v1/public/sandbox/plans/fixture-june'
    const response = await request.get(endpoint)
    expect(response.status()).toBe(200)
    const mixed = await response.json()
    const result = await client.callTool({ name: 'get_published_plan', arguments: { eventId: 'fixture-june' } })
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).toEqual({ schemaVersion: '1.0', mode: 'synthetic', etag: response.headers().etag, data: mixed })
    expect(mixed.items.filter((item: { kind: string }) => item.kind === 'vendor')).toMatchObject([
      { id: 'booth-01', label: 'Booth 01', side: 'north', startsAtUtc: '2030-06-15T12:00:00Z' },
    ])
    expect(JSON.stringify(mixed)).not.toContain('PRIVATE-FIXTURE')
    const closure = await (await request.get(`${closures}?date=2030-06-15&format=geojson`)).json()
    expect(closure.features).toHaveLength(3)
    expect(JSON.stringify(closure)).not.toContain('Booth 01')
    expect((await request.get('/api/v1/public/sandbox/plans/fixture-withdrawn')).status()).toBe(404)
    const unpublished = await client.callTool({ name: 'get_published_plan', arguments: { eventId: 'fixture-withdrawn' } })
    expect(unpublished.isError).toBe(true)
  })
})
