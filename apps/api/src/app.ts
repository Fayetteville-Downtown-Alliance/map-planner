import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ReferenceError, day, eventInputSchema, publicEvents, geoJSON, regions, roadsFor } from '@map-planner/domain'
import { inspectLayer, referenceSources } from '@map-planner/gis'
import { PlannerStore, StoreError } from './planner-store'
import { publicClosureOverview, publicClosureRange } from './public-closure-range'
import { publicDtaClosureResponse } from './public-dta-closures'

const operationIdSchema = z.string().uuid()
const revisionSchema = z.number().int().nonnegative()
const maxRangeDays = 31
const closureQuerySchema = z.object({
  date: day.optional(), from: day.optional(), to: day.optional(), format: z.enum(['json', 'geojson']).optional(), include: z.literal('upcoming').optional(),
  contract: z.literal('dta').optional(),
}).strict().superRefine(({ date, from, to, format, include, contract }, context) => {
  if (contract !== undefined && include !== undefined) {
    context.addIssue({ code: 'custom', path: ['include'], message: 'contract=dta cannot be combined with include. Day JSON already includes upcoming dates.' })
  }
  if (include !== undefined && contract === undefined) {
    if (date === undefined) context.addIssue({ code: 'custom', path: ['include'], message: 'Send date with include=upcoming.' })
    if (from !== undefined || to !== undefined) context.addIssue({ code: 'custom', path: ['include'], message: 'include=upcoming cannot be combined with a range.' })
    if (format === 'geojson') context.addIssue({ code: 'custom', path: ['include'], message: 'include=upcoming is available for JSON only.' })
  }
  if (from === undefined && to === undefined) return
  if (from === undefined || to === undefined) {
    context.addIssue({ code: 'custom', path: [from === undefined ? 'from' : 'to'], message: 'Send both from and to.' })
    return
  }
  if (date !== undefined) context.addIssue({ code: 'custom', path: ['date'], message: 'Choose a date or a range.' })
  const duration = Date.parse(to) - Date.parse(from)
  if (duration < 0) context.addIssue({ code: 'custom', path: ['to'], message: 'The range end must be on or after its start.' })
  if (duration / 86_400_000 + 1 > maxRangeDays) {
    context.addIssue({ code: 'custom', path: ['to'], message: `Range is limited to ${maxRangeDays} days inclusive.` })
  }
})
const easternFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
const currentEasternDate = (now = new Date()) => {
  const parts = Object.fromEntries(easternFormatter.formatToParts(now).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}
const etagMatches = (header: string | undefined, etag: string) => {
  if (!header) return false
  return header.split(',').some(part => {
    const candidate = part.trim()
    return candidate === '*' || candidate.replace(/^W\//, '') === etag
  })
}
export function createApp(store: PlannerStore, options: { sandbox: boolean; fetcher?: typeof fetch; hostedPreview?: boolean; buildRevision?: string }) {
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
  app.get('/api/health', c => c.json({ status: 'ok', mode: options.hostedPreview ? 'isolated-synthetic-preview' : 'local-synthetic-sandbox', buildRevision: options.buildRevision ?? 'local', version: '0.1.0-alpha.3', outboundDelivery: false }))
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
      const body = z.object({ expectedRevision: revisionSchema }).strict().parse(await c.req.json())
      return c.json(store.update('sandbox', c.req.param('event'), id, body.expectedRevision, action))
    })
  }
  app.get('/api/v1/regions/:region/roads', c => {
    const region = regions.find(r => r.id === c.req.param('region'))
    if (!region) return c.json({ error: { code: 'not_found', message: 'Unknown region.' } }, 404)
    const source = region.id === 'fayetteville'
      ? 'City of Fayetteville ArcGIS street reference, pinned to the October 11, 2026 DTA snapshot.'
      : 'Original synthetic reference geometry.'
    return c.json({ region, roads: roadsFor(region), source })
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
    } else if (query.include === 'upcoming' && query.date !== undefined) {
      payload = publicClosureOverview(store.list('sandbox'), query.date)
    } else if (query.from !== undefined && query.to !== undefined) {
      payload = publicClosureRange(store.list('sandbox'), query.from, query.to, query.format === 'geojson' ? 'geojson' : 'json')
    } else {
      const events = publicEvents(store.list('sandbox'), query.date)
      payload = query.format === 'geojson' ? geoJSON(events) : { mode: 'synthetic', date: query.date ?? null, events }
    }
    const content = JSON.stringify(payload)
    const etag = `"${createHash('sha256').update(content).digest('hex')}"`
    c.header('ETag', etag)
    if (etagMatches(c.req.header('If-None-Match'), etag)) return c.body(null, 304)
    return c.body(content, 200, { 'Content-Type': query.format === 'geojson' ? 'application/geo+json; charset=utf-8' : 'application/json; charset=utf-8' })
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
    openapi: '3.1.0', info: { title: 'Map Planner local sandbox API', version: '0.1.0-alpha.3', description: 'Synthetic loopback sandbox only. No production authentication, notifications or upstream GIS writes.' },
    servers: [{ url: options.hostedPreview ? new URL(c.req.url).origin : 'http://127.0.0.1:8788' }],
    paths: {
      '/api/health': { get: { responses: { '200': { description: 'Sandbox health and outbound-delivery state.' } } } },
      '/api/v1/public/{org}/closures': { get: { parameters: [
        { name: 'org', in: 'path', required: true, schema: { type: 'string', const: 'sandbox' } },
        { name: 'date', in: 'query', schema: { type: 'string', format: 'date' } },
        { name: 'from', in: 'query', description: 'Inclusive range start (YYYY-MM-DD). Use from and to together in place of date.', schema: { type: 'string', format: 'date' } },
        { name: 'to', in: 'query', description: 'Inclusive range end (YYYY-MM-DD). The range may span up to 31 calendar dates.', schema: { type: 'string', format: 'date' } },
        { name: 'format', in: 'query', schema: { type: 'string', enum: ['json', 'geojson'] } },
        { name: 'include', in: 'query', description: 'Use upcoming with date and JSON output to include up to six later dates with published restrictions, in ascending order.', schema: { type: 'string', enum: ['upcoming'] } },
        { name: 'contract', in: 'query', description: 'Use dta for the synthetic Eastern-region preview envelope. Supply date or from/to. With neither, the selected date is today in New York. Day JSON includes upcoming dates automatically. Geometry uses the City street reference, synthetic fixtures or an unmapped location.', schema: { type: 'string', enum: ['dta'] } },
      ], responses: {
        '200': { description: 'Published synthetic restrictions with Point, LineString or null geometry and local and UTC times. With contract=dta, the response carries api_version dta-preview-1, mode synthetic, timezone America/New_York, publisher and scope metadata (top level in JSON, in metadata with from/to in GeoJSON) and uses stable event:restriction ids. With include=upcoming, JSON includes the selected date and the next dates with published restrictions. Range JSON includes every requested day, including empty days. Range GeoJSON includes the bounds in metadata and one feature per restriction.' },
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
    if (error instanceof ReferenceError || error instanceof RangeError || (error instanceof Error && /Each restriction|Confirmed no restrictions|reopening must|parking restrictions/.test(error.message))) return c.json({ error: { code: 'validation', message: error.message } }, 400)
    console.error('[map-planner] Request failed', { name: error.name })
    return c.json({ error: { code: 'internal_error', message: 'The request failed. Keep your draft and check its operation receipt before retrying.' } }, 500)
  })
  return app
}
