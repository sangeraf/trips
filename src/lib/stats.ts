import { stopKey } from './stops'
import type { StopGroup } from '../db/types'
import { addressPlain } from './address'
import type { Dataset, Flight, Mode, Person, Trip, VehicleType, VehicleUnit } from '../db/types'
import { flightElapsed, routeOf } from './flights'
import i18n from 'i18next'
import { parseTime } from './duration'
import { normalize } from './text'

export interface Filter {
  from: string
  to: string
  mode: Mode | ''
}

export function filterTrips(trips: Trip[], f: Filter): Trip[] {
  return trips.filter(
    (t) => !t.deleted && (!f.mode || t.mode === f.mode) && (!f.from || t.date >= f.from) && (!f.to || t.date <= f.to),
  )
}

export interface Agg {
  key: string
  label: string
  count: number
  minutes: number
  /** Trips with a known duration: the base of the average. */
  timed: number
  km: number
  first: string
  last: string
}

export const emptyAgg = (key: string, label: string): Agg => ({ key, label, count: 0, minutes: 0, timed: 0, km: 0, first: '', last: '' })

/** Time spent: the actual duration of a long-distance trip when known, otherwise the (scheduled) duration. */
export const elapsedMin = (t: Trip) => (t.mode === 'long' ? (t.actualDurationMin ?? t.durationMin) : t.durationMin)

/** Minutes after midnight the trip started: departure, else arrival less the duration, else arrival; null without times. */
export function startMin(t: Trip): number | null {
  const dep = parseTime(t.departureTime) ?? (t.mode === 'long' ? parseTime(t.actualDeparture) : null)
  if (dep != null) return dep
  // The trip's date is its departure day, so an overnight trip started late the same day.
  const back = (arr: number, dur: number | null) => (((arr - (dur ?? 0)) % 1440) + 1440) % 1440
  const arr = parseTime(t.arrivalTime)
  if (arr != null) return back(arr, t.durationMin)
  const actual = t.mode === 'long' ? parseTime(t.actualArrival) : null
  return actual != null && t.mode === 'long' ? back(actual, t.actualDurationMin ?? t.durationMin) : null
}

/** Newest first. A trip without times sorts just after the trip logged before it on the same day. */
export function newestFirst(trips: Trip[]): Trip[] {
  const key = new Map<Trip, number>()
  const last = new Map<string, number>()
  for (const t of [...trips].sort((a, b) => a.createdAt - b.createdAt)) {
    const k = startMin(t) ?? last.get(t.date) ?? -1e6
    key.set(t, k)
    last.set(t.date, k)
  }
  return [...trips].sort((a, b) => b.date.localeCompare(a.date) || key.get(b)! - key.get(a)! || b.createdAt - a.createdAt)
}

/** Adds one trip or flight given its date, elapsed minutes and distance. */
export function addRaw(a: Agg, date: string, min: number | null, km: number) {
  a.count++
  a.minutes += min ?? 0
  if (min != null) a.timed++
  a.km += km
  if (!a.first || date < a.first) a.first = date
  if (!a.last || date > a.last) a.last = date
}

function add(a: Agg, t: Trip) {
  addRaw(a, t.date, elapsedMin(t), t.mode === 'city' ? 0 : (t.distanceKm ?? 0))
}

export const addFlight = (a: Agg, f: Flight) => addRaw(a, f.date, flightElapsed(f), f.distanceKm ?? 0)

/** Aggregates flights by zero or more keys each, sorted by count. */
export function groupFlights(flights: Flight[], keys: (f: Flight) => { key: string; label: string }[] | null): Agg[] {
  const m = new Map<string, Agg>()
  for (const f of flights) {
    for (const k of keys(f) ?? []) {
      if (!k.key) continue
      const a = m.get(k.key) ?? emptyAgg(k.key, k.label)
      addFlight(a, f)
      m.set(k.key, a)
    }
  }
  return [...m.values()].sort((a, b) => b.count - a.count || b.minutes - a.minutes || a.label.localeCompare(b.label))
}

export const flightRouteKey = (f: Flight) => (f.from || f.to ? one(routeOf(f)) : null)
export const airlineKey = (f: Flight) => (f.airline ? one(normalize(f.airline), f.airline) : null)

export function summarize(trips: Trip[]): Agg {
  const a = emptyAgg('all', '')
  for (const t of trips) add(a, t)
  return a
}

/** Aggregates trips by one or more keys per trip, sorted by trip count. */
export function groupBy(trips: Trip[], keys: (t: Trip) => { key: string; label: string }[] | null): Agg[] {
  const m = new Map<string, Agg>()
  for (const t of trips) {
    for (const k of keys(t) ?? []) {
      if (!k.key) continue
      const a = m.get(k.key) ?? emptyAgg(k.key, k.label)
      add(a, t)
      m.set(k.key, a)
    }
  }
  return [...m.values()].sort((a, b) => b.count - a.count || b.minutes - a.minutes || a.label.localeCompare(b.label))
}

export const one = (key: string, label = key) => [{ key, label }]

export const subtypeOf = (t: Trip) => (t.mode === 'car' ? t.carType : t.mode === 'city' ? t.transitType : t.longType)

export function lineKey(t: Trip) {
  if (t.mode === 'long') {
    const name = t.lineName ?? ''
    if (!t.company && !t.lineType && !name) return null
    const label = [t.company, t.lineType, name].filter(Boolean).join(' ')
    return one(`long|${t.longType}|${normalize(t.company)}|${normalize(t.lineType)}|${normalize(name)}`, label)
  }
  if (t.mode !== 'city' || !t.line) return null
  return one(`${t.city.toLowerCase()}|${t.transitType}|${t.line.toLowerCase()}`, t.line)
}

export interface DelayStats {
  count: number
  avg: number
  onTime: number
  max: number
  byLine: { key: string; label: string; count: number; avg: number }[]
}

/** Up to this many minutes late still counts as on time (the usual railway threshold). */
export const ON_TIME_MIN = 5

export function delayStats(trips: Trip[], label: (t: Trip) => string): DelayStats {
  const timed = trips.filter((t) => t.mode === 'long' && t.delayMin != null) as (Trip & { delayMin: number })[]
  const lines = new Map<string, { key: string; label: string; count: number; sum: number }>()
  for (const t of timed) {
    const k = lineKey(t)?.[0]
    if (!k) continue
    const g = lines.get(k.key) ?? { key: k.key, label: label(t), count: 0, sum: 0 }
    g.count++
    g.sum += t.delayMin
    lines.set(k.key, g)
  }
  const sum = timed.reduce((n, t) => n + t.delayMin, 0)
  return {
    count: timed.length,
    avg: timed.length ? sum / timed.length : 0,
    onTime: timed.filter((t) => t.delayMin <= ON_TIME_MIN).length,
    max: Math.max(0, ...timed.map((t) => t.delayMin)),
    byLine: [...lines.values()].map((g) => ({ ...g, avg: g.sum / g.count })).sort((a, b) => b.avg - a.avg || b.count - a.count),
  }
}

const NO_STOPS = new Map<string, StopGroup>()

/** Trip ends as statistics keys: city stops by their group, under its main name. */
function tripEnds(t: Trip, groups: Map<string, StopGroup>) {
  if (t.mode === 'car') return [addressPlain(t.start), addressPlain(t.end)].map((x) => ({ key: x.toLowerCase(), label: x }))
  if (t.mode === 'long') return [t.from, t.to].map((x) => ({ key: x.toLowerCase(), label: x }))
  return [stopKey(groups, t.from, t.fromStop), stopKey(groups, t.to, t.toStop)]
}

export function routeKey(t: Trip, groups = NO_STOPS) {
  const [a, b] = tripEnds(t, groups)
  if (!a.label && !b.label) return null
  return one(`${t.mode}|${a.key}|${b.key}`, `${a.label || '?'} → ${b.label || '?'}`)
}

export function placeKeys(t: Trip, groups = NO_STOPS) {
  return tripEnds(t, groups)
    .filter((p) => p.label)
    .map((p) => ({ key: `${t.mode}|${p.key}`, label: p.label }))
}

export function byMonth(trips: Trip[]): Agg[] {
  return groupBy(trips, (t) => one(t.date.slice(0, 7))).sort((a, b) => a.key.localeCompare(b.key))
}

/** Seven aggregates, Monday first (key '0') to Sunday ('6'), including empty days. */
export function byWeekday(trips: Trip[]): Agg[] {
  const days = Array.from({ length: 7 }, (_, i) => emptyAgg(String(i), ''))
  for (const t of trips) {
    const day = days[(new Date(`${t.date}T12:00:00`).getDay() + 6) % 7]
    if (day) add(day, t)
  }
  return days
}

export interface PersonStats extends Agg {
  person: Person
  perMode: Record<Mode, number>
  driven: number
  /** Car trips (as driver or passenger) and flights are counted separately and never added to the trip totals. */
  cars: Agg
  flights: Agg
}

export function peopleStats(trips: Trip[], people: Person[], flights: Flight[] = []): PersonStats[] {
  const byId = new Map<string, PersonStats>()
  for (const p of people) {
    if (p.deleted) continue
    byId.set(p.id, {
      ...emptyAgg(p.id, p.name),
      person: p,
      perMode: { car: 0, city: 0, long: 0 },
      driven: 0,
      cars: emptyAgg(p.id, p.name),
      flights: emptyAgg(p.id, p.name),
    })
  }
  for (const f of flights) {
    if (f.deleted) continue
    for (const id of new Set(f.companionIds)) {
      const s = byId.get(id)
      if (s) addFlight(s.flights, f)
    }
  }
  for (const t of trips) {
    if (t.deleted) continue
    const driverId = t.mode === 'car' && t.carType === 'personal' ? t.driverId : null
    for (const id of new Set([...t.companionIds, ...(driverId ? [driverId] : [])])) {
      const s = byId.get(id)
      if (!s) continue
      add(t.mode === 'car' ? s.cars : s, t)
      if (t.companionIds.includes(id)) s.perMode[t.mode]++
    }
    if (driverId) {
      const s = byId.get(driverId)
      if (s) s.driven++
    }
  }
  return [...byId.values()].sort((a, b) => b.count - a.count || b.minutes - a.minutes || a.label.localeCompare(b.label))
}

export interface UnitStats extends Agg {
  unit: VehicleUnit
  /** HÉV only, labels are the stored values. */
  carriages: Agg[]
  seatColors: Agg[]
  /** Aircraft only. */
  airlines: Agg[]
  routes: Agg[]
}

export interface TypeStats extends Agg {
  type: VehicleType
  units: UnitStats[]
  lines: Agg[]
}

function byUnitId<T extends { vehicleUnitId: string | null; deleted?: boolean }>(list: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const t of list) {
    if (t.deleted || !t.vehicleUnitId) continue
    m.set(t.vehicleUnitId, [...(m.get(t.vehicleUnitId) ?? []), t])
  }
  return m
}

function flightSummary(list: Flight[]): Agg {
  const a = emptyAgg('all', '')
  for (const f of list) addFlight(a, f)
  return a
}

export function vehicleStats(ds: Pick<Dataset, 'trips' | 'vehicleTypes' | 'vehicleUnits'> & { flights?: Flight[] }): TypeStats[] {
  const byUnit = byUnitId(ds.trips)
  const flightsByUnit = byUnitId(ds.flights ?? [])
  return ds.vehicleTypes
    .filter((t) => !t.deleted)
    .map((type) => {
      const units = ds.vehicleUnits
        .filter((u) => !u.deleted && u.vehicleTypeId === type.id)
        .map((unit) => {
          const list = byUnit.get(unit.id) ?? []
          const flights = flightsByUnit.get(unit.id) ?? []
          return {
            ...(type.pool === 'air' ? flightSummary(flights) : summarize(list)),
            key: unit.id,
            label: unit.licence,
            unit,
            carriages: groupBy(list, (t) => (t.mode === 'city' && t.carriage ? one(normalize(t.carriage), t.carriage) : null)),
            seatColors: groupBy(list, (t) => (t.mode === 'city' && t.seatColor ? one(normalize(t.seatColor), t.seatColor) : null)),
            airlines: groupFlights(flights, airlineKey),
            routes: groupFlights(flights, flightRouteKey),
          }
        })
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      if (type.pool === 'air') {
        const flights = units.flatMap((u) => flightsByUnit.get(u.unit.id) ?? [])
        return {
          ...flightSummary(flights),
          key: type.id,
          label: `${type.manufacturer} ${type.model}`.trim(),
          type,
          units,
          lines: groupFlights(flights, flightRouteKey),
        }
      }
      const typeTrips = units.flatMap((u) => byUnit.get(u.unit.id) ?? [])
      return {
        ...summarize(typeTrips),
        key: type.id,
        label: `${type.manufacturer} ${type.model}`.trim(),
        type,
        units,
        lines: groupBy(typeTrips, lineKey),
      }
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

/** Average minutes per timed trip, or null when no trip has a duration. */
export const avgMin = (a: Agg) => (a.timed ? a.minutes / a.timed : null)

/** The number a ranking is ordered by. */
export const rankValue = (a: Agg, by: RankBy) =>
  by === 'count' ? a.count : by === 'time' ? a.minutes : by === 'distance' ? a.km : (avgMin(a) ?? 0)

export const RANKS = ['count', 'time', 'avgAsc', 'avgDesc'] as const
/** Stats page ranks; distance ignores city transport, which has no distance. */
export const STATS_RANKS = [...RANKS, 'distance'] as const
export type RankBy = (typeof STATS_RANKS)[number]
export const SORTS = ['abc', ...RANKS] as const
export type SortBy = (typeof SORTS)[number]
/** People can also be sorted by their separate flight totals. */
export const PEOPLE_SORTS = ['abc', 'count', 'time', 'carCount', 'carTime', 'flightCount', 'flightTime'] as const
export type PeopleSortBy = (typeof PEOPLE_SORTS)[number]

export function sortPeople(list: PersonStats[], by: PeopleSortBy): PersonStats[] {
  if (by === 'carCount') return [...list].sort((a, b) => b.cars.count - a.cars.count || b.cars.minutes - a.cars.minutes)
  if (by === 'carTime') return [...list].sort((a, b) => b.cars.minutes - a.cars.minutes || b.cars.count - a.cars.count)
  if (by === 'flightCount') return [...list].sort((a, b) => b.flights.count - a.flights.count || b.flights.minutes - a.flights.minutes)
  if (by === 'flightTime') return [...list].sort((a, b) => b.flights.minutes - a.flights.minutes || b.flights.count - a.flights.count)
  return sortAgg(list, by)
}

/** A–Z ascending (unnamed last), count / time descending, or average either way (no average last). */
export function sortAgg<T extends Agg>(list: T[], by: SortBy | 'distance'): T[] {
  const avg = (dir: number) => (a: T, b: T) => {
    const x = avgMin(a)
    const y = avgMin(b)
    if (x == null || y == null) return (x == null ? 1 : 0) - (y == null ? 1 : 0) || b.count - a.count
    return dir * (x - y) || b.count - a.count
  }
  const cmp: Record<SortBy | 'distance', (a: T, b: T) => number> = {
    abc: (a, b) => (!a.label ? 1 : 0) - (!b.label ? 1 : 0) || a.label.localeCompare(b.label, i18n.language, { numeric: true }),
    count: (a, b) => b.count - a.count || b.minutes - a.minutes,
    time: (a, b) => b.minutes - a.minutes || b.count - a.count,
    avgAsc: avg(1),
    avgDesc: avg(-1),
    distance: (a, b) => b.km - a.km || b.count - a.count,
  }
  return [...list].sort(cmp[by])
}
