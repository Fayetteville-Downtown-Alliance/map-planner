import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { PlanValidationError, ReferenceError, eventInputSchema, nearbyQuerySchema, nearbyResultSchema, nearbyWindows, publishedPlan, publishedPlanSchema, regions, roadsFor, type NearbyResult } from '@map-planner/domain'
import { inspectLayer, lookupNearby, referenceSources, type NearbyLookup, type NearbyLookupResult } from '@map-planner/gis'
import { PlannerStore, StoreError } from './planner-store'
import { closureQuerySchema, closureSnapshotResponse, readPublishedClosures } from './closure-reader'
import { findStreetDetails, queryRegionalRoads } from './regional-roads'
import { searchStreets } from './regional-streets'
import { publicDtaClosureResponse } from './public-dta-closures'

const operationIdSchema = z.string().uuid()
const revisionSchema = z.number().int().nonnegative()
const publicationCommand = z.object({ expectedRevision: revisionSchema }).strict()
const closureParameters = z.toJSONSchema(closureQuerySchema).properties!
const dateParameter = {
  type: 'string',
  format: 'date',
  pattern: z.toJSONSchema(closureQuerySchema.shape.date.unwrap()).pattern,
}
const easternFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
const currentEasternDate = (now = new Date()) => {
  const parts = Object.fromEntries(easternFormatter.formatToParts(now).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}
const isCalendarDate = (date: string) => { const d = new Date(`${date}T12:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date }
const roundCoordinate = (value: number) => Math.round(value * 1e5) / 1e5
export function createApp(store: PlannerStore, options: { sandbox: boolean; fetcher?: typeof fetch; hostedPreview?: boolean; buildRevision?: string
  nearbyFetcher?: typeof fetch; nearbyLookup?: (lookup: NearbyLookup) => Promise<NearbyLookupResult>; nearbyCacheLimit?: number }) {
  if (!options.sandbox) throw new Error('Only the local synthetic sandbox is supported. Production authentication is not implemented.')
  const app = new Hono()
  app.use('/api/*', async (c, next) => {
    const url = new URL(c.req.url)
    if (!options.hostedPreview && !['localhost', '127.0.0.1'].includes(url.hostname)) return c.json({ error: { code: 'sandbox_host', message: 'This sandbox accepts loopback requests only.' } }, 403)
    // Never trust forwarded identity/host headers. The only principal is a local synthetic workspace.
    const origin = c.req.header('origin')
    if (origin && !(options.hostedPreview ? origin === url.origin : ['http://127.0.0.1:5178', 'http://localhost:5178', 'http://127.0.0.1:8788', 'http://localhost:8788'].includes(origin))) {
      return c.json({ error: { code: 'sandbox_origin', message: 'This origin cannot access the local sandbox.' } }, 403)
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      if (c.req.header('X-Map-Planner-Sandbox') !== '1') return c.json({ error: { code: 'sandbox_header', message: 'The local sandbox request header is required.' } }, 403)
      if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: { code: 'content_type', message: 'Send JSON content.' } }, 415)
    }
    c.header('Cache-Control', 'no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('X-Request-Id', randomUUID())
    await next()
  })
  app.use('/api/*', bodyLimit({ maxSize: 128 * 1024, onError: c => c.json({ error: { code: 'body_limit', message: 'Request exceeds 128 KiB.' } }, 413) }))
  app.get('/api/health', c => c.json({ status: 'ok', mode: options.hostedPreview ? 'isolated-synthetic-preview' : 'local-synthetic-sandbox', buildRevision: options.buildRevision ?? 'local', version: '0.1.0-alpha.4', outboundDelivery: false }))
  app.get('/api/v1/session', c => c.json({ organizationId: 'sandbox', actorId: 'local-sandbox', mode: options.hostedPreview ? 'isolated-synthetic-preview' : 'local-synthetic-sandbox', productionAuthentication: false, regions, referenceSources: options.hostedPreview ? [] : referenceSources }))
  const orgPath = '/api/v1/organizations/:org'
  app.use(`${orgPath}/*`, async (c, next) => {
    if (c.req.param('org') !== 'sandbox') return c.json({ error: { code: 'not_found', message: 'This workspace is not available.' } }, 404)
    await next()
  })
  app.get(`${orgPath}/events`, c => c.json({ events: store.list('sandbox') }))
  app.post(`${orgPath}/events`, async c => {
    const id = operationIdSchema.parse(c.req.header('Idempotency-Key'))
    const input = eventInputSchema.parse(await c.req.json())
    return c.json(store.create('sandbox', id, input), 201)
  })
  app.get(`${orgPath}/events/:event`, c => c.json(store.get('sandbox', c.req.param('event'))))
  app.get(`${orgPath}/operations/:operation`, c => c.json(store.receipt('sandbox', operationIdSchema.parse(c.req.param('operation')))))
  app.patch(`${orgPath}/events/:event/plan`, async c => {
    const id = operationIdSchema.parse(c.req.header('Idempotency-Key'))
    const body = z.object({ expectedRevision: revisionSchema, plan: z.unknown() }).strict().parse(await c.req.json())
    return c.json(store.update('sandbox', c.req.param('event'), id, body.expectedRevision, 'save', body.plan))
  })
  for (const action of ['publish', 'withdraw'] as const) {
    app.post(`${orgPath}/events/:event/${action}`, async c => {
      const id = operationIdSchema.parse(c.req.header('Idempotency-Key'))
      const input = await c.req.json()
      const body = (action === 'publish'
        ? publicationCommand.extend({ includeVendorLocations: z.boolean().optional(), includeSiteLayout: z.boolean().optional() }) : publicationCommand).parse(input)
      const includeVendorLocations = 'includeVendorLocations' in body ? body.includeVendorLocations : undefined
      // Older clients send only the vendor choice; keep their command input (and its idempotency hash) unchanged.
      const choice = 'includeSiteLayout' in body && body.includeSiteLayout !== undefined
        ? { includeVendorLocations, includeSiteLayout: body.includeSiteLayout } : includeVendorLocations
      return c.json(store.update('sandbox', c.req.param('event'), id, body.expectedRevision, action, choice))
    })
  }
  // Private planner context from public City and County layers: never stored in plans, published or offered in closure feeds.
  const nearbyLookup = options.nearbyLookup ?? ((lookup: NearbyLookup) => lookupNearby(lookup, options.nearbyFetcher))
  const nearbyCache = new Map<string, { expires: number; result: NearbyResult }>(), nearbyCacheLimit = options.nearbyCacheLimit ?? 200
  const nearbyLookups: number[] = []
  const nearbyUnavailable = { error: { code: 'source_unavailable', message: 'Nearby development and permit sources could not be read. Your plan is unchanged; try again later.' } }
  app.get(`${orgPath}/nearby`, async c => {
    if (options.hostedPreview) return c.json({ error: { code: 'preview_disabled', message: 'Nearby development and permit lookups are disabled in the hosted synthetic preview.' } }, 403)
    const query = nearbyQuerySchema.parse(c.req.query())
    if (!isCalendarDate(query.date)) return c.json({ error: { code: 'validation', message: 'date: Use a real calendar date (YYYY-MM-DD).' } }, 400)
    const center = { lon: roundCoordinate(query.lon), lat: roundCoordinate(query.lat) }
    const today = currentEasternDate(), windows = nearbyWindows(query.date)
    const key = JSON.stringify([center.lon, center.lat, query.radius, query.date, today])
    const now = Date.now()
    const cached = nearbyCache.get(key)
    if (cached && cached.expires > now) return c.json(cached.result)
    while (nearbyLookups.length && nearbyLookups[0] < now - 60_000) nearbyLookups.shift()
    if (nearbyLookups.length >= 20) { c.header('Retry-After', '60'); return c.json({ error: { code: 'source_rate_limit', message: 'Nearby lookups are limited to 20 per minute in this sandbox. Try again in one minute.' } }, 429) }
    nearbyLookups.push(now)
    let found: NearbyLookupResult
    try { found = await nearbyLookup({ ...center, radiusM: query.radius, today, windows }) }
    catch (error) { console.error('[map-planner] Nearby lookup failed', { name: error instanceof Error ? error.name : 'Error' }); return c.json(nearbyUnavailable, 502) }
    const parsed = nearbyResultSchema.safeParse({ center, radiusM: query.radius, windows, items: found.items, sources: found.sources })
    if (!parsed.success) { console.error('[map-planner] Nearby result was invalid', { paths: parsed.error.issues.slice(0, 5).map(i => i.path.join('.')) }); return c.json(nearbyUnavailable, 502) }
    if (parsed.data.sources.every(source => source.error !== undefined)) return c.json(nearbyUnavailable, 502)
    if (nearbyCacheLimit >= 1) {
      for (const [k, entry] of nearbyCache) if (entry.expires <= now) nearbyCache.delete(k)
      // Bounded: distinct coordinates must not grow memory without limit. Maps keep insertion order, so drop the oldest.
      while (nearbyCache.size >= nearbyCacheLimit) nearbyCache.delete(nearbyCache.keys().next().value!)
      nearbyCache.set(key, { expires: now + 10 * 60_000, result: parsed.data })
    }
    return c.json(parsed.data)
  })
  app.get('/api/v1/regions/:region/roads', c => {
    const region = regions.find(r => r.id === c.req.param('region'))
    if (!region) return c.json({ error: { code: 'not_found', message: 'Unknown region.' } }, 404)
    if (region.regionalRoads) return c.json({ region, source: region.regionalRoads.attribution, ...queryRegionalRoads(region, c.req.query()) })
    const source = region.id === 'fayetteville'
      ? 'City of Fayetteville ArcGIS street reference, pinned to the October 11, 2026 DTA snapshot.'
      : 'Original synthetic reference geometry.'
    return c.json({ region, roads: roadsFor(region), source })
  })
  app.get('/api/v1/regions/:region/streets', c => {
    const region = regions.find(candidate => candidate.id === c.req.param('region') && candidate.regionalRoads)
    if (!region) return c.json({ error: { code: 'not_found', message: 'Street search is unavailable in this region.' } }, 404)
    return c.json(searchStreets(region, c.req.query()))
  })
  app.get('/api/v1/regions/:region/streets/:street', c => {
    const region = regions.find(candidate => candidate.id === c.req.param('region') && candidate.regionalRoads)
    const details = region && findStreetDetails(region, c.req.param('street'))
    if (!details) return c.json({ error: { code: 'not_found', message: 'This street is unavailable in the selected region.' } }, 404)
    return c.json(details)
  })
  app.get('/api/v1/public/:org/plans/:event', c => {
    if (c.req.param('org') !== 'sandbox') throw new StoreError(404, 'not_found', 'Unknown public workspace.')
    const snapshot = publishedPlan(store.get('sandbox', c.req.param('event')))
    if (!snapshot) throw new StoreError(404, 'not_published', 'This plan has no reviewed publication.')
    return closureSnapshotResponse(c, snapshot)
  })
  app.get('/api/v1/public/:org/closures', c => {
    if (c.req.param('org') !== 'sandbox') return c.json({ error: { code: 'not_found', message: 'Unknown public workspace.' } }, 404)
    const input = c.req.query()
    const parsed = closureQuerySchema.safeParse(input)
    if (!parsed.success) {
      if (input.contract === 'dta') return c.json({ success: false, error: 'Use a date or an inclusive range of up to 31 days and choose JSON or GeoJSON.' }, 400)
      throw parsed.error
    }
    const query = parsed.data
    let payload: unknown
    if (query.contract === 'dta') {
      const from = query.from ?? query.date ?? currentEasternDate()
      try {
        payload = publicDtaClosureResponse(store.list('sandbox'), from, query.to ?? from, query.format ?? 'json', query.from === undefined)
      } catch (error) {
        console.error('[map-planner] Closure feed failed', { name: error instanceof Error ? error.name : 'Error' })
        return c.json({ success: false, error: 'Road closure details are unavailable right now.' }, 503)
      }
    } else {
      payload = readPublishedClosures(store.list('sandbox'), query)
    }
    return closureSnapshotResponse(c, payload, query.format)
  })
  const inspections: number[] = []
  app.get('/api/v1/reference-sources/:source/metadata', async c => {
    if (options.hostedPreview) return c.json({ error: { code: 'preview_disabled', message: 'External source inspection is disabled in the hosted synthetic preview.' } }, 403)
    if (!referenceSources.some(s => s.id === c.req.param('source'))) return c.json({ error: { code: 'not_found', message: 'Unknown approved source.' } }, 404)
    const now = Date.now()
    while (inspections.length && inspections[0] < now - 60_000) inspections.shift()
    if (inspections.length >= 20) { c.header('Retry-After', '60'); return c.json({ error: { code: 'source_rate_limit', message: 'Metadata inspections are limited to 20 per minute in this sandbox. Try again in one minute.' } }, 429) }
    inspections.push(now)
    try { return c.json(await inspectLayer(c.req.param('source'), options.fetcher)) }
    catch { return c.json({ error: { code: 'source_unavailable', message: 'Source metadata could not be read. Your plan is unchanged; try again later.' } }, 502) }
  })
  app.get('/api/v1/openapi.json', c => c.json({
    openapi: '3.1.0', info: { title: 'Map Planner local sandbox API', version: '0.1.0-alpha.4', description: 'Synthetic loopback sandbox only. No production authentication, notifications or upstream GIS writes.' },
    servers: [{ url: options.hostedPreview ? new URL(c.req.url).origin : 'http://127.0.0.1:8788' }],
    paths: {
      '/api/health': { get: { responses: { '200': { description: 'Sandbox health and outbound-delivery state.' } } } },
      '/api/v1/public/{org}/plans/{event}': { get: { parameters: [
        { name: 'org', in: 'path', required: true, schema: { type: 'string', const: 'sandbox' } },
        { name: 'event', in: 'path', required: true, schema: { type: 'string' } },
      ], responses: {
        '200': { description: 'Reviewed plan items in this workspace. Vendor locations appear only if explicitly included at publication.', content: { 'application/json': { schema: z.toJSONSchema(publishedPlanSchema) } } },
        '304': { description: 'Reuse a matching prior reviewed snapshot.' },
        '404': { description: 'The event is unavailable or has no reviewed publication.' },
      } } },
      '/api/v1/public/{org}/closures': { get: { parameters: [
        { name: 'org', in: 'path', required: true, schema: { type: 'string', const: 'sandbox' } },
        { name: 'date', in: 'query', schema: dateParameter },
        { name: 'from', in: 'query', description: 'Inclusive range start (YYYY-MM-DD). Use from and to together in place of date.', schema: dateParameter },
        { name: 'to', in: 'query', description: 'Inclusive range end (YYYY-MM-DD). The range may span up to 31 calendar dates.', schema: dateParameter },
        { name: 'format', in: 'query', schema: closureParameters.format },
        { name: 'include', in: 'query', description: 'Use upcoming with date and JSON output to include up to six later dates with published restrictions, in ascending order.', schema: closureParameters.include },
        { name: 'contract', in: 'query', description: 'Use dta for the synthetic Eastern-region preview envelope. Supply date or from/to. With neither, the selected date is today in New York. Day JSON includes upcoming dates automatically. Geometry uses the City street reference, synthetic fixtures or an unmapped location.', schema: closureParameters.contract },
      ], responses: {
        '200': { description: 'Published synthetic restrictions with Point, LineString, MultiLineString or null geometry and local and UTC times. With contract=dta, the response carries api_version dta-preview-1, mode synthetic, timezone America/New_York, publisher and scope metadata (top level in JSON, in metadata with from/to in GeoJSON) and uses stable event:restriction ids, with :part-N added for individual LineStrings of a multipart restriction. With include=upcoming, JSON includes the selected date and the next dates with published restrictions. Range JSON includes every requested day, including empty days. Range GeoJSON includes the bounds in metadata and one native feature per restriction.' },
        '304': { description: 'Reuse the previous response when an exact, weak, list or wildcard If-None-Match validator matches.' },
        '400': { description: 'Invalid date, format, unknown query parameter, include other than upcoming, include without date or combined with a range or GeoJSON, contract other than dta, contract combined with include, unpaired from/to, date combined with a range, reversed range or range over 31 days.' },
        '503': { description: 'The DTA preview snapshot is unavailable. Retain the last successful response.' },
      } } },
    },
  }))
  app.all('/api/*', c => c.json({ error: { code: 'not_found', message: 'This API route is not available.' } }, 404))
  app.onError((error, c) => {
    if (error instanceof StoreError) return c.json({ error: { code: error.code, message: error.message } }, error.status as 400 | 404 | 409 | 429)
    if (error instanceof z.ZodError) return c.json({ error: { code: 'validation', message: error.issues.map(i => `${i.path.join('.') || 'Request'}: ${i.message}`).join(' ') } }, 400)
    if (error instanceof SyntaxError) return c.json({ error: { code: 'invalid_json', message: 'Send valid JSON.' } }, 400)
    if (error instanceof PlanValidationError || error instanceof ReferenceError || error instanceof RangeError || (error instanceof Error && /Each restriction|Confirmed no restrictions|reopening must|parking restrictions/.test(error.message))) return c.json({ error: { code: 'validation', message: error.message } }, 400)
    console.error('[map-planner] Request failed', { name: error.name })
    return c.json({ error: { code: 'internal_error', message: 'The request failed. Keep your draft and check its operation receipt before retrying.' } }, 500)
  })
  return app
}
