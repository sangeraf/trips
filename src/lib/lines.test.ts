import { describe, expect, it } from 'vitest'
import type { SavedLine, Trip } from '../db/types'
import { JUNCTION, drawnRoutes, edgeKey, findLine, lineDistance, lineGraph, lineLayout, lineLoad, lineTrips, routeError, routeStops, tripLineIdentity, withLineStops, type Route } from './lines'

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
    expect(lineGraph(line, load.byRoute).filter((b) => b.kind === 'gap')).toEqual([
      { kind: 'gap', down: [1], up: [1] },
      { kind: 'gap', down: [2], up: [1] },
      { kind: 'gap', down: [1], up: [0] },
    ])
    expect(load.max).toBe(2)
    expect(load.unmatched).toHaveLength(3)
  })

  const rides = (r: Route, pairs: [string, string][]) => lineLoad({ ...line, ...r }, pairs.map(([a, b]) => ride(a, b)))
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
    expect(lineGraph(r, rides(r, [['B', 'D'], ['D', 'A']]).byRoute)).toEqual([
      { kind: 'stop', stop: 'A', end: true },
      { kind: 'gap', down: [0], up: [1] },
      { kind: 'stop', stop: 'B', end: false },
      { kind: 'split', down: { stops: ['C'], counts: [[1], [1]] }, up: { stops: ['X'], counts: [[1], [1]] } },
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

  const multi = (more: SavedLine['more'], extra: Partial<SavedLine> = {}): SavedLine => ({ ...line, stops: ['A', 'B', 'C', 'D', 'E'], more, ...extra })

  it('matches every number of a line and counts each on its own route', () => {
    const l = multi([{ line: '4-6', stops: ['A', 'B', 'C', 'D', 'E'], skip: [0, 4] }, { line: '4E', stops: ['A', 'B', 'C', 'D', 'E'], skip: [2] }])
    expect(findLine([l], tripLineIdentity({ mode: 'city', transitType: 'tram', city: 'Budapest', line: '4e' }))?.id).toBe('l1')
    const load = lineLoad(l, [ride('A', 'E'), ride('B', 'D', { line: '4-6' }), ride('A', 'E', { line: '4-6' }), ride('A', 'D', { line: '4E' }), ride('C', 'E', { line: '4E' })])
    expect(Object.fromEntries(load.byRoute[1])).toEqual({ [edgeKey('B', 'C')]: 1, [edgeKey('C', 'D')]: 1 })
    expect(Object.fromEntries(load.byRoute[2])).toEqual({ [edgeKey('A', 'B')]: 1, [edgeKey('B', 'C')]: 1, [edgeKey('C', 'D')]: 1 })
    expect(load.edges.get(edgeKey('C', 'D'))).toBe(3)
    expect(load.unmatched).toHaveLength(2)
    expect(routeStops(l.more![1])).toEqual(['A', 'B', 'D', 'E'])
    expect(lineLayout([l, ...l.more!])).toEqual({ trunk: { stops: ['A', 'B', 'C', 'D', 'E'], dirs: ['both', 'both', 'both', 'both', 'both'] }, top: [], bottom: [] })
  })

  it('lays out a Y and an X, the first number on the first leg', () => {
    const both = (stops: string[]) => ({ stops, dirs: stops.map(() => 'both') })
    const y = lineLayout([
      { line: '4', stops: ['A', 'B', 'C', 'D', 'E'] },
      { line: '6', stops: ['A', 'B', 'C', 'F'] },
      { line: '6A', stops: ['B', 'C', 'F', 'G'] },
    ])
    const J = JUNCTION
    expect(y).toEqual({
      trunk: both(['A', 'B', 'C', J.bottom]),
      top: [],
      bottom: [
        { path: both([J.bottom, 'D', 'E']), routes: [0] },
        { path: both([J.bottom, 'F', 'G']), routes: [1, 2] },
      ],
    })
    const x = lineLayout([
      { line: '9', stops: ['A', 'B', 'C', 'D'] },
      { line: '72', stops: ['X', 'B', 'C', 'Y', 'Z'] },
    ])
    expect(x?.trunk.stops).toEqual([J.top, 'B', 'C', J.bottom])
    expect(x?.top.map((l) => l.path.stops)).toEqual([['A', J.top], ['X', J.top]])
    expect(x?.bottom.map((l) => l.path.stops)).toEqual([[J.bottom, 'D'], [J.bottom, 'Y', 'Z']])
    expect(lineLayout([{ line: '1', stops: ['A', 'B', 'C'] }, { line: '2', stops: ['A', 'B', 'C', 'D'] }])?.trunk.stops).toEqual(['A', 'B', 'C', 'D'])
  })

  it('refuses a third leg, two forks at one end, or numbers off the line', () => {
    const base = { line: '1', stops: ['A', 'B', 'C', 'D'] }
    expect(lineLayout([base, { line: '2', stops: ['A', 'B', 'X'] }, { line: '3', stops: ['A', 'B', 'Y'] }])).toBeNull()
    expect(lineLayout([base, { line: '2', stops: ['A', 'X'] }, { line: '3', stops: ['A', 'B', 'C', 'Y'] }])).toBeNull()
    expect(lineLayout([base, { line: '2', stops: ['X', 'Y'] }])).toBeNull()
    expect(lineLayout([base, { line: '2', stops: ['A', 'C'] }])).toBeNull()
    expect(lineLayout([base, { line: '2', stops: ['A', 'B', 'X'] }, { line: '3', stops: ['A', 'B', 'X', 'Y'] }])?.bottom).toHaveLength(2)
  })

  it('turns a number back at a one-way end, through the stop on the other lane', () => {
    const l = multi([{ line: '1A', stops: ['A', 'B'] }], { stops: ['A', 'B', 'C', 'D'], dirs: ['both', 'down', 'both', 'both'] })
    const T = '\u0002B'
    const load = lineLoad(l, [ride('A', 'B', { line: '1A' }), ride('B', 'A', { line: '1A' }), ride('D', 'A'), ride('B', 'D')])
    expect(load.unmatched).toEqual([])
    expect(Object.fromEntries(load.byRoute[1])).toEqual({ [edgeKey('A', 'B')]: 1, [edgeKey('B', T)]: 1, [edgeKey(T, 'A')]: 1 })
    expect(Object.fromEntries(load.byRoute[0])).toEqual({ [edgeKey('D', 'C')]: 1, [edgeKey('C', T)]: 1, [edgeKey(T, 'A')]: 1, [edgeKey('B', 'C')]: 1, [edgeKey('C', 'D')]: 1 })
    const layout = lineLayout([l, ...l.more!])!
    expect(layout.trunk.stops).toEqual(['A', 'B', T, 'C', 'D'])
    expect(lineGraph(layout.trunk, load.byRoute).slice(1, 4)).toEqual([
      { kind: 'split', down: { stops: [], counts: [[0, 1]] }, up: { stops: [], counts: [[1, 1]] } },
      { kind: 'turn', stop: 'B', side: 'down', from: 'down' },
      { kind: 'split', down: { stops: [], counts: [[1, 0]] }, up: { stops: [], counts: [[1, 0]] } },
    ])
  })

  it('splits rides at the junction, also where the fork is next to a one-way stop', () => {
    const l = multi([{ line: '2', stops: ['A', 'B', 'X'] }], { stops: ['A', 'B', 'C', 'D'], dirs: ['both', 'down', 'both', 'both'] })
    const J = JUNCTION.bottom
    const load = lineLoad(l, [ride('A', 'D'), ride('D', 'A'), ride('X', 'A', { line: '2' }), ride('A', 'X', { line: '2' })])
    expect(Object.fromEntries(load.byRoute[0])).toEqual({ [edgeKey('A', 'B')]: 1, [edgeKey('B', J)]: 1, [edgeKey(J, 'C')]: 1, [edgeKey('C', 'D')]: 1, [edgeKey('D', 'C')]: 1, [edgeKey('C', J)]: 1, [edgeKey(J, 'A')]: 1 })
    expect(Object.fromEntries(load.byRoute[1])).toEqual({ [edgeKey('A', 'B')]: 1, [edgeKey('B', J)]: 1, [edgeKey(J, 'X')]: 1, [edgeKey('X', J)]: 1, [edgeKey(J, 'A')]: 1 })
    const layout = lineLayout([l, ...l.more!])!
    expect(layout.trunk).toEqual({ stops: ['A', 'B', J], dirs: ['both', 'down', 'both'] })
    expect(lineGraph(layout.trunk, load.byRoute)[1]).toEqual({ kind: 'split', down: { stops: ['B'], counts: [[1, 1], [1, 1]] }, up: { stops: [], counts: [[1, 1]] } })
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
    const ds = { trips: [], vehicleTypes: [], vehicleUnits: [], people: [], flights: [], airports: [], lines: [line, copy], places: [], stops: [] }
    const { dataset, changed } = dedupe(ds, 9)
    expect(dataset.lines.filter((l) => !l.deleted).map((l) => l.id)).toEqual(['l1'])
    expect(changed.lines.find((l) => l.id === 'l2')).toEqual({ ...copy, deleted: true, updatedAt: 9 })
  })
})

describe('lineDistance', () => {
  const l = { line: 'IC', stops: ['Budapest', 'Szolnok', 'Szeged'], kms: [0, 100, 191.5], more: [{ line: 'IC2', stops: ['Budapest', 'Cegléd'], kms: [null, 74] }] }
  it('takes the difference of the kilometre posts, in either direction and across numbers', () => {
    expect(lineDistance(l, 'Szeged', ' budapest ')).toBe(191.5)
    expect(lineDistance(l, 'Szolnok', 'Cegléd')).toBe(26)
  })
  it('is null when a post or a stop is missing', () => {
    expect(lineDistance(l, 'Budapest', 'Kecskemét')).toBeNull()
    expect(lineDistance(l, '', 'Szeged')).toBeNull()
    expect(lineDistance({ ...l, kms: undefined }, 'Budapest', 'Szeged')).toBeNull()
  })
})

describe('drawnRoutes', () => {
  const S = ['A', 'B', 'C', 'D']
  it('draws a branch nobody serves as a shorter line ending at the junction', () => {
    const l = { line: '7', stops: S, more: [{ line: '7E', stops: ['A', 'B', 'X', 'Y'], skip: [2, 3], kms: [0, 1, 2, 3] }] }
    const [, e] = drawnRoutes(l)
    expect(e).toMatchObject({ stops: ['A', 'B'], skip: [], kms: [0, 1] })
    expect(lineLayout(drawnRoutes(l))?.bottom).toEqual([])
  })
  it('keeps skipped end stops another number serves, and single numbers as saved', () => {
    const l = { line: '7', stops: S, more: [{ line: '7A', stops: S, skip: [2, 3] }] }
    expect(drawnRoutes(l)[1].stops).toEqual(S)
    expect(drawnRoutes({ line: '7', stops: S, skip: [3] })[0].stops).toEqual(S)
  })
  it('keeps a skipped end stop that another number passes on its way to its branch', () => {
    const l = { line: '4', stops: ['A', 'B', 'C', 'D', 'E'], skip: [3, 4], more: [{ line: '6', stops: ['A', 'B', 'C', 'D', 'F'], skip: [3] }, { line: '7', stops: ['A', 'B', 'C', 'D', 'E', 'H'], skip: [3, 4] }] }
    expect(drawnRoutes(l)[0].stops).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(lineLayout(drawnRoutes(l))).not.toBeNull()
  })
})

describe('branches without stops', () => {
  const S = ['A', 'B', 'C', 'D']
  it('keep a fork where a flagged number ends', () => {
    const lay = lineLayout([{ line: '4', stops: S }, { line: '6', stops: ['A', 'B'], stubs: ['bottom'] }])!
    expect(lay.bottom.map((l) => l.routes)).toEqual([[0], [1]])
    expect(lay.bottom[1].path.stops).toEqual([JUNCTION.bottom])
    expect(lay.trunk.stops).toEqual(['A', 'B', JUNCTION.bottom])
  })
  it('work for the first number too, and are ignored where they mean nothing', () => {
    const lay = lineLayout([{ line: '4', stops: ['A', 'B'], stubs: ['bottom'] }, { line: '6', stops: S }])!
    expect(lay.bottom.map((l) => l.routes)).toEqual([[0], [1]])
    expect(lay.bottom[1].path.stops).toEqual([JUNCTION.bottom, 'C', 'D'])
    expect(lineLayout([{ line: '4', stops: S }, { line: '6', stops: S, stubs: ['bottom'] }])!.bottom).toEqual([])
    const joined = lineLayout([{ line: '4', stops: ['A', 'B'], stubs: ['bottom'] }, { line: '6', stops: S }, { line: '9', stops: ['A', 'B'], stubs: ['bottom'] }])!
    expect(joined.bottom.map((l) => l.routes)).toEqual([[0, 2], [1]])
    const tip = lineLayout([{ line: '4', stops: ['A', 'B'] }, { line: '6', stops: S }, { line: '9', stops: ['A', 'B'], stubs: ['bottom'] }])!
    expect(tip.bottom.map((l) => l.routes)).toEqual([[1], [2]])
    expect(tip.bottom.map((l) => l.path.stops)).toEqual([[JUNCTION.bottom, 'C', 'D'], [JUNCTION.bottom]])
  })
  it('are drawn as shorter lines', () => {
    expect(lineLayout(drawnRoutes({ line: '4', stops: S, more: [{ line: '6', stops: ['A', 'B'], stubs: ['bottom'] }] }))!.bottom).toEqual([])
  })
})
