import { normalize } from '../lib/text'
import type { CustomAirport, Dataset, Flight, Person, Place, SavedLine, SyncRecord, Trip, VehicleType, VehicleUnit } from './types'

/** Last-writer-wins merge by id. On equal timestamps a tombstone wins so deletions are never lost. */
export function mergeLww<T extends SyncRecord>(a: T[], b: T[]): T[] {
  const byId = new Map<string, T>()
  for (const r of a) byId.set(r.id, r)
  for (const r of b) {
    const cur = byId.get(r.id)
    if (!cur || r.updatedAt > cur.updatedAt || (r.updatedAt === cur.updatedAt && r.deleted && !cur.deleted)) {
      byId.set(r.id, r)
    }
  }
  return [...byId.values()]
}

export function mergeDatasets(a: Dataset, b: Dataset): Dataset {
  return {
    trips: mergeLww(a.trips, b.trips),
    vehicleTypes: mergeLww(a.vehicleTypes, b.vehicleTypes),
    vehicleUnits: mergeLww(a.vehicleUnits, b.vehicleUnits),
    people: mergeLww(a.people, b.people),
    flights: mergeLww(a.flights ?? [], b.flights ?? []),
    airports: mergeLww(a.airports ?? [], b.airports ?? []),
    lines: mergeLww(a.lines ?? [], b.lines ?? []),
    places: mergeLww(a.places ?? [], b.places ?? []),
  }
}

export const typeKey = (t: Pick<VehicleType, 'mode' | 'subtype' | 'manufacturer' | 'model' | 'bodyType'>) =>
  [t.mode, t.subtype, normalize(t.manufacturer), normalize(t.model), normalize(t.bodyType ?? '')].join('|')
export const unitKey = (u: Pick<VehicleUnit, 'vehicleTypeId' | 'licence'>) =>
  `${u.vehicleTypeId}|${normalize(u.licence).replace(/[\s-]/g, '')}`
export const personKey = (p: Pick<Person, 'name'>) => normalize(p.name)
export const airportKey = (a: Pick<CustomAirport, 'code'>) => normalize(a.code)
/** Same identity rule as `sameLine`: case ignored, accents and spacing count. */
export const lineKey = (l: Pick<SavedLine, 'mode' | 'subtype' | 'city' | 'company' | 'line'> & { lineType?: string }) =>
  JSON.stringify(
    (l.mode === 'city' ? [l.mode, l.subtype, l.city, l.line] : [l.mode, l.subtype, l.company, l.lineType ?? '', l.line]).map((s) => s.toLowerCase()),
  )

const older = (a: SyncRecord, b: SyncRecord) =>
  a.createdAt !== b.createdAt ? a.createdAt < b.createdAt : a.id < b.id

/**
 * Collapses records with the same natural key into the oldest one and returns the losers' id mapping.
 * The choice is deterministic so two devices deduplicating the same data agree.
 */
function collapse<T extends SyncRecord>(
  records: T[],
  key: (r: T) => string,
  now: number,
  changed: Map<string, T>,
): Map<string, string> {
  const keep = new Map<string, T>()
  for (const r of records) {
    if (r.deleted) continue
    const k = key(r)
    const cur = keep.get(k)
    if (!cur || older(r, cur)) keep.set(k, r)
  }
  const remap = new Map<string, string>()
  for (const r of records) {
    const winner = keep.get(key(r))
    if (!winner || winner.id === r.id) continue
    // Earlier merge losers stay mapped so trips synced later with their id are relinked too.
    remap.set(r.id, winner.id)
    if (!r.deleted) changed.set(r.id, { ...r, deleted: true, updatedAt: now })
  }
  return remap
}

export interface DedupeResult {
  dataset: Dataset
  changed: {
    trips: Trip[]
    vehicleTypes: VehicleType[]
    vehicleUnits: VehicleUnit[]
    people: Person[]
    flights: Flight[]
    airports: CustomAirport[]
    lines: SavedLine[]
    places: Place[]
  }
}

/** Merges duplicate people, vehicle types, licences, custom airports and saved lines (e.g. created offline on two devices) and relinks trips and flights. */
export function dedupe(ds: Dataset, now = Date.now()): DedupeResult {
  const people = new Map<string, Person>()
  const personMap = collapse(ds.people, personKey, now, people)

  const types = new Map<string, VehicleType>()
  const typeMap = collapse(ds.vehicleTypes, typeKey, now, types)

  const units = new Map<string, VehicleUnit>()
  const relinkedUnits = ds.vehicleUnits.map((u) => {
    const target = typeMap.get(u.vehicleTypeId)
    if (!target || u.deleted) return u
    const nu = { ...u, vehicleTypeId: target, updatedAt: now }
    units.set(u.id, nu)
    return nu
  })
  const unitMap = collapse(relinkedUnits, unitKey, now, units)

  const airports = new Map<string, CustomAirport>()
  collapse(ds.airports ?? [], airportKey, now, airports)

  const lines = new Map<string, SavedLine>()
  collapse(ds.lines ?? [], lineKey, now, lines)

  const relinkPeople = (ids: string[]) => [...new Set(ids.map((id) => personMap.get(id) ?? id))]
  const flights = new Map<string, Flight>()
  for (const f of ds.flights ?? []) {
    if (f.deleted) continue
    let next = f
    const unit = f.vehicleUnitId ? unitMap.get(f.vehicleUnitId) : undefined
    if (unit) next = { ...next, vehicleUnitId: unit }
    if (f.companionIds.some((id) => personMap.has(id))) next = { ...next, companionIds: relinkPeople(f.companionIds) }
    if (next !== f) flights.set(f.id, next)
  }

  const trips = new Map<string, Trip>()
  for (const t of ds.trips) {
    if (t.deleted) continue
    let next = t
    const unit = t.vehicleUnitId ? unitMap.get(t.vehicleUnitId) : undefined
    if (unit) next = { ...next, vehicleUnitId: unit }
    if (next.mode === 'car' && next.driverId && personMap.has(next.driverId)) {
      next = { ...next, driverId: personMap.get(next.driverId)! }
    }
    if (t.companionIds.some((id) => personMap.has(id))) {
      next = { ...next, companionIds: relinkPeople(t.companionIds) }
    }
    // Relinking is deterministic on every device, so it keeps updatedAt and never beats a real edit.
    if (next !== t) trips.set(t.id, next)
  }

  const apply = <T extends SyncRecord>(list: T[], ch: Map<string, T>) => list.map((r) => ch.get(r.id) ?? r)
  return {
    dataset: {
      trips: apply(ds.trips, trips),
      vehicleTypes: apply(ds.vehicleTypes, types),
      vehicleUnits: apply(ds.vehicleUnits, units),
      people: apply(ds.people, people),
      flights: apply(ds.flights ?? [], flights),
      airports: apply(ds.airports ?? [], airports),
      lines: apply(ds.lines ?? [], lines),
      places: ds.places ?? [],
    },
    changed: {
      trips: [...trips.values()],
      vehicleTypes: [...types.values()],
      vehicleUnits: [...units.values()],
      people: [...people.values()],
      flights: [...flights.values()],
      airports: [...airports.values()],
      lines: [...lines.values()],
      places: [],
    },
  }
}
