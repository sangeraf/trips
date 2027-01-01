import type { Category, Flight, Place, Trip } from '../db/types'
import { carEnd } from './address'

const blank = (s: string | null | undefined) => !s?.trim()

/** A trip lacking something besides its vehicle, companions and notes; marked with a red (!) in the lists. A car trip linked to a saved place never is. */
export function tripMissing(t: Trip, places: Map<string, Place>, cats: Map<string, Category>): boolean {
  if (blank(t.departureTime) || blank(t.arrivalTime)) return true
  if (t.mode === 'transit') {
    if (cats.get(t.categoryId)?.level === 'long') return [t.company, t.number, t.from, t.to].some(blank) || t.distanceKm == null
    return [t.line, t.from, t.to].some(blank)
  }
  const ends = [carEnd(t, 'start', places), carEnd(t, 'end', places)]
  if (ends.some((e) => e.place)) return false
  return ends.map((e) => e.address).some((a) => blank(a.city) || blank(a.street)) || t.distanceKm == null || (t.carType === 'taxi' ? blank(t.company) : !t.driverId)
}

export function flightMissing(f: Flight): boolean {
  return [f.airline, f.flightNumber, f.times.schedDep, f.times.schedArr].some(blank) || f.distanceKm == null
}
