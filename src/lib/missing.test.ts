import { describe, expect, it } from 'vitest'
import type { Flight, Trip } from '../db/types'
import { flightMissing, tripMissing as missing } from './missing'
import { BUILTIN_CATEGORIES, categoryMap } from './categories'

const cats = categoryMap(BUILTIN_CATEGORIES)
const tripMissing = (t: Trip, p: Parameters<typeof missing>[1]) => missing(t, p, cats)

const base = { id: 'x', createdAt: 0, updatedAt: 0, date: '2026-12-26', departureTime: '10:00', arrivalTime: '10:30', durationMin: 30, vehicleUnitId: null, companionIds: [], notes: '' }
const addr = (city: string, street: string) => ({ country: 'HU', zip: '', city, street })
const none = new Map()

describe('missing details', () => {
  it('needs times and the mode fields, not vehicle or companions', () => {
    const city = { ...base, mode: 'transit', categoryId: 'cat-bus', city: 'Budapest', line: '7', company: '', number: '', from: 'A', to: 'B', distanceKm: null, actualDeparture: '', actualArrival: '', actualDurationMin: null, delayMin: null } as Trip
    expect(tripMissing(city, none)).toBe(false)
    expect(tripMissing({ ...city, arrivalTime: '' } as Trip, none)).toBe(true)
    expect(tripMissing({ ...city, line: ' ' } as Trip, none)).toBe(true)
  })

  it('checks a car trip by type', () => {
    const car = { ...base, mode: 'car', carType: 'personal', company: '', driverId: 'p', start: addr('Budapest', 'Fő utca 1'), end: addr('Szeged', 'Dóm tér 1'), startPlaceId: null, endPlaceId: null, distanceKm: 170 } as Trip
    expect(tripMissing(car, none)).toBe(false)
    expect(tripMissing({ ...car, driverId: null } as Trip, none)).toBe(true)
    expect(tripMissing({ ...car, carType: 'taxi', driverId: null, company: 'Főtaxi' } as Trip, none)).toBe(false)
    expect(tripMissing({ ...car, end: addr('Szeged', '') } as Trip, none)).toBe(true)
    expect(tripMissing({ ...car, distanceKm: null } as Trip, none)).toBe(true)
    // A trip linked to a saved place is never marked, a deleted place doesn't count.
    const home = { id: 'h', name: 'Home', createdAt: 0, updatedAt: 0, ...addr('', '') }
    const linked = { ...car, start: addr('', ''), startPlaceId: 'h', driverId: null, distanceKm: null } as Trip
    expect(tripMissing(linked, new Map([['h', home]]))).toBe(false)
    expect(tripMissing(linked, new Map([['h', { ...home, deleted: true }]]))).toBe(true)
  })

  it('needs airline, number, scheduled times and km on a flight', () => {
    const times = { schedDep: '10:00', schedArr: '12:00', pushback: '', takeoff: '', landing: '', blocksOn: '' }
    const f = { airline: 'Wizz Air', flightNumber: 'W6 2201', times, distanceKm: 1500 } as unknown as Flight
    expect(flightMissing(f)).toBe(false)
    expect(flightMissing({ ...f, times: { ...times, schedArr: '' } })).toBe(true)
    expect(flightMissing({ ...f, distanceKm: null })).toBe(true)
  })
})
