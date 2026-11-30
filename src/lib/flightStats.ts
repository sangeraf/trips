import { FLIGHT_CLASSES, SEAT_TYPES, type Flight } from '../db/types'
import { CONTINENTS, continentOf } from '../data/continents'
import { flightAirborne, flightElapsed, isDomestic, routeOf } from './flights'
import { addFlight, airlineKey, emptyAgg, flightRouteKey, groupFlights, one, type Agg } from './stats'
import { normalize } from './text'

/** Up to this many minutes late counts as on time (the airline A15 standard). */
export const FLIGHT_ON_TIME_MIN = 15
export const EARTH_KM = 40075
export const MOON_KM = 384400
export const SUN_KM = 149597871

export const LONGEST_BY = ['actual', 'flightTime', 'distance'] as const
export type LongestBy = (typeof LONGEST_BY)[number]

export const DELAY_BUCKETS = ['early', '0', '15', '30', '60', '120'] as const

export interface DelayGroup {
  key: string
  label: string
  count: number
  avg: number
}

function delayGroups(flights: Flight[], value: (f: Flight) => number | null, key: (f: Flight) => { key: string; label: string } | null) {
  const m = new Map<string, { key: string; label: string; count: number; sum: number }>()
  for (const f of flights) {
    const v = value(f)
    const k = key(f)
    if (v == null || !k) continue
    const g = m.get(k.key) ?? { ...k, count: 0, sum: 0 }
    g.count++
    g.sum += v
    m.set(k.key, g)
  }
  return [...m.values()].map((g) => ({ key: g.key, label: g.label, count: g.count, avg: g.sum / g.count })).sort((a, b) => b.avg - a.avg || b.count - a.count)
}

const avgOf = (xs: number[]) => (xs.length ? xs.reduce((n, x) => n + x, 0) / xs.length : null)
const sum = (flights: Flight[], v: (f: Flight) => number | null) => flights.reduce((n, f) => n + (v(f) ?? 0), 0)

export function bucketOf(delay: number): (typeof DELAY_BUCKETS)[number] {
  if (delay < 0) return 'early'
  if (delay <= 15) return '0'
  if (delay <= 30) return '15'
  if (delay <= 60) return '30'
  if (delay <= 120) return '60'
  return '120'
}

export function longestValue(f: Flight, by: LongestBy): number | null {
  return by === 'actual' ? flightElapsed(f) : by === 'flightTime' ? flightAirborne(f) : f.distanceKm
}

/** Each route once, with its longest flight by the chosen measure, longest first. */
export function longestFlights(flights: Flight[], by: LongestBy, limit = 10): { route: string; flight: Flight; value: number }[] {
  const best = new Map<string, { route: string; flight: Flight; value: number }>()
  for (const f of flights) {
    const v = longestValue(f, by)
    if (v == null) continue
    const route = routeOf(f)
    const cur = best.get(route)
    if (!cur || v > cur.value) best.set(route, { route, flight: f, value: v })
  }
  return [...best.values()].sort((a, b) => b.value - a.value).slice(0, limit)
}

/**
 * Everything the flight statistics page shows. Countries and continents count once per flight each,
 * so an international flight counts for both countries and a domestic one once.
 */
export interface AircraftType {
  key: string
  label: string
  manufacturer: string
}

export function flightStats(flights: Flight[], aircraftOf: (f: Flight) => AircraftType | null) {
  const total = emptyAgg('all', '')
  for (const f of flights) addFlight(total, f)
  const domestic = flights.filter(isDomestic).length
  const known = flights.filter((f) => f.fromCountry && f.toCountry).length

  const weekdays = Array.from({ length: 7 }, (_, i) => emptyAgg(String(i), ''))
  for (const f of flights) {
    const day = new Date(`${f.date}T12:00:00`).getDay()
    if (Number.isInteger(day)) addFlight(weekdays[(day + 6) % 7], f)
  }
  const months = Array.from({ length: 12 }, (_, i) => emptyAgg(String(i + 1).padStart(2, '0'), ''))
  for (const f of flights) {
    const m = months[Number(f.date.slice(5, 7)) - 1]
    if (m) addFlight(m, f)
  }

  const arr = flights.filter((f) => f.arrDelayMin != null)
  const dep = flights.filter((f) => f.depDelayMin != null)
  const buckets = DELAY_BUCKETS.map((b) => emptyAgg(b, b))
  for (const f of arr) addFlight(buckets[DELAY_BUCKETS.indexOf(bucketOf(f.arrDelayMin!))], f)
  const both = flights.filter((f) => f.actualDurationMin != null && f.schedDurationMin != null)

  return {
    total,
    domestic,
    international: known - domestic,
    schedMin: sum(flights, (f) => f.schedDurationMin),
    actualMin: sum(flights, flightElapsed),
    flightMin: sum(flights, flightAirborne),
    classes: FLIGHT_CLASSES.map((c) => ({ key: c, count: flights.filter((f) => f.travelClass === c).length })),
    seatTypes: SEAT_TYPES.map((c) => ({ key: c, count: flights.filter((f) => f.seatType === c).length })),
    years: groupFlights(flights, (f) => one(f.date.slice(0, 4))).sort((a, b) => a.key.localeCompare(b.key)),
    months,
    weekdays,
    continents: groupFlights(flights, (f) =>
      [...new Set([continentOf(f.fromCountry), continentOf(f.toCountry)].filter(Boolean))].map((c) => ({ key: c, label: c })),
    ).sort((a, b) => b.count - a.count || CONTINENTS.indexOf(a.key as never) - CONTINENTS.indexOf(b.key as never)),
    countries: groupFlights(flights, (f) => [...new Set([f.fromCountry, f.toCountry].filter(Boolean))].map((c) => ({ key: c, label: c }))),
    airports: groupFlights(flights, (f) => [...new Set([f.from, f.to].filter(Boolean))].map((c) => ({ key: c, label: c }))),
    airlines: groupFlights(flights, airlineKey),
    manufacturers: groupFlights(flights, (f) => {
      const m = aircraftOf(f)?.manufacturer.trim()
      return m ? [{ key: normalize(m), label: m }] : null
    }),
    aircraft: groupFlights(flights, (f) => {
      const a = aircraftOf(f)
      return a ? [{ key: a.key, label: a.label }] : null
    }),
    routes: groupFlights(flights, flightRouteKey),
    delays: {
      depAvg: avgOf(dep.map((f) => f.depDelayMin!)),
      arrAvg: avgOf(arr.map((f) => f.arrDelayMin!)),
      arrCount: arr.length,
      early: arr.filter((f) => f.arrDelayMin! < 0).length,
      onTime: arr.filter((f) => f.arrDelayMin! >= 0 && f.arrDelayMin! <= FLIGHT_ON_TIME_MIN).length,
      late: arr.filter((f) => f.arrDelayMin! > FLIGHT_ON_TIME_MIN).length,
      buckets,
      padding: avgOf(both.map((f) => f.actualDurationMin! - f.schedDurationMin!)),
      biggest: [...arr].sort((a, b) => b.arrDelayMin! - a.arrDelayMin!).filter((f) => f.arrDelayMin! > 0).slice(0, 10),
      byAirline: delayGroups(arr, (f) => f.arrDelayMin, (f) => (f.airline ? { key: normalize(f.airline), label: f.airline } : null)),
      byAirport: delayGroups(dep, (f) => f.depDelayMin, (f) => (f.from ? { key: f.from, label: f.from } : null)),
      byRoute: delayGroups(arr, (f) => f.arrDelayMin, (f) => ({ key: routeOf(f), label: routeOf(f) })),
    },
  }
}

export type FlightStats = ReturnType<typeof flightStats>
export type { Agg }
