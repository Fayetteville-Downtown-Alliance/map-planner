import { createHash } from 'node:crypto'
import { day, geoJSON, publicEvents, type EventRecord } from '@map-planner/domain'
import type { Context } from 'hono'
import { z } from 'zod'
import { publicClosureOverview, publicClosureRange } from './public-closure-range'

const maxRangeDays = 31
export const closureQuerySchema = z.object({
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
export function readPublishedClosures(events: EventRecord[], query: z.infer<typeof closureQuerySchema>) {
  if (query.include === 'upcoming' && query.date !== undefined) {
    return publicClosureOverview(events, query.date)
  }
  if (query.from !== undefined && query.to !== undefined) {
    return publicClosureRange(events, query.from, query.to, query.format ?? 'json')
  }
  const published = publicEvents(events, query.date)
  return query.format === 'geojson'
    ? geoJSON(published)
    : { mode: 'synthetic' as const, date: query.date ?? null, events: published }
}

export function encodeClosureSnapshot(payload: unknown) {
  const content = JSON.stringify(payload)
  const etag = `"${createHash('sha256').update(content).digest('hex')}"`
  return { content, etag }
}

const etagMatches = (header: string | undefined, etag: string) => {
  if (!header) return false
  return header.split(',').some(part => {
    const candidate = part.trim()
    return candidate === '*' || candidate.replace(/^W\//, '') === etag
  })
}

export function closureSnapshotResponse(c: Context, payload: unknown, format?: 'json' | 'geojson') {
  const { content, etag } = encodeClosureSnapshot(payload)
  c.header('ETag', etag)
  if (etagMatches(c.req.header('If-None-Match'), etag)) return c.body(null, 304)
  return c.body(content, 200, { 'Content-Type': format === 'geojson' ? 'application/geo+json; charset=utf-8' : 'application/json; charset=utf-8' })
}
