import { createMcpHandler } from 'agents/mcp/server'
import { publishedPlan } from '@map-planner/domain'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { closureQuerySchema, closureSnapshotResponse, readPublishedClosures } from '../../api/src/closure-reader'
import { fixtureEvents } from './fixtures'
import { createPlannerMcpServer } from './tools'

const localHosts = ['127.0.0.1', 'localhost']
const handler = createMcpHandler(() => createPlannerMcpServer(() => fixtureEvents), {
  allowedHostnames: localHosts,
  allowedOriginHostnames: localHosts,
  corsOptions: false,
})
const app = new Hono()
app.use('*', async (c, next) => {
  const url = new URL(c.req.url)
  const origin = c.req.header('Origin')
  if (!localHosts.includes(url.hostname) || (origin !== undefined && origin !== url.origin) || c.req.header('Sec-Fetch-Site') === 'cross-site') {
    return c.json({ error: { code: 'local_origin', message: 'Use the loopback MCP sandbox directly.' } }, 403)
  }
  c.header('Cache-Control', 'no-store')
  await next()
})
app.use('/mcp', bodyLimit({
  maxSize: 128 * 1024,
  onError: c => c.json({ error: { code: 'body_limit', message: 'MCP requests are limited to 128 KiB.' } }, 413),
}))
app.all('/mcp', async c => {
  const response = await handler.fetch(c.req.raw)
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'no-store')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
})
app.get('/api/health', c => c.json({ status: 'ok', mode: 'synthetic-mcp' }))
app.get('/api/v1/public/sandbox/closures', c => {
  const query = closureQuerySchema.safeParse(c.req.query())
  if (!query.success || query.data.contract !== undefined) {
    return c.json({ error: { code: 'invalid_selection', message: 'Use the native date or range query for this fixture.' } }, 400)
  }
  const payload = readPublishedClosures(fixtureEvents, query.data)
  return closureSnapshotResponse(c, payload, query.data.format)
})

app.get('/api/v1/public/sandbox/plans/:event', c => {
  const event = fixtureEvents.find(item => item.id === c.req.param('event'))
  const snapshot = event && publishedPlan(event)
  if (!snapshot) return c.json({ error: { code: 'not_published', message: 'This plan has no reviewed publication.' } }, 404)
  return closureSnapshotResponse(c, snapshot)
})

export default app
