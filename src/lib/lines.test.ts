import { describe, expect, it } from 'vitest'
import type { SavedLine, Trip } from '../db/types'
import { edgeKey, findLine, lineGraph, lineLoad, lineStops, lineTrips, reverseRoute, routeError, tripLineIdentity, withLineStops, type Route } from './lines'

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
      ride('Széll Kalman ter', 'Oktogon'),
    ])
    const { gaps } = lineGraph(line, load.edges)
    expect(gaps).toEqual([
      { down: 1, up: 1 },
      { down: 2, up: 1 },
      { down: 1, up: 0 },
    ])
    expect(load.max).toBe(2)
    expect(load.unmatched).toHaveLength(2)
  })

  const rides = (r: Route, pairs: [string, string][]) => lineLoad(r, pairs.map(([a, b]) => ride(a, b)))
  const counts = (r: Route, pairs: [string, string][]) => Object.fromEntries(rides(r, pairs).edges)

  it('takes a different return route and draws one-way stops on their own side', () => {
    const r: Route = { stops: ['A', 'B', 'C', 'D'], backVia: ['X', 'B'] }
    expect(counts(r, [['B', 'D'], ['D', 'A'], ['C', 'X']])).toEqual({
      [edgeKey('B', 'C')]: 1,
      [edgeKey('C', 'D')]: 2,
      [edgeKey('D', 'X')]: 2,
      [edgeKey('X', 'B')]: 1,
      [edgeKey('B', 'A')]: 1,
    })
    const g = lineGraph(r, rides(r, [['B', 'D'], ['D', 'A']]).edges)
    expect(g.nodes.map((n) => `${n.stop}${n.side ? `:${n.side}` : ''}`)).toEqual(['A', 'B', 'C:down', 'X:up', 'D'])
    expect(g.gaps).toEqual([
      { down: 0, up: 1 },
      { down: 1, up: 1 },
      { down: 1, up: 1 },
      { down: 1, up: 1 },
    ])
    expect(routeError({ stops: ['A', 'B', 'C', 'D'], backVia: ['B', 'C'] })).toBe('backOrder')
  })

  it('runs a ring one way only', () => {
    const r: Route = { stops: ['A', 'B', 'C', 'D'], shape: 'ring' }
    expect(counts(r, [['D', 'B'], ['B', 'A']])).toEqual({
      [edgeKey('D', 'A')]: 2,
      [edgeKey('A', 'B')]: 1,
      [edgeKey('B', 'C')]: 1,
      [edgeKey('C', 'D')]: 1,
    })
    const g = lineGraph(r, rides(r, [['D', 'B']]).edges)
    expect(g.nodes.map((n) => n.stop)).toEqual(['A', 'B', 'C', 'D', 'A'])
    expect(g.gaps).toEqual([{ one: 1 }, { one: 0 }, { one: 0 }, { one: 1 }])
    expect(routeError({ ...r, stops: ['A', 'B'] })).toBe('needRingStops')
    expect(rides(r, [['C', 'C']]).edges.size).toBe(4)
  })

  it('goes round a loop at the far end (P) and at both ends (8)', () => {
    const p: Route = { stops: ['A', 'B', 'C'], endLoop: ['D', 'E'] }
    expect(counts(p, [['E', 'B'], ['B', 'D']])).toEqual({
      [edgeKey('B', 'C')]: 1,
      [edgeKey('C', 'D')]: 1,
      [edgeKey('E', 'C')]: 1,
      [edgeKey('C', 'B')]: 1,
    })
    expect(counts(p, [['C', 'C']])).toEqual({ [edgeKey('C', 'D')]: 1, [edgeKey('D', 'E')]: 1, [edgeKey('E', 'C')]: 1 })
    expect(Object.values(counts(p, [['A', 'A']])).reduce((x, y) => x + y)).toBe(7)
    expect(Object.values(counts(p, [['B', 'B']])).reduce((x, y) => x + y)).toBe(7)
    expect(Object.values(counts({ stops: ['A', 'B', 'C', 'D'] }, [['B', 'B']]))).toEqual([1, 1, 1, 1, 1, 1])
    const eight: Route = { ...p, startLoop: ['Y', 'Z'] }
    expect(lineStops(eight)).toEqual(['A', 'B', 'C', 'D', 'E', 'Y', 'Z'])
    expect(counts(eight, [['A', 'A']])).toEqual({ [edgeKey('A', 'Y')]: 1, [edgeKey('Y', 'Z')]: 1, [edgeKey('Z', 'A')]: 1 })
    const g = lineGraph(eight, rides(eight, [['Z', 'D']]).edges)
    expect(g.nodes.map((n) => `${n.stop}${n.back ? '↺' : ''}`)).toEqual(['A', 'Y', 'Z', 'A↺', 'B', 'C', 'D', 'E', 'C↺'])
    expect(g.gaps).toEqual([{ one: 0 }, { one: 0 }, { one: 1 }, { down: 1, up: 0 }, { down: 1, up: 0 }, { one: 1 }, { one: 0 }, { one: 0 }])
    expect(routeError({ ...p, endLoop: ['B'] })).toBe('repeatedStop')
    expect(routeError({ ...p, endLoop: [] })).toBe('needLoopStops')
  })

  it('reverses a route with a different return and loops', () => {
    const r: Route = { stops: ['A', 'B', 'C'], backVia: ['X'], endLoop: ['L'] }
    expect(reverseRoute(r)).toEqual({ stops: ['C', 'X', 'A'], backVia: ['B'], startLoop: ['L'], endLoop: undefined })
    expect(reverseRoute({ stops: ['A', 'B', 'C'], shape: 'ring' }).stops).toEqual(['A', 'C', 'B'])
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
