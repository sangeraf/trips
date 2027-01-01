import Dexie, { type DBCoreMutateRequest, type EntityTable } from 'dexie'
import { BUILTIN_CATEGORIES, missingCategories, upgradeTransit } from '../lib/categories'
import { storedTrip, stripStopText, upgradeStopGroup } from '../lib/stops'
import { upgradeExtras } from '../lib/extras'
import { poolOf, type Category, type CustomAirport, type ExtraField, type Flight, type Person, type Place, type SavedLine, type StopGroup, type Trip, type VehicleType, type VehicleUnit } from './types'

export class TripsDb extends Dexie {
  trips!: EntityTable<Trip, 'id'>
  vehicleTypes!: EntityTable<VehicleType, 'id'>
  vehicleUnits!: EntityTable<VehicleUnit, 'id'>
  people!: EntityTable<Person, 'id'>
  flights!: EntityTable<Flight, 'id'>
  airports!: EntityTable<CustomAirport, 'id'>
  lines!: EntityTable<SavedLine, 'id'>
  places!: EntityTable<Place, 'id'>
  stops!: EntityTable<StopGroup, 'id'>
  categories!: EntityTable<Category, 'id'>
  fields!: EntityTable<ExtraField, 'id'>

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
    this.version(5)
      .stores({ places: 'id, updatedAt' })
      .upgrade(async (tx) => {
        await tx.table('trips').toCollection().modify(upgradeCarTrip)
      })
    this.version(6)
      .stores({})
      .upgrade(async (tx) => {
        await tx.table('trips').toCollection().modify(stripLegacyTrip)
      })
    // City stops are linked to stop groups by `dedupe`, which runs on start.
    this.version(7).stores({ stops: 'id, updatedAt' })
    this.version(8)
      .stores({ vehicleTypes: 'id, pool, updatedAt' })
      .upgrade(async (tx) => {
        await tx.table('vehicleTypes').toCollection().modify(upgradeVehicleType)
      })
    this.version(9)
      .stores({ categories: 'id, updatedAt', trips: 'id, mode, date, updatedAt' })
      .upgrade(async (tx) => {
        const trips = await tx.table('trips').toArray()
        const lines = await tx.table('lines').toArray()
        const made = upgradeTransit({ trips, lines })
        await tx.table('trips').bulkPut(trips)
        await tx.table('lines').bulkPut(lines)
        await tx.table('categories').bulkPut(missingCategories([], made))
      })
    this.version(10)
      .stores({})
      .upgrade(async (tx) => {
        await tx.table('trips').toCollection().modify(stripStopText)
      })
    this.version(11)
      .stores({})
      .upgrade(async (tx) => {
        await tx.table('stops').toCollection().modify(upgradeStopGroup)
      })
    this.version(12)
      .stores({ fields: 'id, updatedAt' })
      .upgrade(async (tx) => {
        const trips = await tx.table('trips').toArray()
        const made = upgradeExtras(trips)
        await tx.table('trips').bulkPut(trips)
        await tx.table('fields').bulkPut(made)
      })
    // Stop names of trips are never written where the trip has the stop.
    this.use({
      stack: 'dbcore',
      name: 'storedTrip',
      create: (down) => ({
        ...down,
        table: (name) => {
          const table = down.table(name)
          if (name !== 'trips') return table
          const strip = (req: DBCoreMutateRequest): DBCoreMutateRequest =>
            req.type === 'add' || req.type === 'put' ? { ...req, values: req.values.map((v) => storedTrip(v as object)) } : req
          return { ...table, mutate: (req) => table.mutate(strip(req)) }
        },
      }),
    })
    this.on('populate', (tx) => void tx.table('categories').bulkAdd(BUILTIN_CATEGORIES))
  }
}

/** Drops the "typed by hand" flags of 0.23 and earlier (a value equal to its default now counts as the default) and the OSM route km of 0.25. */
export function stripLegacyTrip(t: object) {
  const r = t as Record<string, unknown>
  delete r.durationManual
  delete r.actualDurationManual
  delete r.routeKm
}
export function stripLegacyFlight(f: object) {
  const r = f as Record<string, unknown>
  delete r.manualDurations
  delete r.distanceManual
}

/** 0.27 and earlier: vehicle types were pooled by trip mode and type; now by what physically ran. Duplicates this creates are merged by `dedupe`. */
export function upgradeVehicleType(t: object) {
  const r = t as Record<string, unknown>
  if (r.pool) return
  r.pool = poolOf(String(r.mode ?? ''), String(r.subtype ?? ''))
  delete r.mode
  delete r.subtype
}

/** Country given to the addresses of car trips from 0.24 and earlier; also the default of the default country setting. */
export const MIGRATION_COUNTRY = 'HU'

/** 0.24 and earlier: free-text start and end places and a taxi city become addresses. Deterministic, so every device converts alike. */
export function upgradeCarTrip(t: object) {
  const r = t as Record<string, unknown>
  if (r.mode !== 'car' || r.start) return
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  const city = text(r.city)
  r.start = { country: MIGRATION_COUNTRY, zip: '', city, street: text(r.startPlace) }
  r.end = { country: MIGRATION_COUNTRY, zip: '', city, street: text(r.endPlace) }
  r.startPlaceId = null
  r.endPlaceId = null
  delete r.city
  delete r.startPlace
  delete r.endPlace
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
