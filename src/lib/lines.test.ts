import { describe, expect, it } from 'vitest'
import type { SavedLine, Trip } from '../db/types'
import { findLine, lineLoad, lineTrips, tripLineIdentity, withLineStops } from './lines'

const line: SavedLine = {
  id: 'l1',
  createdAt: 0,
  updatedAt: 0,
  mode: 'city',
  subtype: 'tram',
  city: 'Budapest',
  company: '',
  lineType: '',
  line: '4',
  stops: ['Széll Kálmán tér', 'Margit híd', 'Oktogon', 'Blaha Lujza tér'],
}
const ride = (from: string, to: string, extra: Partial<Trip> = {}) =>
  ({ id: `${from}-${to}`, mode: 'city', transitType: 'tram', city: 'Budapest', line: '4', from, to, date: '2026-01-01', ...extra }) as Trip

describe('saved lines', () => {
  it('matches trips by subtype, city and line, ignoring case only', () => {
    const trips = [ride('a', 'b'), ride('a', 'b', { city: 'budapest' } as Partial<Trip>), ride('a', 'b', { transitType: 'bus' } as Partial<Trip>)]
    expect(lineTrips(line, trips)).toHaveLength(2)
    expect(findLine([line], tripLineIdentity({ mode: 'city', transitType: 'tram', city: 'BUDAPEST', line: '4' }))?.id).toBe('l1')
    expect(findLine([line], tripLineIdentity({ mode: 'city', transitType: 'tram', city: 'Budapést', line: '4' }))).toBeUndefined()
    expect(findLine([{ ...line, deleted: true }], tripLineIdentity(ride('a', 'b')))).toBeUndefined()
  })

  it('matches long-distance trips by subtype, company, line type and line name', () => {
    const long: SavedLine = { ...line, mode: 'long', subtype: 'train', city: '', company: 'MÁV', lineType: 'IC', line: 'Tokaj' }
    const t = { mode: 'long', longType: 'train', company: 'máv', lineType: 'ic', lineName: 'tokaj', from: 'x', to: 'y' } as Trip
    expect(lineTrips(long, [t])).toHaveLength(1)
    expect(lineTrips(long, [{ ...t, company: 'MAV' } as Trip])).toHaveLength(0)
    expect(lineTrips(long, [{ ...t, lineType: 'Sebesvonat' } as Trip])).toHaveLength(0)
    expect(lineTrips(long, [{ ...t, longType: 'coach' } as Trip])).toHaveLength(0)
  })

  it('counts a ride on every segment between its endpoints, per direction', () => {
    const load = lineLoad(line.stops, [
      ride('Széll Kálmán tér', 'Blaha Lujza tér'),
      ride('margit híd', 'Oktogon'),
      ride('Oktogon', 'Széll Kálmán tér'),
      ride('Oktogon', 'Nyugati'),
      ride('Oktogon', 'Oktogon'),
      ride('Széll Kalman ter', 'Oktogon'),
    ])
    expect(load.down).toEqual([1, 2, 1])
    expect(load.up).toEqual([1, 1, 0])
    expect(load.max).toBe(2)
    expect(load.unmatched).toHaveLength(3)
  })

  it('lists line stops first, then the other places, each by use', () => {
    const places = [
      { value: 'Nyugati', count: 9 },
      { value: 'oktogon', count: 2 },
      { value: 'Margit híd', count: 5 },
    ]
    const out = withLineStops(places, line.stops)
    expect(out.filter((o) => o.boost === 2).map((o) => o.value)).toEqual(['oktogon', 'Margit híd', 'Széll Kálmán tér', 'Blaha Lujza tér'])
    expect(out.find((o) => o.value === 'Nyugati')?.boost).toBeUndefined()
  })
})

describe('saved line dedupe', () => {
  it('keeps the older of two copies of the same line after a sync', async () => {
    const { dedupe } = await import('../db/merge')
    const copy = { ...line, id: 'l2', createdAt: 5, city: 'BUDAPEST', stops: ['x', 'y'] }
    const ds = { trips: [], vehicleTypes: [], vehicleUnits: [], people: [], flights: [], airports: [], lines: [line, copy] }
    const { dataset, changed } = dedupe(ds, 9)
    expect(dataset.lines.filter((l) => !l.deleted).map((l) => l.id)).toEqual(['l1'])
    expect(changed.lines).toEqual([{ ...copy, deleted: true, updatedAt: 9 }])
  })
})
