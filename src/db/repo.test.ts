import { vehicleStats } from '../lib/stats'
import { beforeEach, describe, expect, it } from 'vitest'
import { exportCsv, exportJson, parseBackup } from '../lib/backup'
import { TripsDb } from './db'
import { dedupe } from './merge'
import {
  deleteField,
  emptyDraft,
  emptyField,
  loadAll,
  mergeIntoLocal,
  renamePerson,
  saveField,
  saveTrip,
  tripToDraft,
  updateVehicleType,
  updateVehicleUnit,
} from './repo'
import type { TransitTrip, Dataset } from './types'

let d: TripsDb
let n = 0
beforeEach(async () => {
  d = new TripsDb(`test-${n++}`)
  await d.open()
})

const live = <T extends { deleted?: boolean }>(xs: T[]) => xs.filter((x) => !x.deleted)

describe('saveTrip', () => {
  it('reuses vehicles per mode and subtype and never mixes modes', async () => {
    const city = { ...emptyDraft('transit'), categoryId: 'cat-tram' as const, manufacturer: 'Ganz', model: 'CSMG', licence: '1301' }
    const t1 = await saveTrip(city, d)
    const t2 = await saveTrip({ ...city, licence: '1301 ' }, d)
    await saveTrip({ ...city, categoryId: 'cat-bus' }, d)
    await saveTrip({ ...emptyDraft('car'), manufacturer: 'ganz', model: 'csmg', licence: '1301' }, d)
    const ds = await loadAll(d)
    expect(ds.vehicleTypes.map((t) => t.pool).sort()).toEqual(['bus', 'car', 'tram'])
    expect(ds.vehicleUnits).toHaveLength(3)
    expect(t1.vehicleUnitId).toBe(t2.vehicleUnitId)
  })

  it('adds the driver of a personal car to the companions', async () => {
    const t = await saveTrip(
      { ...emptyDraft('car'), carType: 'personal', driver: 'Anna', companions: ['Béla', 'anna '] },
      d,
    )
    const ds = await loadAll(d)
    expect(ds.people.map((p) => p.name).sort()).toEqual(['Anna', 'Béla'])
    expect(t.mode === 'car' && t.driverId).toBe(t.companionIds[0])
    expect(t.companionIds).toHaveLength(2)
    expect(tripToDraft(t, ds).companions).toEqual(['Béla'])
  })

  it('calculates duration unless entered manually', async () => {
    const base = { ...emptyDraft('transit'), departureTime: '23:50', arrivalTime: '00:20' }
    expect((await saveTrip(base, d)).durationMin).toBe(30)
    expect((await saveTrip({ ...base, durationMin: 45, durationManual: true }, d)).durationMin).toBe(45)
    expect((await saveTrip({ ...base, durationMin: null, durationManual: true }, d)).durationMin).toBeNull()
  })

  it('stores no manual flags; a duration equal to the calculated one follows the times when edited', async () => {
    const base = { ...emptyDraft('transit'), departureTime: '10:00', arrivalTime: '10:30' }
    const typedSame = await saveTrip({ ...base, durationMin: 30, durationManual: true }, d)
    expect(typedSame).not.toHaveProperty('durationManual')
    const ds = await loadAll(d)
    expect(tripToDraft(typedSame, ds).durationManual).toBe(false)
    expect(tripToDraft(await saveTrip({ ...base, durationMin: 45, durationManual: true }, d), ds).durationManual).toBe(true)
    expect(tripToDraft(await saveTrip({ ...base, durationMin: null, durationManual: true }, d), ds).durationManual).toBe(true)
    expect(tripToDraft(await saveTrip({ ...base, departureTime: '', arrivalTime: '' }, d), ds).durationManual).toBe(false)
  })

  it('drops the old manual flags of synced records', async () => {
    const t = { ...(await saveTrip({ ...emptyDraft('transit'), departureTime: '10:00', arrivalTime: '10:30' }, d)), durationManual: true, updatedAt: Date.now() + 1000 }
    await mergeIntoLocal({ trips: [t], vehicleTypes: [], vehicleUnits: [], people: [], flights: [], airports: [], lines: [], places: [], stops: [], categories: [], fields: [] }, d)
    expect((await loadAll(d)).trips[0]).not.toHaveProperty('durationManual')
  })
})

describe('bus body types', () => {
  it('treat standard and articulated versions as separate types, only for buses and trolleybuses', async () => {
    const bus = { ...emptyDraft('transit'), categoryId: 'cat-bus' as const, manufacturer: 'Mercedes', model: 'Citaro' }
    await saveTrip({ ...bus, bodyType: 'standard' }, d)
    await saveTrip({ ...bus, bodyType: 'articulated' }, d)
    await saveTrip({ ...bus, bodyType: 'Double decker' }, d)
    await saveTrip({ ...bus, categoryId: 'cat-tram', bodyType: 'articulated' }, d)
    await saveTrip({ ...bus, categoryId: 'cat-trolleybus', bodyType: 'articulated' }, d)
    const types = (await loadAll(d)).vehicleTypes
    expect(types.map((t) => t.bodyType).sort()).toEqual(['', 'Double decker', 'articulated', 'articulated', 'standard'])
  })
})

describe('extra fields', () => {
  it('saves trimmed values and drops empty ones', async () => {
    const t = await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-hev', extras: { a: ' 2 ', b: '' } }, d)
    expect((t as TransitTrip).extras).toEqual({ a: '2' })
    const none = await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-hev', extras: { b: ' ' } }, d)
    expect((none as TransitTrip).extras).toBeUndefined()
  })
  it('lists values per reg. number', async () => {
    const hev = { ...emptyDraft('transit'), categoryId: 'cat-hev' as const, manufacturer: 'MÁV', model: 'MIX', licence: '912' }
    await saveTrip({ ...hev, extras: { seat: 'Barna', car: '1' } }, d)
    await saveTrip({ ...hev, extras: { seat: 'Barna', car: '2' } }, d)
    await saveTrip({ ...hev, extras: { seat: 'zöld' } }, d)
    const unit = vehicleStats(await loadAll(d))[0].units[0]
    const by = new Map(unit.extras.map((x) => [x.id, x.items]))
    expect(by.get('seat')!.map((a) => [a.label, a.count])).toEqual([['Barna', 2], ['zöld', 1]])
    expect(by.get('car')!.map((a) => a.label).sort()).toEqual(['1', '2'])
  })
  it('deleting a field removes its values from trips', async () => {
    const f = await saveField({ ...emptyField(), name: 'Kocsi', all: true }, d)
    await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-hev', extras: { [f.id]: '2', other: 'x' } }, d)
    await deleteField(f.id, d)
    const ds = await loadAll(d)
    expect((ds.trips[0] as TransitTrip).extras).toEqual({ other: 'x' })
    expect(ds.fields[0].deleted).toBe(true)
  })
  it('upgrades HÉV values synced from 0.30.1', async () => {
    const old = { ...(await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-hev' }, d)), id: 'old', carriage: '2', seatColor: 'brown' } as unknown as TransitTrip
    const merged = await mergeIntoLocal({ trips: [old], vehicleTypes: [], vehicleUnits: [], people: [], flights: [], airports: [], lines: [], places: [], stops: [], categories: [] } as unknown as Dataset, d)
    expect(merged.trips.find((t) => t.id === 'old')).toMatchObject({ extras: { 'field-carriage': '2', 'field-seat-color': 'Barna' } })
    expect(merged.trips.find((t) => t.id === 'old')).not.toHaveProperty('carriage')
    expect(live(merged.fields).map((f) => [f.name, f.all])).toEqual([['Kocsi', true], ['Ülés színe', true]])
  })
})

describe('renames merge duplicates', () => {
  it('merges vehicle types and relinks trips', async () => {
    const a = await saveTrip({ ...emptyDraft('transit'), manufacturer: 'Ikarus', model: '280', licence: 'ABC-123' }, d)
    const b = await saveTrip({ ...emptyDraft('transit'), manufacturer: 'Ikarsu', model: '280', licence: 'ABC123' }, d)
    const ds = await loadAll(d)
    const typo = ds.vehicleTypes.find((t) => t.manufacturer === 'Ikarsu')!
    await updateVehicleType(typo.id, 'Ikarus', '280', '', d)
    const after = await loadAll(d)
    expect(live(after.vehicleTypes)).toHaveLength(1)
    expect(live(after.vehicleUnits)).toHaveLength(1)
    const ids = after.trips.filter((t) => t.id === a.id || t.id === b.id).map((t) => t.vehicleUnitId)
    expect(new Set(ids).size).toBe(1)
  })

  it('moves a licence to another type', async () => {
    await saveTrip({ ...emptyDraft('transit'), manufacturer: 'Solaris', model: 'Urbino', licence: 'X1' }, d)
    await saveTrip({ ...emptyDraft('transit'), manufacturer: 'Mercedes', model: 'Citaro', licence: 'Y1' }, d)
    const ds = await loadAll(d)
    const sol = ds.vehicleTypes.find((t) => t.manufacturer === 'Solaris')!
    const y1 = ds.vehicleUnits.find((u) => u.licence === 'Y1')!
    await updateVehicleUnit(y1.id, { vehicleTypeId: sol.id }, d)
    const after = await loadAll(d)
    expect(after.vehicleUnits.find((u) => u.id === y1.id)!.vehicleTypeId).toBe(sol.id)
  })

  it('merges people', async () => {
    await saveTrip({ ...emptyDraft('transit'), companions: ['Kati', 'Katalin'] }, d)
    const ds = await loadAll(d)
    await renamePerson(ds.people.find((p) => p.name === 'Katalin')!.id, 'kati', d)
    const after = await loadAll(d)
    expect(live(after.people)).toHaveLength(1)
    expect(after.trips[0].companionIds).toHaveLength(1)
  })
})

describe('sync merge', () => {
  it('keeps the newest version, honours tombstones and dedupes offline duplicates', async () => {
    const local = await saveTrip({ ...emptyDraft('transit'), line: '4', companions: ['Anna'] }, d)
    const remote: Dataset = {
      categories: [],
      fields: [],
      trips: [
        { ...(local as TransitTrip), line: '6', updatedAt: local.updatedAt + 1000, companionIds: ['remote-anna'] },
        { ...local, id: 'gone', deleted: true, updatedAt: 1 },
      ],
      vehicleTypes: [],
      vehicleUnits: [],
      people: [{ id: 'remote-anna', name: 'Anna', createdAt: 0, updatedAt: 0 }],
      flights: [],
      airports: [],
      lines: [],
      places: [],
      stops: [],
    }
    await mergeIntoLocal(remote, d)
    const ds = await loadAll(d)
    const t = ds.trips.find((x) => x.id === local.id)!
    expect(t.mode === 'transit' && t.line).toBe('6')
    expect(live(ds.people).map((p) => p.id)).toEqual(['remote-anna'])
    expect(t.companionIds).toEqual(['remote-anna'])
    expect(ds.trips.find((x) => x.id === 'gone')?.deleted).toBe(true)
  })

  it('moves old mode/subtype vehicle types into pools and merges the duplicates this creates', async () => {
    const old = (id: string, mode: string, subtype: string) => ({ id, mode, subtype, manufacturer: 'Stadler', model: 'FLIRT', bodyType: '', createdAt: 1, updatedAt: 1 })
    const unit = (id: string, vehicleTypeId: string) => ({ id, vehicleTypeId, licence: '415 001', createdAt: 1, updatedAt: 1 })
    const remote = {
      trips: [],
      vehicleTypes: [old('t1', 'city', 'commuter'), old('t2', 'long', 'train'), old('t3', 'city', 'tram')],
      vehicleUnits: [unit('u1', 't1'), unit('u2', 't2'), unit('u3', 't3')],
      people: [],
      flights: [],
      airports: [],
      lines: [],
      places: [],
      stops: [],
    } as unknown as Dataset
    await mergeIntoLocal(remote, d)
    const ds = await loadAll(d)
    expect(live(ds.vehicleTypes).map((t) => t.pool).sort()).toEqual(['rail', 'tram'])
    expect(live(ds.vehicleTypes).every((t) => !('mode' in t) && !('subtype' in t))).toBe(true)
    expect(live(ds.vehicleUnits)).toHaveLength(2)
  })

  it('dedupe is a no-op on clean data', async () => {
    await saveTrip({ ...emptyDraft('car'), driver: 'A', manufacturer: 'Skoda', model: 'Octavia' }, d)
    const { changed } = dedupe(await loadAll(d))
    expect(Object.values(changed).flat()).toHaveLength(0)
  })
})

describe('long-distance trips', () => {
  const draft = () => ({
    ...emptyDraft('transit'),
    categoryId: 'cat-train',
    company: 'MÁV',
    line: 'Hernád',
    number: '560',
    from: 'Budapest-Keleti',
    to: 'Miskolc-Tiszai',
    distanceKm: 183,
    kmManual: true,
    departureTime: '23:00',
    arrivalTime: '23:50',
    actualDeparture: '23:05',
    actualArrival: '00:10',
    manufacturer: 'Siemens',
    model: 'Taurus',
    licence: '470 001',
  })

  it('stores scheduled and actual durations and a signed delay', async () => {
    const t = await saveTrip(draft(), d)
    expect(t).toMatchObject({ mode: 'transit', durationMin: 50, actualDurationMin: 65, delayMin: 20 })
    const early = await saveTrip({ ...draft(), actualArrival: '23:46' }, d)
    expect(early.mode === 'transit' && early.delayMin).toBe(-4)
    const manual = await saveTrip({ ...draft(), actualDurationMin: 70, actualDurationManual: true }, d)
    expect(manual.mode === 'transit' && manual.actualDurationMin).toBe(70)
  })

  it('shares one physical vehicle between city and long-distance trips of the same pool', async () => {
    const flirt = { manufacturer: 'Stadler', model: 'FLIRT', licence: '415 001' }
    const ic = await saveTrip({ ...draft(), ...flirt }, d)
    const hev = await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-hev', ...flirt }, d)
    const metro = await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-metro', ...flirt }, d)
    const coach = await saveTrip({ ...draft(), categoryId: 'cat-coach', manufacturer: 'Mercedes', model: 'Citaro', licence: 'ABC-123' }, d)
    const bus = await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-bus', manufacturer: 'Mercedes', model: 'Citaro', licence: 'abc 123' }, d)
    await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-tram', ...flirt }, d)
    expect(hev.vehicleUnitId).toBe(ic.vehicleUnitId)
    expect(metro.vehicleUnitId).toBe(ic.vehicleUnitId)
    expect(bus.vehicleUnitId).toBe(coach.vehicleUnitId)
    const ds = await loadAll(d)
    expect(ds.vehicleTypes.map((t) => t.pool).sort()).toEqual(['bus', 'rail', 'tram'])
  })

  it('round-trips through the edit draft', async () => {
    const t = await saveTrip(draft(), d)
    const ds = await loadAll(d)
    const back = tripToDraft(t, ds)
    expect(back).toMatchObject({ categoryId: 'cat-train', line: 'Hernád', number: '560', actualArrival: '00:10', licence: '470 001', distanceKm: 183 })
    const again = await saveTrip({ ...back, actualArrival: '23:50' }, d)
    expect(again.id).toBe(t.id)
    expect(again.mode === 'transit' && again.delayMin).toBe(0)
  })

  it('is kept by JSON backup and exported to CSV', async () => {
    await saveTrip(draft(), d)
    const ds = await loadAll(d)
    expect(parseBackup(exportJson(ds)).trips).toHaveLength(1)
    const csv = exportCsv(ds)
    expect(csv.split('\n')[0]).toContain('actual_arrival')
    expect(csv).toContain('Hernád')
  })
})
