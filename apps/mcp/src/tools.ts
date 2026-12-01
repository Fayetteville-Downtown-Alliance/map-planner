import {
  fayettevilleReference, geometryParts, geometrySchema, isCityRegion, publicClosureDaySchema,
  publicClosureOverviewSchema, publishedPlan, publishedPlanSchema, publicRestrictionSchema, regions, roadsFor, type EventRecord,
} from '@map-planner/domain'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { closureQuerySchema, encodeClosureSnapshot, readPublishedClosures } from '../../api/src/closure-reader'

const { date, from, to, format } = closureQuerySchema.shape
export const publishedClosuresInput = z.strictObject({
  date, from, to, format,
  includeUpcoming: z.boolean().optional().describe('Include later published dates for a single-day JSON query.'),
})
const maxSnapshotBytes = 128 * 1024
type ReadEvents = () => EventRecord[] | Promise<EventRecord[]>

const wireEnvelope = z.object({ schemaVersion: z.literal('1.0'), mode: z.literal('synthetic') })
const boundsSchema = z.tuple([z.number(), z.number(), z.number(), z.number()])
const regionsOutput = wireEnvelope.extend({
  regions: z.array(z.object({
    id: z.string(),
    name: z.string(),
    timeZone: z.string(),
    reference: z.object({
      datasetVersion: z.string(),
      attribution: z.string(),
      sourceUrl: z.url().nullable(),
      bounds: boundsSchema,
    }),
  })),
})
const closureRange = wireEnvelope.pick({ mode: true }).extend({
  from: date.unwrap(),
  to: date.unwrap(),
  days: z.array(publicClosureDaySchema),
})
const geoJsonSnapshot = z.object({
  type: z.literal('FeatureCollection'),
  metadata: closureRange.pick({ from: true, to: true }).optional(),
  features: z.array(z.object({
    type: z.literal('Feature'),
    id: z.string(),
    geometry: geometrySchema,
    properties: publicRestrictionSchema.omit({ geometry: true, reference: true }).extend({
      restrictionId: z.string(),
      geometryStatus: z.enum([
        'source-bound-city-reference', 'source-bound-regional-reference', 'source-bound-synthetic', 'legacy-whole-city-reference',
        'legacy-whole-synthetic', 'unverified', 'unmapped',
      ]),
      sourceId: z.string().nullable(),
      datasetVersion: z.string().nullable(),
      featureId: z.string().nullable(),
      sourceBlockIds: z.array(z.string()).optional(),
      sourceEdgeIds: z.array(z.string()).optional(),
      measurementCRS: z.string().nullable(),
      startFraction: z.number().nullable(),
      endFraction: z.number().nullable(),
      eventId: z.string(),
      eventTitle: z.string(),
      timeZone: z.string(),
      publicationVersion: z.number().int().nonnegative(),
    }),
  })),
})
const snapshotOutput = wireEnvelope.extend({
  etag: z.string(),
  data: z.union([
    publicClosureOverviewSchema,
    publicClosureDaySchema.extend({ mode: z.literal('synthetic'), date: date.unwrap().nullable() }),
    closureRange,
    geoJsonSnapshot,
  ]),
})

const envelope = { schemaVersion: '1.0', mode: 'synthetic' } as const
const regionCoverage = regions.map(region => {
  const positions = roadsFor(region).flatMap(({ geometry }) => geometryParts(geometry).flat())
  const longitude = positions.map(([x]) => x)
  const latitude = positions.map(([, y]) => y)
  const city = isCityRegion(region.id)
  return {
    id: region.id,
    name: region.name,
    timeZone: region.timeZone,
    reference: {
      datasetVersion: region.referenceVersion,
      attribution: region.regionalRoads?.attribution ?? (city ? 'City of Fayetteville ArcGIS street reference, pinned by DTA' : 'Original synthetic reference geometry'),
      sourceUrl: region.regionalRoads?.url ?? (city ? fayettevilleReference.url : null),
      bounds: region.regionalRoads?.bounds ?? [Math.min(...longitude), Math.min(...latitude), Math.max(...longitude), Math.max(...latitude)] as z.infer<typeof boundsSchema>,
    },
  }
})

function result(data: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: data,
  }
}

function failure(code: string, message: string) {
  const data = { code, message, requestId: crypto.randomUUID() }
  return { isError: true as const, content: [{ type: 'text' as const, text: JSON.stringify(data) }] }
}

export async function publishedClosuresResult(input: z.infer<typeof publishedClosuresInput>, readEvents: ReadEvents) {
  const { includeUpcoming, ...selection } = input
  const query = closureQuerySchema.safeParse({ ...selection, ...(includeUpcoming ? { include: 'upcoming' } : {}) })
  if (!query.success || (query.data.date === undefined && query.data.from === undefined)) {
    return failure('invalid_selection', 'Choose one date or both range bounds for up to 31 dates. Upcoming dates are available for single-day JSON.')
  }
  try {
    const data = readPublishedClosures(await readEvents(), query.data)
    const { content, etag } = encodeClosureSnapshot(data)
    if (new TextEncoder().encode(content).length > maxSnapshotBytes) {
      return failure('snapshot_too_large', 'The snapshot exceeds 128 KiB. Request a shorter date range or a single date without upcoming closures.')
    }
    return result({ ...envelope, etag, data })
  } catch {
    return failure('snapshot_unavailable', 'Published closure data is temporarily unavailable. Retry the same query.')
  }
}

export function createPlannerMcpServer(readEvents: ReadEvents) {
  const server = new McpServer({ name: 'map-planner', version: '0.1.0' })
  const annotations = { readOnlyHint: true, openWorldHint: false }
  server.registerTool('list_regions', {
    title: 'List planning regions',
    description: 'Read regional time zones, street reference coverage and attribution in the synthetic MCP fixture.',
    inputSchema: z.strictObject({}),
    outputSchema: regionsOutput,
    annotations,
  }, () => result({ ...envelope, regions: regionCoverage }))
  server.registerTool('get_published_closures', {
    title: 'Read published closures',
    description: 'Read a synthetic published closure snapshot by date or bounded range, with optional GeoJSON geometry.',
    inputSchema: publishedClosuresInput,
    outputSchema: snapshotOutput,
    annotations,
  }, input => publishedClosuresResult(input, readEvents))
  server.registerTool('get_published_plan', {
    title: 'Read a published plan',
    description: 'Read reviewed items for one plan in the synthetic MCP fixture, including vendor locations when shared.',
    inputSchema: z.strictObject({ eventId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/) }),
    outputSchema: wireEnvelope.extend({ etag: z.string(), data: publishedPlanSchema }),
    annotations,
  }, async ({ eventId }) => {
    try {
      const event = (await readEvents()).find(item => item.id === eventId)
      const data = event && publishedPlan(event)
      if (!data) return failure('not_published', 'This plan has no reviewed publication.')
      const { content, etag } = encodeClosureSnapshot(data)
      if (new TextEncoder().encode(content).length > maxSnapshotBytes) {
        return failure('snapshot_too_large', 'The plan snapshot exceeds 128 KiB.')
      }
      return result({ ...envelope, etag, data })
    } catch {
      return failure('snapshot_unavailable', 'Published plan data is temporarily unavailable. Retry the same query.')
    }
  })
  return server
}
