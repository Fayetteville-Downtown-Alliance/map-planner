import { geoJSON, publicEvents, type EventRecord, type PublicEvent } from '@map-planner/domain'

function overlappingEvents(events: PublicEvent[], from: string, to: string): PublicEvent[] {
  const start = `${from}T00:00`
  // Published wall clocks are fixed-width and already validated in each event's zone.
  // Compare the start date to the inclusive last day and exclude ends at midnight on the first day.
  return events.flatMap(event => {
    const entries = event.entries.filter(entry => {
      const earliest = entry.parkingStartsAt || entry.startsAt
      return earliest.slice(0, 10) <= to && entry.endsAt > start
    })
    return entries.length ? [{ ...event, entries }] : []
  })
}

export function publicClosureRange(events: EventRecord[], from: string, to: string, format: 'json' | 'geojson') {
  const projected = publicEvents(events)
  if (format === 'geojson') {
    return { ...geoJSON(overlappingEvents(projected, from, to)), metadata: { from, to } }
  }
  const lastDay = Date.parse(to)
  const days: { date: string; events: PublicEvent[] }[] = []
  for (const cursor = new Date(from); cursor.getTime() <= lastDay; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const date = cursor.toISOString().slice(0, 10)
    days.push({ date, events: overlappingEvents(projected, date, date) })
  }
  return { mode: 'synthetic' as const, from, to, days }
}
