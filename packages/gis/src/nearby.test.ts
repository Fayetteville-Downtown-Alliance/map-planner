import { nearbyResultSchema, nearbyWindows } from '@map-planner/domain'
import { beforeEach, expect, it, vi } from 'vitest'
import { clearNearbyFreshnessCache, lookupNearby, nearbyDate, nearbyFixtureFetcher, nearbyReviewType, nearbySources, type NearbyLookup } from './nearby'
import { nearbyFixtureCenter } from './nearby-fixtures'

const today = new Date().toISOString().slice(0, 10)
const lookup = (radiusM = 600): NearbyLookup => ({ ...nearbyFixtureCenter, radiusM, today, windows: nearbyWindows('2026-12-12') })
const urlOf = (input: Parameters<typeof fetch>[0]) => new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
const isTrc = (u: URL) => u.href.startsWith(nearbySources[0].url)
/** Wraps the fixture so one source's features query answers with `replace` instead. */
const replacing = (trc: boolean, replace: () => Response) => {
  const fixture = nearbyFixtureFetcher()
  return vi.fn<typeof fetch>(async (input, init) => {
    const u = urlOf(input)
    return isTrc(u) === trc && !u.searchParams.has('outStatistics') ? replace() : fixture(input, init)
  })
}
beforeEach(() => clearNearbyFreshnessCache())

it('reads the synthetic fixture end to end with normalized, allowlisted items', async () => {
  const result = await lookupNearby(lookup(), nearbyFixtureFetcher())
  const refs = result.items.map(x => x.reference)
  expect(refs).toEqual(['FIRE-SYN-0001', 'TRC-SYN-01', 'FIRE-SYN-0002', 'TMPOWER-SYN-0003', 'BDCOM-SYN-0005', 'TRC-SYN-02', 'BDCOM-SYN-0004'])
  expect(refs).not.toContain('TRC-SYN-99')
  expect(refs).not.toContain('SEPTIC-SYN-0006')
  const by = Object.fromEntries(result.items.map(x => [x.reference, x]))
  expect(by['TRC-SYN-01']).toMatchObject({ id: 'fayetteville-trc:TRC-SYN-01', kind: 'development-review', title: 'Synthetic Hay Street Lofts', address: '210 Synthetic Hay St',
    detail: 'Residential · Preliminary · 12 units', date: '2026-12-02', dateLabel: 'Review meeting', status: null })
  expect(by['TRC-SYN-01'].distanceM).toBeGreaterThan(75); expect(by['TRC-SYN-01'].distanceM).toBeLessThan(85)
  expect(Number.isInteger(by['TRC-SYN-01'].distanceM)).toBe(true)
  expect(by['TRC-SYN-02']).toMatchObject({ detail: 'Commercial · Pre-application', date: '2026-11-18', status: null })
  expect(by['FIRE-SYN-0001']).toMatchObject({ kind: 'event-permit', dateLabel: 'Applied', date: '2026-08-20', status: 'Scheduled', address: '301 Synthetic Hay St',
    detail: 'Fire · Special Event/Exhibit/Trade Show' })
  expect(by['FIRE-SYN-0002'].kind).toBe('event-permit')
  expect(by['TMPOWER-SYN-0003'].kind).toBe('event-permit')
  expect([by['FIRE-SYN-0001'], by['FIRE-SYN-0002'], by['TMPOWER-SYN-0003']].map(i => i.permitClass)).toEqual(['special-event', 'tents', 'temporary-power'])
  expect(Object.values(by).filter(i => i.kind !== 'event-permit').every(i => i.permitClass === undefined)).toBe(true)
  expect(by['BDCOM-SYN-0004']).toMatchObject({ kind: 'building-permit', date: '2026-07-10' })
  expect(by['BDCOM-SYN-0005']).toMatchObject({ kind: 'building-permit', date: null })
  const [trc, permits] = result.sources
  expect(trc).toMatchObject({ sourceId: 'fayetteville-trc', stale: false, rights: 'public-record' })
  expect(trc.error).toBeUndefined()
  expect(permits).toMatchObject({ sourceId: 'cumberland-permits', newestRecord: '2026-09-07', stale: true, rights: 'public-record' })
  expect(JSON.stringify(result)).not.toContain('PRIVATE-FIXTURE')
  expect(() => nearbyResultSchema.parse({ center: nearbyFixtureCenter, radiusM: 600, windows: lookup().windows, ...result })).not.toThrow()
})

it('drops items beyond the radius plus 25 m', async () => {
  const refs = (await lookupNearby(lookup(300), nearbyFixtureFetcher())).items.map(x => x.reference)
  expect(refs).toContain('TRC-SYN-02')
  expect(refs).not.toContain('BDCOM-SYN-0004')
})

it('requests only allowlisted fields with the window dates and the verified query form', async () => {
  const fetcher = vi.fn(nearbyFixtureFetcher())
  const l = lookup()
  await lookupNearby(l, fetcher)
  const urls = fetcher.mock.calls.map(([input]) => urlOf(input))
  expect(urls).toHaveLength(4)
  for (const u of urls) {
    expect(nearbySources.some(s => u.href.startsWith(`${s.url}/query?`))).toBe(true)
    expect(u.searchParams.get('f')).toBe('json')
    expect(u.search).not.toMatch(/USER_Engineer|USER_PIN|ASSIGNED_TO|DESCRIPTION/)
  }
  for (const call of fetcher.mock.calls) {
    expect(call[1]?.redirect).toBe('manual')
    expect(call[1]?.signal).toBeInstanceOf(AbortSignal)
  }
  const queries = urls.filter(u => !u.searchParams.has('outStatistics'))
  expect(queries).toHaveLength(2)
  for (const u of queries) {
    const fields = u.searchParams.get('outFields')!.split(',')
    expect(fields).not.toContain('*')
    expect(fields).toContain('OBJECTID')
    expect(Object.fromEntries(['geometry', 'geometryType', 'inSR', 'distance', 'units', 'spatialRel', 'outSR', 'returnGeometry', 'resultRecordCount'].map(k => [k, u.searchParams.get(k)])))
      .toEqual({ geometry: `${l.lon},${l.lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', distance: '600', units: 'esriSRUnit_Meter', spatialRel: 'esriSpatialRelIntersects', outSR: '4326', returnGeometry: 'true', resultRecordCount: '50' })
  }
  const trc = queries.find(isTrc)!, permits = queries.find(u => !isTrc(u))!
  expect(trc.searchParams.get('where')).toBe(`USER_TRC_Date >= DATE '${l.windows.reviewsFrom}' AND USER_TRC_Date <= DATE '${l.windows.reviewsTo}'`)
  expect(trc.searchParams.get('orderByFields')).toBe('USER_TRC_Date DESC')
  expect(permits.searchParams.get('where')).toBe(`APPLYDATE >= DATE '${l.windows.permitsFrom}' AND APPLYDATE <= DATE '${l.windows.permitsTo}' AND (TYPE LIKE '%(Commercial)' OR TYPE = 'Temporary Power' OR (TYPE = 'Fire' AND WORK_CLASS IN ('Special Event/Exhibit/Trade Show','Temporary Membrane Structures/Tents','Fireworks/Explosives')))`)
  expect(permits.searchParams.get('orderByFields')).toBe('APPLYDATE DESC')
  const stats = urls.filter(u => u.searchParams.has('outStatistics')).map(u => JSON.parse(u.searchParams.get('outStatistics')!)[0].onStatisticField)
  expect(stats.sort()).toEqual(['APPLYDATE', 'USER_Pre_Application_Received'])
})

it('caches the freshness statistics for an hour per source', async () => {
  const fetcher = vi.fn(nearbyFixtureFetcher())
  await lookupNearby(lookup(), fetcher)
  await lookupNearby(lookup(), fetcher)
  expect(fetcher.mock.calls.filter(([input]) => urlOf(input).searchParams.has('outStatistics'))).toHaveLength(2)
  expect(fetcher).toHaveBeenCalledTimes(6)
})

it('refuses a redirect for that source only', async () => {
  const fetcher = replacing(true, () => new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/' } }))
  const result = await lookupNearby(lookup(), fetcher)
  expect(result.sources[0].error).toBeTruthy()
  expect(result.items.some(x => x.sourceId === 'fayetteville-trc')).toBe(false)
  expect(result.items.some(x => x.sourceId === 'cumberland-permits')).toBe(true)
  expect(result.sources[1].error).toBeUndefined()
})

it('refuses an oversize response while reading it', async () => {
  const result = await lookupNearby(lookup(), replacing(false, () => new Response(`{"features":[${'0,'.repeat(600_000)}0]}`)))
  expect(result.sources[1].error).toBeTruthy()
  expect(result.items.some(x => x.sourceId === 'cumberland-permits')).toBe(false)
  expect(result.items.some(x => x.sourceId === 'fayetteville-trc')).toBe(true)
})

it('treats an ArcGIS error in an HTTP 200 as a failure without forwarding upstream text', async () => {
  const features = (await (await nearbyFixtureFetcher()(`${nearbySources[1].url}/query?f=json`)).json()).features
  const result = await lookupNearby(lookup(), replacing(false, () => Response.json({ error: { code: 400, message: 'UPSTREAM <b>DETAIL</b>' }, features })))
  expect(result.sources[1].error).toMatch(/^[A-Z][\w ]+\.$/)
  expect(JSON.stringify(result)).not.toContain('UPSTREAM')
  expect(result.items.filter(x => x.sourceId === 'fayetteville-trc').map(x => x.reference)).toEqual(['TRC-SYN-01', 'TRC-SYN-02'])
})

it('reports both sources failing without throwing', async () => {
  const result = await lookupNearby(lookup(), vi.fn<typeof fetch>().mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.1')))
  expect(result.items).toEqual([])
  expect(result.sources.map(s => s.error)).toEqual(['The source could not be read.', 'The source could not be read.'])
  expect(result.sources.every(s => s.stale && s.newestRecord === null)).toBe(true)
})

it('skips malformed features and keeps well-formed ones', async () => {
  const good = { attributes: { PERMITNUMBER: 'FIRE-SYN-0100', TYPE: 'Fire', WORK_CLASS: 'Fireworks/Explosives', FULLADD: ' 5  Synthetic   Way ', STATUS: '  ' }, geometry: { x: nearbyFixtureCenter.lon, y: nearbyFixtureCenter.lat } }
  const malformed = [null, 'x', { attributes: good.attributes }, { attributes: good.attributes, geometry: { x: 'a', y: 1 } }, { attributes: [], geometry: good.geometry },
    { attributes: good.attributes, geometry: { x: Number.NaN, y: 35 } }, { attributes: { ...good.attributes, PERMITNUMBER: '' }, geometry: good.geometry },
    { attributes: { ...good.attributes, PERMITNUMBER: { html: '<script>' } }, geometry: good.geometry }]
  const result = await lookupNearby(lookup(), replacing(false, () => Response.json({ features: [...malformed, good] })))
  const permits = result.items.filter(x => x.sourceId === 'cumberland-permits')
  expect(permits).toHaveLength(1)
  expect(permits[0]).toMatchObject({ reference: 'FIRE-SYN-0100', kind: 'event-permit', address: '5 Synthetic Way', status: null, date: null, distanceM: 0 })
  expect(result.sources[1].error).toBeUndefined()
})

it('refuses lookups outside the contract before any request', async () => {
  const fetcher = vi.fn<typeof fetch>()
  await expect(lookupNearby({ ...lookup(), lon: 0 }, fetcher)).rejects.toThrow()
  await expect(lookupNearby({ ...lookup(), radiusM: 5_000 }, fetcher)).rejects.toThrow()
  await expect(lookupNearby({ ...lookup(), windows: { ...lookup().windows, reviewsFrom: "2026-01-01' OR 1=1 --" } }, fetcher)).rejects.toThrow()
  // Security review of PR #64: Date.parse accepts 2026-02-30 (it becomes March 2), so impossible days must be refused too.
  for (const day of ['2026-02-30', '2026-13-01', '2026-04-31']) {
    await expect(lookupNearby({ ...lookup(), windows: { ...lookup().windows, permitsFrom: day } }, fetcher)).rejects.toThrow()
    await expect(lookupNearby({ ...lookup(), today: day }, fetcher)).rejects.toThrow()
  }
  expect(fetcher).not.toHaveBeenCalled()
})

it('normalizes review types and implausible dates', () => {
  expect(['Prelim', 'Preliminary', 'Pre-App', 'Pre-application', 'Courtesy Review', 'TRC Courtesy Review', 'Revision', 'Major Site Plan', ' Other  thing '].map(nearbyReviewType))
    .toEqual(['Preliminary', 'Preliminary', 'Pre-application', 'Pre-application', 'Courtesy', 'Courtesy', 'Revision', 'Major site plan', 'Other thing'])
  expect(nearbyDate(Date.UTC(3021, 2, 30), '2026-12-08')).toBeNull()
  expect(nearbyDate(Date.UTC(1989, 11, 31), '2026-12-08')).toBeNull()
  expect(nearbyDate(Date.UTC(2028, 11, 1), '2026-12-08')).toBe('2028-12-01')
  expect(nearbyDate(Date.UTC(2029, 0, 1), '2026-12-08')).toBeNull()
  expect(nearbyDate('2026-01-01', '2026-12-08')).toBeNull()
})

it('fixture fetcher answers only the two query endpoints', async () => {
  const fetcher = nearbyFixtureFetcher()
  expect((await fetcher(`${nearbySources[0].url}?f=json`)).status).toBe(404)
  expect((await fetcher('https://example.invalid/query')).status).toBe(404)
  expect((await fetcher(`${nearbySources[1].url}/query?f=json`)).status).toBe(200)
})

it('keeps development reviews that have no case number yet, keyed by object id', async () => {
  // Live shape on 2026-12-08: 126 of 267 TRC cases had an empty USER_Case__.
  const at = { x: nearbyFixtureCenter.lon, y: nearbyFixtureCenter.lat }
  const rows = [
    { attributes: { OBJECTID: 7, USER_Case__: '', USER_Name_of_Development: 'Synthetic Uncased Cafe', USER_Location: '9 Synthetic Hay St', USER_Use: 'Commercial', USER_Type_of_Review: 'Courtesy', USER_TRC_Date: Date.UTC(2026, 11, 2) }, geometry: at },
    { attributes: { OBJECTID: 8, USER_Case__: '  ', USER_Name_of_Development: '', USER_Location: '' }, geometry: at },
  ]
  const result = await lookupNearby(lookup(), replacing(true, () => Response.json({ features: rows })))
  const reviews = result.items.filter(x => x.sourceId === 'fayetteville-trc')
  expect(reviews).toEqual([expect.objectContaining({ id: 'fayetteville-trc:object-7', reference: '', title: 'Synthetic Uncased Cafe', date: '2026-12-02', detail: 'Commercial · Courtesy' })])
  expect(nearbyResultSchema.safeParse({ center: nearbyFixtureCenter, radiusM: 600, windows: nearbyWindows('2026-12-12'), ...result }).success).toBe(true)
})
