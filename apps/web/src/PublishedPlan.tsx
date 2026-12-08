import { useEffect, useState } from 'react'
import { itemName, publishedPlanSchema, regions, siteLayoutGeoJSON, type publishedPlan } from '@map-planner/domain'
import { ApiError, read } from './api'
import { PlanMap } from './PlanMap'
import { vendorSideLabels } from './VendorLocations'
import { SitePlanView } from './SiteLayoutEditor'
import { vendorSpots } from './VendorRoster'

type Snapshot = NonNullable<ReturnType<typeof publishedPlan>>
const eventDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })
const restrictionImpacts = { full: 'Closed to traffic', lane: 'Lane restriction', parking: 'Parking only' }

export function PublishedPlan({ id }: { id: string | null }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [problem, setProblem] = useState('')
  const [retry, setRetry] = useState(0)
  const endpoint = id ? `/api/v1/public/sandbox/plans/${encodeURIComponent(id)}` : ''
  useEffect(() => {
    if (!endpoint) return
    const controller = new AbortController()
    setProblem('')
    void read<unknown>(endpoint, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setSnapshot(publishedPlanSchema.parse(data))
      })
      .catch(error => {
        if (!controller.signal.aborted) setProblem(error instanceof ApiError && error.status === 404
          ? 'This plan has no reviewed publication in your workspace.' : 'The reviewed plan could not be loaded.')
      })
    return () => controller.abort()
  }, [endpoint, retry])

  if (!snapshot) return <section className="page">
    <h1>Published plan</h1>
    {id && !problem ? <p role="status">Loading the reviewed plan…</p> : <>
      <p role="status">{problem || 'Choose a published event from your workspace.'}</p>
      {id && <button type="button" onClick={() => setRetry(value => value + 1)}>Retry published plan</button>}
    </>}
  </section>

  const schedule = new Intl.DateTimeFormat('en-US', {
    timeZone: snapshot.timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
  const region = regions.find(item => item.id === snapshot.regionId)
  const entries = snapshot.items.filter(item => item.kind === 'restriction')
  const placements = snapshot.items.filter(item => item.kind === 'vendor')
  const site = snapshot.siteLayout
  const siteMap = site?.anchor ? siteLayoutGeoJSON(site) : undefined
  const directory = site ? vendorSpots(site.items).filter(item => item.vendor) : []
  const facilities = site ? site.items.filter(item => item.kind === 'activity' || item.kind === 'restroom') : []
  return <section className="page published-plan">
    <p className="context">Reviewed practice plan</p>
    <h1>{snapshot.title}</h1>
    <p>{eventDate.format(new Date(snapshot.date))} · {region?.name} · Version {snapshot.publicationVersion}</p>
    {region && (snapshot.items.some(item => item.geometry) || siteMap) && <PlanMap region={region} plan={{ entries, placements, ...(siteMap ? { site: siteMap } : {}) }} engine="openlayers" purpose="publication" />}
    {site && <section className="published-site" aria-labelledby="published-site-heading">
      <h2 id="published-site-heading">Site layout: {site.name}</h2>
      <SitePlanView id={snapshot.id} layout={site} />
      {directory.length > 0 && <><h3>Vendors</h3>
        <ul className="review-list vendor-directory">{directory.map(item => <li key={item.id}><strong>{item.vendor}</strong><div>{itemName(item)}{item.placement === 'curb' ? ', at the curb' : ''}</div></li>)}</ul></>}
      {facilities.length > 0 && <><h3>Activities and restrooms</h3>
        <ul className="review-list">{facilities.map(item => <li key={item.id}>{itemName(item)}</li>)}</ul></>}
      {site.source && <p className="hint">{site.source}</p>}
    </section>}
    {snapshot.items.length > 0 && <h2>Plan items</h2>}
    {snapshot.items.length > 0 && <ul className="review-list">{snapshot.items.map(item => <li key={item.id}>
      <strong>{item.label}</strong>
      <div>{item.kind === 'vendor'
        ? ['Vendor location', item.location, vendorSideLabels[item.side], item.pinSource === 'approximate' ? 'Approximate pin' : item.geometry ? 'Map pin' : 'Written location'].filter(Boolean).join(' · ')
        : restrictionImpacts[item.impact]}</div>
      {item.startsAtUtc && item.endsAtUtc && <div>{schedule.formatRange(new Date(item.startsAtUtc), new Date(item.endsAtUtc))}</div>}
    </li>)}</ul>}
    <div className="actions"><a href={`/?event=${encodeURIComponent(snapshot.id)}`}>Back to planner</a><a href={endpoint}>View published JSON</a></div>
  </section>
}
