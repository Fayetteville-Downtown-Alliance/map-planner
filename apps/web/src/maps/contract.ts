import type { FeatureCollection } from 'geojson'
import type { Region, Restriction, Road, VendorPlacement } from '@map-planner/domain'
export type Handles = [number[], number[]] | null
export type LimitPoints = [from: [number, number] | undefined, to: [number, number] | undefined]
export type MapPlan = {
  entries: Pick<Restriction, 'id' | 'status' | 'geometry'>[]
  placements?: Pick<VendorPlacement, 'id' | 'geometry' | 'label'>[]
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
export const referenceFeatures = (roads: Road[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features: roads.map(road => ({ type: 'Feature', id: road.id, geometry: road.geometry, properties: road.streetName ? { streetName: road.streetName } : {} })),
})
