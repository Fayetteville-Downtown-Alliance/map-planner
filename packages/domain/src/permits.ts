import type { Plan } from './index'
import type { NearbyItem, NearbyPermitClass } from './nearby'
import { reviewSiteLayout } from './site-layout'

/**
 * A permit checklist for Fayetteville-area events, derived from the plan. Each item names the office, the reason drawn
 * from the plan, and only requirements an official page states (sources below, read 2026-12-09). Where no public page
 * states a rule, the item says to ask the office instead of guessing. The fire official and the City decide permits.
 */
export type PermitSource = { label: string; url: string }
export type PermitCheck = {
  id: 'city-special-event' | 'street-restrictions' | 'fire-event' | 'tents' | 'crowd-managers' | 'food' | 'generators'
  title: string
  office: string
  /** Why this event needs it, from the plan. */
  reason: string
  /** What the office's own pages state, with fees where listed. */
  detail: string
  /** The last day to apply when a source states a lead time (YYYY-MM-DD). */
  applyBy?: string
  /** True when today is after `applyBy`. */
  late?: boolean
  /** County permit classes that would show this permit on file. */
  lookup?: NearbyPermitClass[]
  sources: PermitSource[]
}

const feeSchedule: PermitSource = { label: 'City of Fayetteville FY26 fee schedule', url: 'https://www.fayettevillenc.gov/files/sharedassets/main/v/1/development-services/documents/guidance-documents/fee-schedule-fy26.pdf' }
const fireMarshal: PermitSource = { label: 'Fayetteville Fire Marshal’s Office', url: 'https://www.fayettevillenc.gov/City-Departments/Fire-Department/Fire-Marshals-Office' }
const portalGuide: PermitSource = { label: 'City E-Development portal guide', url: 'https://www.fayettevillenc.gov/files/sharedassets/main/v/1/development-services/documents/guidance-documents/idt-portal-permit-submittal-guide.pdf' }
const foodEstablishments: PermitSource = { label: 'Cumberland County Environmental Health, food establishments', url: 'https://www.cumberlandcountync.gov/departments/public-health-group/public-health/environmental/food-establishments' }
const eventOrganizer: PermitSource = { label: 'County event organizer application', url: 'https://www.cumberlandcountync.gov/docs/default-source/health-documents/environmental-health/food-and-lodging/event-organizer-application_-8-25-25-fillable.pdf' }
const temporaryPower: PermitSource = { label: 'City request for temporary power', url: 'https://www.fayettevillenc.gov/files/sharedassets/main/v/1/development-services/documents/permits/temporary-power-permit-fy2.pdf' }

/** County permits count as possibly on file when they are this close to the event and applied in this window before it. */
export const permitMatchRadiusM = 150
export const permitMatchDays = 180

const addDays = (day: string, days: number) => {
  const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10)
}
const deadline = (eventDate: string, today: string, daysBefore: number) => {
  const applyBy = addDays(eventDate, -daysBefore)
  return { applyBy, ...(today > applyBy ? { late: true } : {}) }
}
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function permitChecklist(plan: Plan, event: { date: string; today: string }): PermitCheck[] {
  const site = plan.version === 3 ? plan.siteLayout : undefined
  const items = site?.items ?? []
  const restrictions = plan.entries.filter(entry => entry.status !== 'cancelled')
  const checks: PermitCheck[] = [{
    id: 'city-special-event', title: 'City special event permit', office: 'City of Fayetteville',
    reason: 'A public event in Fayetteville.',
    detail: 'The City lists special event permits for the core downtown area and other City venues (Parks, Recreation and Maintenance, priced by attendance), and a temporary use or special event permit for private property (Development Services, applied for through the E-Development portal). Requests less than 30 days before the event pay an expedited fee. Ask which one applies to this site.',
    ...deadline(event.date, event.today, 30), sources: [feeSchedule, portalGuide],
  }]
  if (restrictions.length) {
    const closures = restrictions.filter(entry => entry.impact !== 'parking').length, parking = restrictions.length - closures
    checks.push({
      id: 'street-restrictions', title: 'Street closures and parking restrictions', office: 'City of Fayetteville',
      reason: `The street plan maps ${[closures ? count(closures, 'closure') : '', parking ? count(parking, 'parking restriction') : ''].filter(Boolean).join(' and ')}.`,
      detail: 'No public City page describes how event street closures are approved. Include the mapped restrictions with the special event application and ask Development Services, (910) 433-1701, how they are reviewed.',
      sources: [feeSchedule],
    })
  }
  checks.push({
    id: 'fire-event', title: 'Fire Marshal special event permit', office: 'Fayetteville Fire Marshal’s Office, (910) 433-1730',
    reason: 'An outdoor gathering with vendors or activities.',
    detail: 'The City’s fire-code permits include an outdoor assembly event permit ($75) and exhibits and trade shows ($75); event coverage by fire personnel is charged at cost. Ask Fire Prevention which permits this event needs.',
    lookup: ['special-event'], sources: [fireMarshal, feeSchedule],
  })
  if (site) {
    const tentFindings = reviewSiteLayout(site).findings.filter(f => f.code === 'tent-permit' || f.code === 'tent-group-area')
    const tents = items.filter(item => item.kind === 'tent').length
    if (tentFindings.length) checks.push({
      id: 'tents', title: 'Tent permit', office: 'Fayetteville Fire Marshal’s Office, (910) 433-1730',
      reason: `The site layout has ${count(tents, 'tent')}, and its spacing checks call for a tent permit.`,
      detail: 'The City’s fee for temporary membrane structures and tents is $50 per tent or structure.',
      lookup: ['tents'], sources: [feeSchedule],
    })
  }
  checks.push({
    id: 'crowd-managers', title: 'Crowd managers', office: 'Fayetteville Fire Marshal’s Office, (910) 433-1730',
    reason: 'Applies if more than 1,000 people attend.',
    detail: 'The Fire Marshal requires one trained crowd manager for every 250 people.',
    sources: [fireMarshal],
  })
  const trucks = items.filter(item => item.kind === 'food-truck').length
  const cookingTents = items.filter(item => item.kind === 'tent' && item.cooking).length
  if (trucks || cookingTents) checks.push({
    id: 'food', title: 'Food vendors', office: 'Cumberland County Environmental Health',
    reason: `The site layout has ${[trucks ? count(trucks, 'food truck') : '', cookingTents ? count(cookingTents, 'cooking tent') : ''].filter(Boolean).join(' and ')}.`,
    detail: 'The event organizer application is due at least 30 days before the event. Each vendor selling potentially hazardous food needs a temporary food establishment permit, applied for at least 15 days before ($75 per event). Mobile food units need a County food service permit after plan review and must operate from an approved restaurant or commissary.',
    ...deadline(event.date, event.today, 30), sources: [eventOrganizer, foodEstablishments],
  })
  const generators = items.filter(item => item.kind === 'generator').length
  if (generators) checks.push({
    id: 'generators', title: 'Generators and temporary power', office: 'Fayetteville Fire Marshal’s Office and Development Services',
    reason: `The site layout has ${count(generators, 'generator')}.`,
    detail: 'No public City page says whether event generators need a permit. The City’s temporary power permit covers construction service meters. Ask Fire Prevention and Development Services.',
    sources: [temporaryPower],
  })
  return checks
}

/** County event permits that may be this check's permit: the right class, near the event and applied in the months before it. */
export function permitsOnFile(check: PermitCheck, items: NearbyItem[], eventDate: string): NearbyItem[] {
  if (!check.lookup) return []
  const from = addDays(eventDate, -permitMatchDays)
  return items.filter(item => item.kind === 'event-permit' && item.permitClass && check.lookup!.includes(item.permitClass)
    && item.distanceM <= permitMatchRadiusM && item.date !== null && item.date >= from && item.date <= eventDate)
    .sort((a, b) => a.distanceM - b.distanceM)
}
