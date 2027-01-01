import { beforeEach, describe, expect, it } from 'vitest'
import { exportFlightsCsv, exportJson, parseBackup } from '../lib/backup'
import { flightStats, longestFlights } from '../lib/flightStats'
import { flightAirborne } from '../lib/flights'
import { peopleStats, vehicleStats } from '../lib/stats'
import { TripsDb } from './db'
import { dedupe } from './merge'
import { emptyDraft, emptyFlightDraft, flightToDraft, loadAll, mergeIntoLocal, renamePerson, saveCustomAirport, saveFlight, saveTrip, type FlightDraft } from './repo'

let d: TripsDb
let n = 0
beforeEach(async () => {
  d = new TripsDb(`flights-${n++}`)
  await d.open()
})

const bud = { from: 'BUD', fromCountry: 'HU', fromTz: 'Europe/Budapest' }
const draft = (over: Partial<FlightDraft> = {}): FlightDraft => ({
  ...emptyFlightDraft(),
  ...bud,
  to: 'LTN',
  toCountry: 'GB',
  toTz: 'Europe/London',
  date: '2026-07-01',
  airline: 'Wizz Air',
  flightNumber: 'w6 2201',
  ...over,
  times: { ...emptyFlightDraft().times, schedDep: '06:00', schedArr: '07:50', pushback: '06:10', takeoff: '06:25', landing: '07:45', blocksOn: '07:55', ...over.times },
})

describe('saveFlight', () => {
  it('keeps typed durations over the calculated ones and restores them in the form', async () => {
    const f = await saveFlight({ ...draft(), durations: { sched: '', actual: '2:50', flight: 'x' } }, 1450, d)
    expect(f.actualDurationMin).toBe(170)
    expect(f.flightTimeMin).toBe(140)
    expect(f).not.toHaveProperty('manualDurations')
    expect(flightToDraft(f, await loadAll(d)).durations).toEqual({ sched: '', actual: '2:50', flight: '' })
  })

  it('treats a typed duration equal to the calculated one as the calculated one', async () => {
    const f = await saveFlight({ ...draft(), durations: { sched: '2:50', actual: '', flight: '' } }, 1450, d)
    expect(flightToDraft(f, await loadAll(d))).toMatchObject({ durations: { sched: '', actual: '', flight: '' }, noDefault: [] })
  })

  it('saves no duration for a cleared calculated one, and keeps it cleared in the form', async () => {
    const f = await saveFlight({ ...draft(), noDefault: ['flight'] }, 1450, d)
    expect(f.flightTimeMin).toBeNull()
    expect(flightAirborne(f)).toBe(f.schedDurationMin)
    expect(flightToDraft(f, await loadAll(d)).noDefault).toEqual(['flight'])
  })

  it('stores UTC instants, durations and delays and keeps aircraft in their own pool', async () => {
    const f = await saveFlight({ ...draft(), manufacturer: 'Airbus', model: 'A321neo', licence: 'ha-lvb', companions: ['Anna'] }, 1450, d)
    expect(f.flightNumber).toBe('W6 2201')
    expect(f.utc.schedDep).toBe(Date.UTC(2026, 6, 1, 4, 0))
    expect(f.schedDurationMin).toBe(170)
    expect(f.actualDurationMin).toBe(165)
    expect(f.flightTimeMin).toBe(140)
    expect(f.depDelayMin).toBe(10)
    expect(f.arrDelayMin).toBe(5)
    expect(f.distanceKm).toBe(1450)
    await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-bus', manufacturer: 'Airbus', model: 'A321neo', licence: 'HA-LVB' }, d)
    const ds = await loadAll(d)
    expect(ds.vehicleTypes.map((v) => v.pool).sort()).toEqual(['air', 'bus'])
    const air = vehicleStats(ds).find((v) => v.type.pool === 'air')!
    expect(air.count).toBe(1)
    expect(air.km).toBe(1450)
    expect(air.units[0].airlines[0].label).toBe('Wizz Air')
    expect(air.units[0].routes[0].label).toBe('BUD–LTN')
    const anna = peopleStats(ds.trips, ds.people, ds.flights).find((p) => p.person.name === 'Anna')!
    expect(anna.count).toBe(0)
    expect(anna.flights.count).toBe(1)
    expect(anna.flights.minutes).toBe(165)
  })

  it('counts car trips apart from other trips, for the driver too', async () => {
    const car = { ...emptyDraft('car'), date: '2026-07-01', departureTime: '10:00', arrivalTime: '11:00' }
    await saveTrip({ ...car, carType: 'personal', driver: 'Béla', companions: ['Anna'] }, d)
    await saveTrip({ ...car, carType: 'taxi', companions: ['Anna'] }, d)
    await saveTrip({ ...emptyDraft('transit'), date: '2026-07-01', categoryId: 'cat-bus', departureTime: '10:00', arrivalTime: '10:20', companions: ['Anna'] }, d)
    const ds = await loadAll(d)
    const [anna, bela] = ['Anna', 'Béla'].map((n) => peopleStats(ds.trips, ds.people).find((p) => p.person.name === n)!)
    expect([anna.count, anna.minutes, anna.cars.count, anna.cars.minutes, anna.perMode.car]).toEqual([1, 20, 2, 120, 2])
    expect([bela.count, bela.cars.count, bela.driven]).toEqual([0, 1, 1])
  })

  it('keeps a typed distance and round-trips through the draft', async () => {
    const f = await saveFlight({ ...draft(), distanceKm: 1500, distanceManual: true, travelClass: 'business', seatType: 'aisle', seat: '3c' }, 1450, d)
    expect(f.distanceKm).toBe(1500)
    const ds = await loadAll(d)
    const back = flightToDraft(f, ds)
    expect(back.seat).toBe('3C')
    expect(back.travelClass).toBe('business')
    const again = await saveFlight(back, 1450, d)
    expect(again.id).toBe(f.id)
    expect(again.distanceKm).toBe(1500)
  })

  it('relinks flight companions when people are merged', async () => {
    await saveTrip({ ...emptyDraft('transit'), companions: ['Anna'] }, d)
    await saveFlight({ ...draft(), companions: ['Ana'] }, null, d)
    const ds = await loadAll(d)
    await renamePerson(ds.people.find((p) => p.name === 'Ana')!.id, 'Anna', d)
    const after = await loadAll(d)
    const alive = after.people.filter((p) => !p.deleted)
    expect(alive).toHaveLength(1)
    expect(after.flights[0].companionIds).toEqual([alive[0].id])
    expect(dedupe(after).changed.flights).toHaveLength(0)
  })

  it('stores flights relinked to an older duplicate person arriving by sync', async () => {
    await saveFlight({ ...draft(), companions: ['Anna'] }, null, d)
    const remoteAnna = { id: 'remote-anna', name: 'Anna', createdAt: 0, updatedAt: 0 }
    await mergeIntoLocal({ trips: [], vehicleTypes: [], vehicleUnits: [], people: [remoteAnna], flights: [], airports: [], lines: [], places: [], stops: [], categories: [], fields: [] }, d)
    expect((await loadAll(d)).flights[0].companionIds).toEqual(['remote-anna'])
  })

  it('merges custom airports by code and keeps flights in backups', async () => {
    await saveCustomAirport({ code: 'xyz', name: 'Test', city: '', country: 'HU', tz: 'Europe/Budapest', lat: null, lon: null }, d)
    await saveCustomAirport({ code: 'XYZ', name: 'Test 2', city: '', country: 'HU', tz: 'Europe/Budapest', lat: null, lon: null }, d)
    await saveFlight(draft(), null, d)
    const ds = await loadAll(d)
    expect(ds.airports).toHaveLength(1)
    expect(ds.airports[0].name).toBe('Test 2')
    const back = parseBackup(exportJson(ds))
    expect(back.flights).toHaveLength(1)
    expect(back.airports).toHaveLength(1)
    const csv = exportFlightsCsv(ds).split('\n')
    expect(csv[0]).toContain('blocks_on')
    expect(csv[1]).toContain('W6 2201')
  })
})

describe('flightStats', () => {
  it('counts countries once per flight, splits domestic and international, and ranks delays', async () => {
    const a = await saveFlight(draft(), 1450, d)
    const b = await saveFlight(
      draft({ to: 'DEB', toCountry: 'HU', toTz: 'Europe/Budapest', airline: 'Malév', flightNumber: 'MA 1', times: { ...emptyFlightDraft().times, schedDep: '10:00', schedArr: '10:40', blocksOn: '11:40' } }),
      200,
      d,
    )
    const c = await saveFlight(draft({ from: 'LTN', fromCountry: 'GB', fromTz: 'Europe/London', to: 'BUD', toCountry: 'HU', toTz: 'Europe/Budapest', airline: 'Wizz Air' }), 1450, d)
    const s = flightStats([a, b, c], () => null)
    expect(s.total.count).toBe(3)
    expect(s.domestic).toBe(1)
    expect(s.international).toBe(2)
    expect(s.countries.find((x) => x.key === 'HU')!.count).toBe(3)
    expect(s.countries.find((x) => x.key === 'GB')!.count).toBe(2)
    expect(s.continents).toEqual([expect.objectContaining({ key: 'EU', count: 3 })])
    expect(s.routes.find((r) => r.key === 'BUD–LTN')!.count).toBe(2)
    expect(s.total.km).toBe(3100)
    expect(s.delays.late).toBe(1)
    expect(s.delays.biggest[0].id).toBe(b.id)
    expect(s.delays.byAirline[0].label).toBe('Malév')
    expect(longestFlights([a, b, c], 'distance').map((x) => x.route)).toEqual(['BUD–LTN', 'BUD–DEB'])
  })

  it('adds up each calendar month across years', async () => {
    const a = await saveFlight(draft(), 1450, d)
    const s = flightStats([{ ...a, date: '2025-01-10' }, { ...a, date: '2026-01-20' }, { ...a, date: '2026-03-05' }], () => null)
    expect(s.months.map((m) => m.key)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'])
    expect(s.months.map((m) => m.count).slice(0, 3)).toEqual([2, 0, 1])
  })
})
