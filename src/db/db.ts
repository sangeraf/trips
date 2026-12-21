import Dexie, { type EntityTable } from 'dexie'
import type { CustomAirport, Flight, Person, SavedLine, Trip, VehicleType, VehicleUnit } from './types'

export class TripsDb extends Dexie {
  trips!: EntityTable<Trip, 'id'>
  vehicleTypes!: EntityTable<VehicleType, 'id'>
  vehicleUnits!: EntityTable<VehicleUnit, 'id'>
  people!: EntityTable<Person, 'id'>
  flights!: EntityTable<Flight, 'id'>
  airports!: EntityTable<CustomAirport, 'id'>
  lines!: EntityTable<SavedLine, 'id'>

  constructor(name = 'trips') {
    super(name)
    this.version(1).stores({
      trips: 'id, mode, date, updatedAt',
      vehicleTypes: 'id, mode, updatedAt',
      vehicleUnits: 'id, vehicleTypeId, updatedAt',
      people: 'id, updatedAt',
    })
    this.version(2).stores({
      flights: 'id, date, updatedAt',
      airports: 'id, code, updatedAt',
    })
    this.version(3).stores({
      lines: 'id, updatedAt',
    })
    this.version(4)
      .stores({})
      .upgrade(async (tx) => {
        await tx.table('trips').toCollection().modify(stripLegacyTrip)
        await tx.table('flights').toCollection().modify(stripLegacyFlight)
      })
  }
}

/** Drops the "typed by hand" flags of 0.23 and earlier: a value equal to its default now counts as the default. */
export function stripLegacyTrip(t: object) {
  const r = t as Record<string, unknown>
  delete r.durationManual
  delete r.actualDurationManual
}
export function stripLegacyFlight(f: object) {
  const r = f as Record<string, unknown>
  delete r.manualDurations
  delete r.distanceManual
}

export const db = new TripsDb()

type Listener = () => void
const listeners = new Set<Listener>()

/** Notifies subscribers (the auto-sync) that local data changed. */
export function onLocalChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function emitLocalChange(): void {
  for (const fn of listeners) fn()
}
