import { normalize } from '../lib/text'
import { lineDistance, lineRoutes, sameText, tripLine } from '../lib/lines'
import { linkStops, stopMap, stopText, tidyStops } from '../lib/stops'
import { missingCategories } from '../lib/categories'
import type { Category, CustomAirport, Dataset, ExtraField, Flight, Person, Place, SavedLine, StopGroup, SyncRecord, TransitTrip, Trip, VehicleType, VehicleUnit } from './types'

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
    stops: mergeLww(a.stops ?? [], b.stops ?? []),
    categories: mergeLww(a.categories ?? [], b.categories ?? []),
    fields: mergeLww(a.fields ?? [], b.fields ?? []),
  }
}

export const typeKey = (t: Pick<VehicleType, 'pool' | 'manufacturer' | 'model' | 'bodyType'>) =>
  [t.pool, normalize(t.manufacturer), normalize(t.model), normalize(t.bodyType ?? '')].join('|')
export const unitKey = (u: Pick<VehicleUnit, 'vehicleTypeId' | 'licence'>) =>
  `${u.vehicleTypeId}|${normalize(u.licence).replace(/[\s-]/g, '')}`
export const personKey = (p: Pick<Person, 'name'>) => normalize(p.name)
export const airportKey = (a: Pick<CustomAirport, 'code'>) => normalize(a.code)
/** Same identity rule as `sameLine`: case ignored, accents and spacing count. */
export const lineKey = (l: Pick<SavedLine, 'categoryId' | 'city' | 'company' | 'line'>) =>
  JSON.stringify([l.categoryId, l.city, l.company, l.line].map((s) => s.toLowerCase()))
/** Built-ins keep their id as key until renamed, so a renamed one can still merge with a copy made elsewhere. */
export const categoryKey = (c: Pick<Category, 'id' | 'name' | 'pool' | 'level'>) => (c.name ? `${c.pool}|${c.level}|${normalize(c.name)}` : c.id)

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
    stops: StopGroup[]
    categories: Category[]
    fields: ExtraField[]
  }
}

/**
 * A trip follows its line when that was merged into another, and is linked to the saved line it matches when it has none (or its line is gone).
 * Trips from 0.31.1 and earlier: a distance equal to the line's becomes automatic, any other is kept as typed.
 */
function linkLine(t: TransitTrip, lines: SavedLine[], lineMap: Map<string, string>, groups: Map<string, StopGroup>): TransitTrip {
  const moved = t.lineId ? lineMap.get(t.lineId) : undefined
  const at = moved ? { ...t, lineId: moved } : t
  const line = tripLine(lines, at)
  let next = (line?.id ?? null) === (t.lineId ?? null) ? t : { ...t, lineId: line?.id ?? null }
  // A trip synced after its line was edited takes the line's details; a number the line no longer has becomes its only one.
  if (line) {
    const routes = lineRoutes(line)
    const number = routes.length === 1 && !sameText(routes[0].line, t.line) ? routes[0].line : t.line
    if (line.categoryId !== t.categoryId || line.city !== t.city || line.company !== t.company || number !== t.line)
      next = { ...next, categoryId: line.categoryId, city: line.city, company: line.company, line: number }
  }
  if (t.kmManual === undefined) {
    const km = line ? lineDistance(line, stopText(groups, t.from ?? '', t.fromStop), stopText(groups, t.to ?? '', t.toStop)) : null
    next = t.distanceKm != null && t.distanceKm !== km ? { ...next, kmManual: true } : { ...next, kmManual: false, distanceKm: null }
  }
  return next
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

  const categories = new Map<string, Category>(missingCategories(ds.categories ?? []).map((c) => [c.id, c]))
  const allCategories = [...(ds.categories ?? []), ...categories.values()]
  const categoryMap = collapse(allCategories, categoryKey, now, categories)
  // A category merged away on another device: its records follow it, also when they sync later.
  const byId = new Map(allCategories.map((c) => [c.id, c]))
  for (const c of allCategories) {
    let to = c.deleted ? c.mergedInto : undefined
    for (let i = 0; to && i < 10 && byId.get(to)?.deleted && byId.get(to)?.mergedInto; i++) to = byId.get(to)!.mergedInto
    if (to && to !== c.id) categoryMap.set(c.id, categoryMap.get(to) ?? to)
  }
  const relinkCategory = <T extends { categoryId: string }>(r: T): T =>
    categoryMap.has(r.categoryId) ? { ...r, categoryId: categoryMap.get(r.categoryId)! } : r

  const lines = new Map<string, SavedLine>()
  for (const l of ds.lines ?? []) if (!l.deleted && categoryMap.has(l.categoryId)) lines.set(l.id, relinkCategory(l))
  const lineMap = collapse((ds.lines ?? []).map((l) => lines.get(l.id) ?? l), lineKey, now, lines)

  // Extra fields follow merged vehicle types, categories and lines.
  const fields = new Map<string, ExtraField>()
  const remapIds = (ids: string[], m: Map<string, string>) => {
    const next = [...new Set(ids.map((id) => m.get(id) ?? id))]
    return next.length !== ids.length || next.some((id, i) => id !== ids[i]) ? next : ids
  }
  for (const f of ds.fields ?? []) {
    if (f.deleted) continue
    const next = { ...f, vehicleTypeIds: remapIds(f.vehicleTypeIds, typeMap), categoryIds: remapIds(f.categoryIds, categoryMap), lineIds: remapIds(f.lineIds, lineMap) }
    if (next.vehicleTypeIds !== f.vehicleTypeIds || next.categoryIds !== f.categoryIds || next.lineIds !== f.lineIds) fields.set(f.id, next)
  }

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

  const liveLines = [...(ds.lines ?? []).map((l) => lines.get(l.id) ?? l)].filter((l) => !l.deleted)
  const groups = stopMap(ds.stops ?? [])
  const trips = new Map<string, Trip>()
  for (const t of ds.trips) {
    if (t.deleted) continue
    let next = t
    const unit = t.vehicleUnitId ? unitMap.get(t.vehicleUnitId) : undefined
    if (unit) next = { ...next, vehicleUnitId: unit }
    if (next.mode === 'transit' && categoryMap.has(next.categoryId)) next = relinkCategory(next)
    if (next.mode === 'transit') next = linkLine(next, liveLines, lineMap, groups)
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
  // City stops without a group are linked, also those of records synced from an older version.
  const mergedLines = apply(ds.lines ?? [], lines)
  const linked = linkStops({ trips: apply(ds.trips, trips), lines: mergedLines, stops: ds.stops ?? [] }, (t) => tripLine(mergedLines.filter((l) => !l.deleted), t))
  for (const t of linked.trips) trips.set(t.id, t)
  for (const l of linked.lines) lines.set(l.id, l)
  const stops = new Map(linked.stops.map((g) => [g.id, g]))
  const allStops = [...(ds.stops ?? [])]
  for (const g of linked.stops) if (!allStops.some((x) => x.id === g.id)) allStops.push(g)
  for (const g of tidyStops({ trips: apply(ds.trips, trips), lines: apply(ds.lines ?? [], lines), stops: apply(allStops, stops) }, now)) stops.set(g.id, g)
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
      stops: apply(allStops, stops),
      categories: apply(allCategories, categories),
      fields: apply(ds.fields ?? [], fields),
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
      stops: [...stops.values()],
      categories: [...categories.values()],
      fields: [...fields.values()],
    },
  }
}
