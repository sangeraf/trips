import type { Flight, Place, Trip } from '../db/types'
import { carEnd } from './address'

const blank = (s: string | null | undefined) => !s?.trim()

/** A trip lacking something besides its vehicle, companions and notes; marked with a red (!) in the lists. */
export function tripMissing(t: Trip, places: Map<string, Place>): boolean {
  if (blank(t.departureTime) || blank(t.arrivalTime)) return true
  if (t.mode === 'city') return [t.city, t.line, t.from, t.to].some(blank)
  if (t.mode === 'long') return [t.company, t.number, t.from, t.to].some(blank) || t.distanceKm == null
  const ends = [carEnd(t, 'start', places).address, carEnd(t, 'end', places).address]
  return ends.some((a) => blank(a.city) || blank(a.street)) || t.distanceKm == null || (t.carType === 'taxi' ? blank(t.company) : !t.driverId)
}

export function flightMissing(f: Flight): boolean {
  return [f.airline, f.flightNumber, f.times.schedDep, f.times.schedArr].some(blank) || f.distanceKm == null
}
