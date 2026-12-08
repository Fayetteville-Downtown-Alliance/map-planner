import type { FeatureCollection } from 'geojson'
import type { Region, Restriction, Road, SiteFeature, VendorPlacement } from '@map-planner/domain'
export type Handles = [number[], number[]] | null
export type LimitPoints = [from: [number, number] | undefined, to: [number, number] | undefined]
export type MapPlan = {
  entries: Pick<Restriction, 'id' | 'status' | 'geometry'>[]
  placements?: Pick<VendorPlacement, 'id' | 'geometry' | 'label'>[]
  /** Private draft site layout, drawn as polygons under the plan items. */
  site?: { type: 'FeatureCollection'; features: SiteFeature[] }
  siteSelectionId?: string
}
export type MapSnapshot = { plan: MapPlan; handles: Handles; selectionId: string; focusId: string; referenceRoads?: Road[]; streetGuide?: Road; limitPoints?: LimitPoints }
export type MapAdapter = { update(snapshot: MapSnapshot): void; dispose(): void }
export type MapOptions = { container: HTMLElement; region: Region; fitRestrictions?: boolean; onReady(): void; onFailure(): void; onHandles(points: NonNullable<Handles>): void; onPlacePosition?(point: [number, number]): void; onPickPosition?(point: [number, number], toleranceMetres: number): void }
export const restrictions = (plan: MapPlan): FeatureCollection => ({ type: 'FeatureCollection', features: plan.entries.filter(e => e.status !== 'cancelled' && e.geometry).map(e => ({ type: 'Feature', id: e.id, geometry: e.geometry!, properties: {} })) })
export const vendorFeatures = (plan: MapPlan): FeatureCollection => ({
  type: 'FeatureCollection',
  features: (plan.placements ?? []).flatMap(item => item.geometry
    ? [{ type: 'Feature' as const, id: item.id, geometry: item.geometry, properties: { label: item.label } }] : []),
})
export const siteFeatures = (plan: MapPlan): FeatureCollection => (plan.site as FeatureCollection | undefined) ?? { type: 'FeatureCollection', features: [] }
/** Fill and outline per site item kind; zones are translucent so the streets stay readable underneath. */
export const siteColors: Record<string, [fill: string, stroke: string]> = {
  boundary: ['rgba(95,113,120,0.10)', '#5f7178'], tent: ['rgba(242,217,166,0.95)', '#8a5a1c'], table: ['#ffffff', '#8a5a1c'],
  'food-truck': ['rgba(213,235,240,0.95)', '#1f6f86'], 'trash-can': ['#1f2d33', '#1f2d33'], seating: ['rgba(94,84,145,0.18)', '#5e5491'],
  generator: ['#fff3c4', '#8a6d00'], extinguisher: ['#c7342a', '#c7342a'], dumpster: ['rgba(180,55,44,0.25)', '#b4372c'],
  'keep-clear': ['rgba(180,55,44,0.12)', '#b4372c'], entrance: ['rgba(31,111,134,0.25)', '#1f6f86'], obstacle: ['rgba(63,122,77,0.25)', '#3f7a4d'],
  building: ['rgba(120,135,140,0.25)', '#5f7178'], street: ['rgba(0,0,0,0)', 'rgba(0,0,0,0)'], activity: ['rgba(26,110,120,0.15)', '#1a6e78'],
  restroom: ['#ffffff', '#1a6e78'],
}
export const referenceFeatures = (roads: Road[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features: roads.map(road => ({ type: 'Feature', id: road.id, geometry: road.geometry, properties: road.streetName ? { streetName: road.streetName } : {} })),
})
