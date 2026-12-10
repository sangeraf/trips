import { describe, expect, it } from 'vitest'
import type { SavedLine, Trip } from '../db/types'
import { edgeKey, findLine, lineGraph, lineLoad, lineTrips, routeError, tripLineIdentity, withLineStops, type Route } from './lines'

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
    const load = lineLoad(line, [
      ride('Széll Kálmán tér', 'Blaha Lujza tér'),
      ride('margit híd', 'Oktogon'),
      ride('Oktogon', 'Széll Kálmán tér'),
      ride('Oktogon', 'Nyugati'),
      ride('Oktogon', 'Oktogon'),
      ride('Széll Kalman ter', 'Oktogon'),
    ])
    expect(lineGraph(line, load.edges).filter((b) => b.kind === 'gap')).toEqual([
      { kind: 'gap', down: 1, up: 1 },
      { kind: 'gap', down: 2, up: 1 },
      { kind: 'gap', down: 1, up: 0 },
    ])
    expect(load.max).toBe(2)
    expect(load.unmatched).toHaveLength(3)
  })

  const rides = (r: Route, pairs: [string, string][]) => lineLoad(r, pairs.map(([a, b]) => ride(a, b)))
  const counts = (r: Route, pairs: [string, string][]) => Object.fromEntries(rides(r, pairs).edges)

  it('serves one-way stops in their direction only and splits the graph there', () => {
    const r: Route = { stops: ['A', 'B', 'C', 'X', 'D'], dirs: ['both', 'both', 'down', 'up', 'both'] }
    expect(counts(r, [['B', 'D'], ['D', 'A'], ['C', 'X']])).toEqual({
      [edgeKey('B', 'C')]: 1,
      [edgeKey('C', 'D')]: 2,
      [edgeKey('D', 'X')]: 2,
      [edgeKey('X', 'B')]: 1,
      [edgeKey('B', 'A')]: 1,
    })
    expect(lineGraph(r, rides(r, [['B', 'D'], ['D', 'A']]).edges)).toEqual([
      { kind: 'stop', stop: 'A', end: true },
      { kind: 'gap', down: 0, up: 1 },
      { kind: 'stop', stop: 'B', end: false },
      { kind: 'split', down: { stops: ['C'], counts: [1, 1] }, up: { stops: ['X'], counts: [1, 1] } },
      { kind: 'stop', stop: 'D', end: true },
    ])
  })

  it('runs a circle one way: half its stops down, half up', () => {
    const r: Route = { stops: ['A', 'B', 'D', 'C'], dirs: ['both', 'down', 'up', 'both'] }
    expect(counts(r, [['D', 'B'], ['B', 'A']])).toEqual({
      [edgeKey('D', 'A')]: 2,
      [edgeKey('A', 'B')]: 1,
      [edgeKey('B', 'C')]: 1,
      [edgeKey('C', 'D')]: 1,
    })
  })

  it('goes round a one-way loop at the far end and at the start', () => {
    const r: Route = { stops: ['Y', 'Z', 'A', 'B', 'C', 'D', 'E'], dirs: ['both', 'down', 'both', 'both', 'both', 'down', 'both'] }
    expect(counts(r, [['E', 'B'], ['B', 'D'], ['A', 'Z']])).toEqual({
      [edgeKey('E', 'C')]: 1,
      [edgeKey('C', 'B')]: 1,
      [edgeKey('B', 'C')]: 1,
      [edgeKey('C', 'D')]: 1,
      [edgeKey('A', 'Y')]: 1,
      [edgeKey('Y', 'Z')]: 1,
    })
    expect(routeError(r)).toBeNull()
    expect(routeError({ stops: ['A', 'B', 'a'] })).toBe('repeatedStop')
    expect(routeError({ stops: ['A'] })).toBe('needStops')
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
