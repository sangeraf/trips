import { beforeEach, describe, expect, it } from 'vitest'
import { lineLoad } from '../lib/lines'
import { placeKeys, routeKey } from '../lib/stats'
import { autoGroupId, freeTitle, groupLabel, linkStops, resolveStop, stopMap, storedTrip, tidyStops, upgradeStopGroup, withStopNames } from '../lib/stops'
import { TripsDb } from './db'
import { dedupe } from './merge'
import { createStop, emptyDraft, loadAll, mergeStopGroups, runDedupe, saveLine, saveTrip, splitStopName, tripToDraft, type TripDraft } from './repo'
import type { TransitTrip, SavedLine, StopGroup } from './types'

let d: TripsDb
let n = 0
beforeEach(async () => {
  d = new TripsDb(`stops-${n++}`)
  await d.open()
})

const city = (from: string, to: string, more: Partial<TripDraft> = {}): TripDraft => ({
  ...emptyDraft('transit'),
  categoryId: 'cat-metro',
  city: 'Budapest',
  line: 'M2',
  from,
  to,
  ...more,
})
const old = (id: string, from: string, to: string, c = 'Budapest'): TransitTrip => ({
  id,
  mode: 'transit',
  categoryId: 'cat-tram',
  city: c,
  line: '4',
  company: '',
  number: '',
  from,
  to,
  distanceKm: null,
  actualDeparture: '',
  actualArrival: '',
  actualDurationMin: null,
  delayMin: null,
  date: '2024-01-01',
  departureTime: '',
  arrivalTime: '',
  durationMin: null,
  vehicleUnitId: null,
  companionIds: [],
  notes: '',
  createdAt: 1,
  updatedAt: 5,
})
const live = (gs: StopGroup[]) => gs.filter((g) => !g.deleted)

describe('linkStops', () => {
  it('makes one group per name and city, the same on every device, without touching timestamps', () => {
    const trips = [old('a', 'Astoria', 'Blaha'), old('b', 'astoria', 'Tímár utca'), old('c', 'Tímár utca', 'Piac', 'Szeged')]
    const r1 = linkStops({ trips, lines: [], stops: [] }, () => undefined)
    const r2 = linkStops({ trips, lines: [], stops: [] }, () => undefined)
    expect(r1).toEqual(r2)
    expect(r1.stops).toHaveLength(5)
    expect(r1.trips.map((t) => t.updatedAt)).toEqual([5, 5, 5])
    const [a, b, c] = r1.trips as TransitTrip[]
    expect(a.fromStop).toEqual(b.fromStop)
    expect(b.toStop!.group).toBe(autoGroupId('Budapest', 'Tímár utca'))
    expect(c.fromStop!.group).not.toBe(b.toStop!.group)
    expect(linkStops({ trips: r1.trips, lines: [], stops: r1.stops }, () => undefined).trips).toEqual([])
  })

  it('links a name of several groups to the group on the trip line', () => {
    const g = (id: string, createdAt: number): StopGroup => ({ id, city: 'Budapest', title: '', names: [{ id: `${id}n`, name: 'Tímár utca', kind: 'other' }], createdAt, updatedAt: 1 })
    const line = { id: 'l', categoryId: 'cat-tram', city: 'Budapest', line: '4', stops: ['Tímár utca'], company: '', createdAt: 1, updatedAt: 1, stopRefs: { 'tímár utca': { group: 'g2', name: 'g2n' } } } satisfies SavedLine
    const r = linkStops({ trips: [old('a', 'Tímár utca', '')], lines: [], stops: [g('g1', 1), g('g2', 2)] }, () => line)
    expect((r.trips[0] as TransitTrip).fromStop).toEqual({ group: 'g2', name: 'g2n' })
  })
})

describe('saving city stops', () => {
  it('adds a new name to an existing group, or makes a new group named in the group field', async () => {
    await saveTrip(city('Astoria', 'Blaha'), d)
    const astoria = (await loadAll(d)).stops.find((g) => groupLabel(g) === 'Astoria')!
    const t = (await saveTrip(city('Astoria M', 'Deák', { fromGroup: { id: astoria.id, text: '' }, toGroup: { id: null, text: 'Deák Ferenc tér' } }), d)) as TransitTrip
    const ds = await loadAll(d)
    expect(t.fromStop!.group).toBe(astoria.id)
    expect(ds.stops.find((g) => g.id === astoria.id)!.names.map((x) => [x.name, x.kind])).toEqual([
      ['Astoria', 'other'],
      ['Astoria M', 'other'],
    ])
    const deak = ds.stops.find((g) => g.id === t.toStop!.group)!
    expect(deak.title).toBe('Deák Ferenc tér')
    expect(deak.names.map((x) => [x.name, x.kind])).toEqual([['Deák', 'other']])
    expect(live(ds.stops)).toHaveLength(3)
  })

  it('shows the picked name, counts statistics by group under the main name, and follows merges', async () => {
    const a = (await saveTrip(city('Astoria', 'Blaha'), d)) as TransitTrip
    const b = (await saveTrip(city('Astoria M', 'Blaha'), d)) as TransitTrip
    await mergeStopGroups(a.fromStop!.group, b.fromStop!.group, d)
    const ds = withStopNames(await loadAll(d))
    const groups = stopMap(ds.stops)
    const trips = ds.trips as TransitTrip[]
    expect(trips.map((t) => t.from).sort()).toEqual(['Astoria', 'Astoria M'])
    expect(new Set(trips.map((t) => routeKey(t, groups)![0].key)).size).toBe(1)
    expect(placeKeys(trips.find((t) => t.from === 'Astoria M')!, groups)[0].label).toBe('Astoria')
    const draft = tripToDraft(trips.find((t) => t.from === 'Astoria M')!, ds)
    expect(draft.fromGroup.id).toBe(a.fromStop!.group)
  })

  it('shows a renamed name on its trips', async () => {
    const a = (await saveTrip(city('Moszkva tér', 'Blaha'), d)) as TransitTrip
    const g = (await d.stops.get(a.fromStop!.group))!
    await d.stops.put({ ...g, names: [{ ...g.names[0], name: 'Széll Kálmán tér' }] })
    expect((withStopNames(await loadAll(d)).trips[0] as TransitTrip).from).toBe('Széll Kálmán tér')
  })

  it('links long-distance stations too, in groups of the trip city', async () => {
    const t = (await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-train', from: 'Budapest-Keleti', to: 'Szolnok' }, d)) as TransitTrip
    expect(t.fromStop).toBeTruthy()
    expect((await loadAll(d)).stops.map((g) => [g.city, groupLabel(g)]).sort()).toEqual([['', 'Budapest-Keleti'], ['', 'Szolnok']])
  })
})

describe('lines', () => {
  it('links city line stops, and a trip under another name of the group rides the line', async () => {
    const l = await saveLine({ categoryId: 'cat-metro', city: 'Budapest', company: '', line: 'M2', stops: ['Astoria', 'Blaha', 'Keleti'] }, d)
    expect(Object.keys(l.stopRefs!)).toEqual(['astoria', 'blaha', 'keleti'])
    const t = (await saveTrip(city('Astoria M', 'Keleti', { fromGroup: { id: l.stopRefs!.astoria.group, text: '' } }), d)) as TransitTrip
    const load = lineLoad(l, [t])
    expect(load.unmatched).toEqual([])
    expect(load.max).toBe(1)
    const long = await saveLine({ categoryId: 'cat-train', city: '', company: 'MÁV', line: '100', stops: ['Budapest', 'Szolnok'] }, d)
    expect(Object.keys(long.stopRefs!)).toEqual(['budapest', 'szolnok'])
  })
})

describe('split', () => {
  it('moves a name with the trips on the chosen lines into a group of its own', async () => {
    const a = (await saveTrip(city('Tímár utca', 'Flórián tér', { line: '1' }), d)) as TransitTrip
    const g = a.fromStop!.group
    const b = (await saveTrip(city('Tímár utca', 'Szentendre', { line: 'H5', fromGroup: { id: g, text: '' } }), d)) as TransitTrip
    const to = await splitStopName(g, b.fromStop!.name, ['H5'], d)
    const trips = (await loadAll(d)).trips as TransitTrip[]
    expect(trips.find((x) => x.id === a.id)!.fromStop!.group).toBe(g)
    expect(trips.find((x) => x.id === b.id)!.fromStop!.group).toBe(to!.id)
    expect(groupLabel((await d.stops.get(g))!)).toBe('Tímár utca')
  })
})

describe('dedupe on start', () => {
  it('links trips saved before 0.27', async () => {
    await d.trips.put(old('a', 'Astoria', 'Blaha'))
    await runDedupe(d)
    const ds = await loadAll(d)
    expect((ds.trips[0] as TransitTrip).fromStop?.group).toBe(autoGroupId('Budapest', 'Astoria'))
    expect(ds.trips[0].updatedAt).toBe(5)
    expect(dedupe(ds, 9).changed.trips).toEqual([])
  })
})

describe('linkStops keeps renamed auto groups', () => {
  it('an old name of a renamed auto group gets a group of its own', () => {
    const id = autoGroupId('Budapest', 'Moszkva tér')
    const renamed: StopGroup = { id, city: 'Budapest', title: '', names: [{ id: 'n1', name: 'Széll Kálmán tér', kind: 'other' }], createdAt: 0, updatedAt: 5 }
    const r = linkStops({ trips: [old('t1', 'Moszkva tér', 'Astoria')], lines: [], stops: [renamed] }, () => undefined)
    expect(r.stops.find((g) => g.id === id)).toBeUndefined()
    expect(r.trips[0].mode === 'transit' && r.trips[0].fromStop?.group).not.toBe(id)
  })
})

describe('linkStops after a lost alias', () => {
  it('puts a name lost to a newer copy of its group back, keeping the trip in that group', () => {
    const g: StopGroup = { id: 'g1', city: 'Budapest', title: '', names: [{ id: 'n1', name: 'Astoria', kind: 'other' }], createdAt: 1, updatedAt: 9 }
    const t: TransitTrip = { ...old('t1', 'Astoria M', 'Blaha'), fromStop: { group: 'g1', name: 'n2' } }
    const r = linkStops({ trips: [t], lines: [], stops: [g] }, () => undefined)
    const back = r.stops.find((x) => x.id === 'g1')
    expect(back?.names.map((x) => [x.id, x.name, x.kind])).toEqual([['n1', 'Astoria', 'other'], ['n2', 'Astoria M', 'other']])
    expect(r.trips[0].mode === 'transit' && r.trips[0].fromStop).toEqual({ group: 'g1', name: 'n2' })
  })
})

describe('splitStopName after a merge', () => {
  it('moves trips still pointing at the merged group', async () => {
    const a = await saveTrip(city('Astoria', 'Blaha'), d)
    const b = await saveTrip(city('Astoria M', 'Blaha'), d)
    const ga = (a as TransitTrip).fromStop!.group
    const ref = (b as TransitTrip).fromStop!
    await mergeStopGroups(ga, ref.group, d)
    const to = await splitStopName(ga, ref.name, null, d)
    const moved = (await d.trips.get(b.id)) as TransitTrip
    expect(moved.fromStop?.group).toBe(to!.id)
  })
})

describe('splitStopName on a line with several numbers', () => {
  it('moves the trips of every number sharing the saved line', async () => {
    await saveLine({ categoryId: 'cat-metro', city: 'Budapest', company: '', line: 'M2', stops: ['Astoria', 'Blaha', 'Keleti'], more: [{ line: 'M2E', stops: ['Astoria', 'Blaha'] }] }, d)
    const a = (await saveTrip(city('Astoria', 'Blaha'), d)) as TransitTrip
    const b = (await saveTrip(city('Astoria', 'Blaha', { line: 'M2E' }), d)) as TransitTrip
    const to = await splitStopName(a.fromStop!.group, a.fromStop!.name, ['M2'], d)
    expect(((await d.trips.get(a.id)) as TransitTrip).fromStop?.group).toBe(to!.id)
    expect(((await d.trips.get(b.id)) as TransitTrip).fromStop?.group).toBe(to!.id)
  })
})

describe('withStopNames on lines', () => {
  it('skips a rename onto another stop of the same line', () => {
    const g1: StopGroup = { id: 'g1', city: 'Budapest', title: '', names: [{ id: 'n1', name: 'Tímár utca', kind: 'other' }], createdAt: 1, updatedAt: 1 }
    const g2: StopGroup = { id: 'g2', city: 'Budapest', title: '', names: [{ id: 'n2', name: 'Tímár utca', kind: 'other' }], createdAt: 1, updatedAt: 1 }
    const l: SavedLine = {
      id: 'l1', categoryId: 'cat-bus', city: 'Budapest', company: '', line: '9', stops: ['Tímár utca', 'Kolosy tér', 'Tímár utca (H5)'],
      stopRefs: { 'tímár utca': { group: 'g1', name: 'n1' }, 'kolosy tér': { group: 'g3', name: 'n3' }, 'tímár utca (h5)': { group: 'g2', name: 'n2' } },
      createdAt: 1, updatedAt: 1,
    }
    const out = withStopNames({ trips: [], lines: [l], stops: [g1, g2] }).lines[0]
    expect(out.stops).toEqual(['Tímár utca', 'Kolosy tér', 'Tímár utca (H5)'])
    expect(Object.keys(out.stopRefs!)).toHaveLength(3)
  })
})

describe('linkStops after a split', () => {
  it('a trip synced with the pre-split ref follows the name into its new group', () => {
    const g: StopGroup = { id: 'g1', city: 'Budapest', title: '', names: [{ id: 'n1', name: 'Tímár utca', kind: 'other' }], createdAt: 1, updatedAt: 9 }
    const h: StopGroup = { id: 'g2', city: 'Budapest', title: '', names: [{ id: 'n2', name: 'Tímár utca (H5)', kind: 'other' }], createdAt: 9, updatedAt: 9 }
    const t: TransitTrip = { ...old('t1', 'Tímár utca (H5)', 'Blaha'), fromStop: { group: 'g1', name: 'n2' } }
    const r = linkStops({ trips: [t], lines: [], stops: [g, h] }, () => undefined)
    expect(r.stops.find((x) => x.id === 'g1')).toBeUndefined()
    expect(r.trips[0].mode === 'transit' && r.trips[0].fromStop).toEqual({ group: 'g2', name: 'n2' })
  })
})

describe('saveLine keeps untouched picks', () => {
  it('a stop shown with an old spelling keeps its picked name', async () => {
    await d.stops.put({ id: 'g2', city: 'Budapest', title: '', names: [{ id: 'n2', name: 'Tímár utca', kind: 'other' }], createdAt: 1, updatedAt: 1 })
    const draft = {
      categoryId: 'cat-bus', city: 'Budapest', company: '', line: '9', stops: ['Kolosy tér', 'Tímár utca (H5)'],
      stopRefs: { 'tímár utca (h5)': { group: 'g2', name: 'n2' } },
      stopPicks: { 'tímár utca (h5)': { id: 'g2', text: '' } },
    }
    const l = await saveLine(draft, d)
    expect(l.stopRefs?.['tímár utca (h5)']).toEqual({ group: 'g2', name: 'n2' })
    expect((await d.stops.get('g2'))?.names).toHaveLength(1)
  })
})

describe('saveLine in another city', () => {
  it('relinks untouched stops in the new city', async () => {
    await d.stops.put({ id: 'g2', city: 'Budapest', title: '', names: [{ id: 'n2', name: 'Fő tér', kind: 'other' }], createdAt: 1, updatedAt: 1 })
    const draft = {
      categoryId: 'cat-bus', city: 'Szeged', company: '', line: '9', stops: ['Fő tér', 'Dóm tér'],
      stopRefs: { 'fő tér': { group: 'g2', name: 'n2' } },
      stopPicks: { 'fő tér': { id: 'g2', text: '' } },
    }
    const l = await saveLine(draft, d)
    const g = await d.stops.get(l.stopRefs!['fő tér'].group)
    expect(g?.city).toBe('Szeged')
  })
})

describe('stops in other cities', () => {
  const z72 = (extra: Partial<TripDraft> = {}): TripDraft => ({ ...emptyDraft('transit'), categoryId: 'cat-train', city: 'Budapest', line: 'Z72', from: 'Keleti', to: 'Gödöllő', ...extra })
  it('saves a stop in the city set for it and keeps it there on the next edit', async () => {
    const t = (await saveTrip(z72({ toGroup: { id: null, text: '', city: 'Gödöllő' } }), d)) as TransitTrip
    const ds = await loadAll(d)
    const to = ds.stops.find((g) => g.id === t.toStop!.group)!
    const from = ds.stops.find((g) => g.id === t.fromStop!.group)!
    expect([from.city, to.city]).toEqual(['Budapest', 'Gödöllő'])
    const draft = tripToDraft(t, ds)
    expect(draft.toGroup).toEqual({ id: to.id, text: '', city: 'Gödöllő' })
    expect(draft.fromGroup).toEqual({ id: from.id, text: '' })
    const again = (await saveTrip({ ...draft, city: 'Vác' }, d)) as TransitTrip
    expect(again.toStop!.group).toBe(to.id)
  })
})

describe('only stop ids are stored (format 7)', () => {
  it('drops the name of a trip end that has a stop, and shows it again from the stop', async () => {
    const t = await saveTrip(city('Astoria', ''), d)
    const raw = (await d.trips.get(t.id)) as TransitTrip
    expect(raw.fromStop).toBeTruthy()
    expect('from' in raw).toBe(false)
    expect(raw.to).toBe('')
    const shown = withStopNames(await loadAll(d)).trips[0] as TransitTrip
    expect(shown.from).toBe('Astoria')
  })

  it('strips stop names of trips written in any way, e.g. from sync', async () => {
    await d.trips.put({ ...old('x', 'Blaha', 'Deák'), fromStop: { group: 'g', name: 'n' } } as TransitTrip)
    const raw = (await d.trips.get('x')) as TransitTrip
    expect('from' in raw).toBe(false)
    expect(raw.to).toBe('Deák')
    expect(storedTrip({ mode: 'car', from: 'a', fromStop: 1 })).toEqual({ mode: 'car', from: 'a', fromStop: 1 })
  })

  it('links a stripped trip end by its stop and keeps it', () => {
    const groups: StopGroup[] = [{ id: 'g', city: 'Budapest', title: '', names: [{ id: 'n', name: 'Blaha', kind: 'other' }], createdAt: 1, updatedAt: 1 }]
    const trip = storedTrip({ ...old('x', 'Blaha', ''), fromStop: { group: 'g', name: 'n' } })
    expect(linkStops({ trips: [trip], lines: [], stops: groups }, () => undefined).trips).toEqual([])
    expect((withStopNames({ trips: [trip], lines: [], stops: groups }).trips[0] as TransitTrip).from).toBe('Blaha')
  })
})

describe('createStop', () => {
  it('creates a stop right away, in a new group or as another name of an existing one', async () => {
    const a = (await createStop('Gödöllő', 'Szabadság tér', { id: null, text: 'Szabadság tér' }, d))!
    const b = (await createStop('Gödöllő', 'Gödöllő, Szabadság tér', { id: a.group, text: '' }, d))!
    const g = (await d.stops.get(a.group))!
    expect(g.city).toBe('Gödöllő')
    expect(b.group).toBe(a.group)
    expect(g.names.map((x) => [x.name, x.kind])).toEqual([
      ['Szabadság tér', 'other'],
      ['Gödöllő, Szabadság tér', 'other'],
    ])
  })
})

describe('linkStops on trips with only a stop', () => {
  const g = (id: string, names: [string, string, 'other' | 'legacy'][]): StopGroup => ({ id, city: 'Budapest', title: '', names: names.map(([nid, name, kind]) => ({ id: nid, name, kind })), createdAt: 1, updatedAt: 1 })
  const trip = (name: string) => storedTrip({ ...old('x', '', ''), fromStop: { group: 'a', name } })
  it('follows a name moved to another group by its id', () => {
    const stops = [g('a', [['a1', 'Astoria', 'other']]), g('b', [['b1', 'Astoria M', 'other']])]
    expect((linkStops({ trips: [trip('b1')], lines: [], stops }, () => undefined).trips[0] as TransitTrip).fromStop).toEqual({ group: 'b', name: 'b1' })
  })
  it('keeps the stop under its main name when the picked name is gone', () => {
    const stops = [g('a', [['a1', 'Astoria', 'other']])]
    const r = linkStops({ trips: [trip('gone')], lines: [], stops }, () => undefined)
    expect((r.trips[0] as TransitTrip).fromStop).toEqual({ group: 'a', name: 'a1' })
    expect((withStopNames({ trips: [trip('gone')], lines: [], stops }).trips[0] as TransitTrip).from).toBe('Astoria')
  })
})

describe('stop group titles and tidying (0.30.1)', () => {
  const g = (id: string, names: [string, string, 'other' | 'legacy'][], more: Partial<StopGroup> = {}): StopGroup => ({
    id,
    city: 'Budapest',
    title: names[0]?.[1] ?? '',
    names: names.map(([nid, name, kind]) => ({ id: nid, name, kind })),
    createdAt: 1,
    updatedAt: 1,
    ...more,
  })
  const trip = (id: string, group: string, name: string) => storedTrip({ ...old(id, '', ''), fromStop: { group, name } })

  it('turns the old main name into the title and an other name', () => {
    const r = { id: 'a', city: 'Budapest', names: [{ id: 'a0', name: 'Astoria M', kind: 'other' }, { id: 'a1', name: 'Astoria', kind: 'main' }] }
    upgradeStopGroup(r)
    expect(r).toMatchObject({ title: 'Astoria', names: [{ kind: 'other' }, { kind: 'other' }] })
  })

  it('numbers a title already taken in the city, but not in another city', () => {
    const stops = [g('a', [['a1', 'Astoria', 'other']]), g('b', [['b1', 'Astoria', 'other']], { city: 'Szeged' })]
    expect(freeTitle(stops, 'Budapest', 'Astoria')).toBe('Astoria (2)')
    expect(freeTitle(stops, 'Budapest', 'Astoria', 'a')).toBe('Astoria')
    expect(freeTitle(stops, 'Gödöllő', 'Astoria')).toBe('Astoria')
  })

  it('drops unused names, deletes empty groups and numbers repeated titles', () => {
    const stops = [
      g('a', [['a1', 'Astoria', 'other'], ['a2', 'Astoria M', 'legacy']]),
      g('b', [['b1', 'Blaha', 'other']]),
      g('c', [['c1', 'Astoria', 'other']], { createdAt: 2 }),
    ]
    const line = { id: 'l', deleted: false, stopRefs: { astoria: { group: 'c', name: 'c1' } } } as unknown as SavedLine
    const out = new Map(tidyStops({ trips: [trip('t', 'a', 'a1')], lines: [line], stops }, 10).map((x) => [x.id, x]))
    expect(out.get('a')?.names.map((x) => x.id)).toEqual(['a1'])
    expect(out.get('b')?.deleted).toBe(true)
    expect(out.get('c')?.title).toBe('Astoria (2)')
  })

  it('brings back the group a merged group went into when a trip synced later still uses the merged one', () => {
    const stops = [g('a', [], { deleted: true, mergedInto: 'b' }), g('b', [['a1', 'Astoria', 'other']], { deleted: true, updatedAt: 5 })]
    const r = linkStops({ trips: [trip('t', 'a', 'a1')], lines: [], stops }, () => undefined)
    expect(r.stops.find((x) => x.id === 'b')).toMatchObject({ deleted: undefined })
  })

  it('brings back a group deleted as unused when a trip synced later uses it', () => {
    const stops = [g('a', [['a1', 'Astoria', 'other']], { deleted: true, updatedAt: 5 })]
    const r = linkStops({ trips: [trip('t', 'a', 'a1')], lines: [], stops }, () => undefined)
    expect(r.stops.find((x) => x.id === 'a')).toMatchObject({ deleted: undefined, updatedAt: 6 })
    expect((r.trips[0] ?? trip('t', 'a', 'a1')) as TransitTrip).toMatchObject({ fromStop: { group: 'a', name: 'a1' } })
  })
})

describe('tidying after a save', () => {
  it('brings back a stop made in the new-stop window and cleaned up before the trip was saved', async () => {
    const b = (await createStop('Budapest', 'Deák', { id: null, text: 'Deák tér' }, d))!
    await runDedupe(d)
    expect((await d.stops.get(b.group))?.deleted).toBe(true)
    const t = (await saveTrip({ ...city('Deák', 'Blaha'), fromGroup: { id: b.group, text: '' } }, d)) as TransitTrip
    expect(t.fromStop).toEqual(b)
    expect(await d.stops.get(b.group)).toMatchObject({ deleted: undefined, title: 'Deák tér' })
  })

  it('deletes the stop a trip no longer uses once the trip is saved', async () => {
    const a = (await saveTrip(city('Astoria', 'Blaha'), d)) as TransitTrip
    const b = (await createStop('Budapest', 'Deák', { id: null, text: '' }, d))!
    await saveTrip({ ...tripToDraft(a, await loadAll(d)), from: 'Deák', fromGroup: { id: b.group, text: '' } } as TripDraft, d)
    const ds = await loadAll(d)
    expect(live(ds.stops).map(groupLabel).sort()).toEqual(['Blaha', 'Deák'])
  })
})

describe('merging groups of two cities', () => {
  it('keeps a name spelled the same once, and its trips find it', async () => {
    const a = (await saveTrip(city('Kossuth utca', 'Blaha'), d)) as TransitTrip
    const b = (await saveTrip(city('Kossuth  utca', 'Fő tér', { city: 'Gödöllő' }), d)) as TransitTrip
    await mergeStopGroups(a.fromStop!.group, b.fromStop!.group, d)
    const ds = withStopNames(await loadAll(d))
    const g = ds.stops.find((x) => x.id === a.fromStop!.group)!
    expect(g.names.map((x) => x.name)).toEqual(['Kossuth utca'])
    const groups = stopMap(ds.stops)
    const moved = ds.trips.find((t) => t.id === b.id) as TransitTrip
    expect(resolveStop(groups, moved.fromStop)?.name?.id).toBe(g.names[0].id)
    expect(moved.from).toBe('Kossuth utca')
    expect(moved.fromStop).toEqual({ group: g.id, name: g.names[0].id })
    await d.stops.put({ ...g, names: [{ ...g.names[0], name: 'Kossuth Lajos utca' }] })
    const renamed = withStopNames(await loadAll(d)).trips.find((t) => t.id === b.id) as TransitTrip
    expect(renamed.from).toBe('Kossuth Lajos utca')
    const to = await splitStopName(g.id, g.names[0].id, null, d)
    expect(((await d.trips.get(b.id)) as TransitTrip).fromStop?.group).toBe(to!.id)
  })

  it('finds the kept name for a trip synced later with the dropped one', async () => {
    const a = (await saveTrip(city('Kossuth utca', 'Blaha'), d)) as TransitTrip
    const b = (await saveTrip(city('Kossuth utca', 'Fő tér', { city: 'Gödöllő' }), d)) as TransitTrip
    await mergeStopGroups(a.fromStop!.group, b.fromStop!.group, d)
    const groups = stopMap(await d.stops.toArray())
    expect(resolveStop(groups, b.fromStop)?.name?.id).toBe(a.fromStop!.name)
  })
})
