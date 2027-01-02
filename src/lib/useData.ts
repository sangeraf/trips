import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import type { Dataset } from '../db/types'
import { withStopNames } from './stops'
import { withLineKm } from './lines'

/** Live view of the whole database, including tombstones. */
export function useDataset(): Dataset | undefined {
  return useLiveQuery(async () => {
    const [trips, vehicleTypes, vehicleUnits, people, flights, airports, lines, places, stops, categories, fields] = await Promise.all([
      db.trips.toArray(),
      db.vehicleTypes.toArray(),
      db.vehicleUnits.toArray(),
      db.people.toArray(),
      db.flights.toArray(),
      db.airports.toArray(),
      db.lines.toArray(),
      db.places.toArray(),
      db.stops.toArray(),
      db.categories.toArray(),
      db.fields.toArray(),
    ])
    return withLineKm(withStopNames({ trips, vehicleTypes, vehicleUnits, people, flights, airports, lines, places, stops, categories, fields }))
  })
}
