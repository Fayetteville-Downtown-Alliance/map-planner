import { geoJSON, publicEvents, type EventRecord, type PublicEvent } from '@map-planner/domain'

export function overlappingEvents(events: PublicEvent[], from: string, to: string): PublicEvent[] {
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

const UPCOMING_LIMIT = 6

// Next calendar date as YYYY-MM-DD, or null once past year 9999.
function nextDate(value: string): string | null {
  const cursor = new Date(value)
  cursor.setUTCDate(cursor.getUTCDate() + 1)
  if (cursor.getUTCFullYear() > 9999) return null
  return cursor.toISOString().slice(0, 10)
}

export function publicClosureOverview(events: EventRecord[], date: string) {
  const projected = publicEvents(events)
  const selected = overlappingEvents(projected, date, date)
  const dates = new Set<string>()
  const first = nextDate(date)
  if (first) {
    for (const event of projected) {
      for (const entry of event.entries) {
        const startDate = (entry.parkingStartsAt || entry.startsAt).slice(0, 10)
        // Only the first six dates from any entry can contribute to the global first six.
        let candidate: string | null = startDate > first ? startDate : first
        for (let count = 0; candidate && count < UPCOMING_LIMIT && `${candidate}T00:00` < entry.endsAt; count++) {
          dates.add(candidate)
          candidate = nextDate(candidate)
        }
      }
    }
  }
  const upcoming = [...dates]
    .sort()
    .slice(0, UPCOMING_LIMIT)
    .map(day => ({ date: day, events: overlappingEvents(projected, day, day) }))
  return { mode: 'synthetic' as const, date, events: selected, upcoming }
}

export function publicClosureRange(events: EventRecord[], from: string, to: string, format: 'json' | 'geojson') {
  const projected = publicEvents(events)
  if (format === 'geojson') {
    return { ...geoJSON(overlappingEvents(projected, from, to)), metadata: { from, to } }
  }
  return { mode: 'synthetic' as const, from, to, days: closureDayGroups(projected, from, to) }
}

// One group per calendar date from `from` through `to`, inclusive.
export function closureDayGroups(projected: PublicEvent[], from: string, to: string) {
  const lastDay = Date.parse(to)
  const days: { date: string; events: PublicEvent[] }[] = []
  for (const cursor = new Date(from); cursor.getTime() <= lastDay; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const date = cursor.toISOString().slice(0, 10)
    days.push({ date, events: overlappingEvents(projected, date, date) })
  }
  return days
}
