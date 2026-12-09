/**
 * Synthetic "Nearby" fixtures. Every name, address and number here is invented; never copy real City or County rows.
 * Points sit around the Arts Council lot (lon -78.8815, lat 35.0530). The fetcher ignores `where` and geometry,
 * because lookupNearby filters by distance itself; it deliberately returns non-allowlisted fields marked
 * PRIVATE-FIXTURE so tests can prove they never leak.
 */
export const nearbyFixtureCenter = { lon: -78.8815, lat: 35.053 } as const
const mPerDegLat = 111_195, mPerDegLon = 111_195 * Math.cos(35.053 * Math.PI / 180)
/** A point `east` and `north` metres from the fixture centre. */
const at = (east: number, north: number) => ({ x: +(nearbyFixtureCenter.lon + east / mPerDegLon).toFixed(7), y: +(nearbyFixtureCenter.lat + north / mPerDegLat).toFixed(7) })
const ms = (day: string) => Date.parse(`${day}T05:00:00Z`)
const privateFields = { ASSIGNED_TO: 'PRIVATE-FIXTURE inspector', DESCRIPTION: 'PRIVATE-FIXTURE description' }

const trcFeatures = [
  { attributes: { OBJECTID: 1, USER_Case__: 'TRC-SYN-01', USER_Name_of_Development: 'Synthetic Hay Street Lofts', USER_Location: '210 Synthetic Hay St',
    USER_Use: 'Residential', USER_Type_of_Review: 'Prelim', USER_Units: 12, USER_TRC_Date: ms('2026-12-02'), USER_Status: '',
    USER_Engineer: 'PRIVATE-FIXTURE engineer', USER_PIN: 'PRIVATE-FIXTURE pin' }, geometry: at(0, 80) },
  { attributes: { OBJECTID: 2, USER_Case__: 'TRC-SYN-02', USER_Name_of_Development: 'Synthetic Maxwell Plaza', USER_Location: '120 Synthetic Maxwell St',
    USER_Use: 'Commercial', USER_Type_of_Review: 'Pre-App', USER_Units: null, USER_TRC_Date: ms('2026-11-18'), USER_Status: null,
    USER_Engineer: 'PRIVATE-FIXTURE engineer', USER_PIN: 'PRIVATE-FIXTURE pin' }, geometry: at(250, 0) },
  { attributes: { OBJECTID: 3, USER_Case__: 'TRC-SYN-99', USER_Name_of_Development: 'Synthetic Far Field', USER_Location: '900 Synthetic Far Rd',
    USER_Use: 'Commercial', USER_Type_of_Review: 'Courtesy Review', USER_Units: null, USER_TRC_Date: ms('2026-10-07'), USER_Status: '',
    USER_Engineer: 'PRIVATE-FIXTURE engineer', USER_PIN: 'PRIVATE-FIXTURE pin' }, geometry: at(0, 5_000) },
]
const permit = (OBJECTID: number, PERMITNUMBER: string, TYPE: string, WORK_CLASS: string, FULLADD: string, APPLYDATE: number, STATUS: string, geometry: { x: number; y: number }) =>
  ({ attributes: { OBJECTID, PERMITNUMBER, STATUS, TYPE, WORK_CLASS, JURISDICTION: 'SYNTHETIC CITY', FULLADD, APPLYDATE, ISSUEDATE: null, ...privateFields }, geometry })
const permitFeatures = [
  permit(11, 'FIRE-SYN-0001', 'Fire', 'Special Event/Exhibit/Trade Show', '301 Synthetic Hay St', ms('2026-08-20'), 'Scheduled', at(-30, 0)),
  permit(12, 'FIRE-SYN-0002', 'Fire', 'Temporary Membrane Structures/Tents', '301 Synthetic Hay St', ms('2026-08-21'), 'Issued', at(0, -120)),
  permit(13, 'TMPOWER-SYN-0003', 'Temporary Power', 'Temporary Power - Commercial', '301 Synthetic Hay St', ms('2026-08-25'), 'Submitted', at(150, 0)),
  permit(14, 'BDCOM-SYN-0004', 'Building (Commercial)', 'Renovation', '250 Synthetic Person St', ms('2026-07-10'), 'Issued', at(0, -400)),
  permit(15, 'BDCOM-SYN-0005', 'Building (Commercial)', 'Addition', '118 Synthetic Donaldson St', Date.UTC(3021, 2, 30), 'In Review', at(-200, 0)),
  permit(16, 'SEPTIC-SYN-0006', 'Septic (Residential)', 'New System', '44 Synthetic Rural Rd', ms('2026-08-01'), 'Issued', at(60, 0)),
]

/** Answers `<url>/query` for the two given layer URLs: statistics when `outStatistics` is present, features otherwise. */
export function syntheticNearbyFetcher(urls: { trc: string; permits: string }): typeof fetch {
  return async input => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(raw)
    const layer = `${url.origin}${url.pathname.replace(/\/query$/, '')}`
    const trc = layer === urls.trc
    if ((!trc && layer !== urls.permits) || !url.pathname.endsWith('/query')) return Response.json({ error: { code: 404, message: 'Not found' } }, { status: 404 })
    if (url.searchParams.has('outStatistics')) {
      // TRC is current (three days ago, computed at request time); the County permits stop at 2026-09-07, so they are stale.
      const newest = trc ? Date.now() - 3 * 86_400_000 : ms('2026-09-07')
      return Response.json({ features: [{ attributes: { newest } }] })
    }
    return Response.json({ spatialReference: { wkid: 4326 }, features: trc ? trcFeatures : permitFeatures })
  }
}
