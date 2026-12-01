import { expect, test } from 'vitest'
import { fixtureEvents } from './fixtures'
import { publishedClosuresResult } from './tools'

test('MCP reports a read failure distinctly from an empty snapshot without exposing internal details', async () => {
  const empty = await publishedClosuresResult({ date: '2030-06-15' }, () => [])
  expect(empty).toMatchObject({ structuredContent: { data: { events: [] } } })
  const failed = await publishedClosuresResult({ date: '2030-06-15' }, () => {
    throw new Error('PRIVATE storage exception')
  })
  expect(failed).toHaveProperty('isError', true)
  expect(JSON.parse(failed.content[0].text)).toMatchObject({ code: 'snapshot_unavailable', requestId: expect.any(String) })
  expect(JSON.stringify(failed)).not.toContain('PRIVATE')
})

test('MCP rejects snapshots over its size limit', async () => {
  const [published] = fixtureEvents
  const records = Array.from({ length: 200 }, (_, index) => ({ ...published, id: `event-${index}` }))
  const result = await publishedClosuresResult({ date: '2030-06-15' }, () => records)
  expect(result).toHaveProperty('isError', true)
  expect(JSON.parse(result.content[0].text)).toMatchObject({ code: 'snapshot_too_large', requestId: expect.any(String) })
})
