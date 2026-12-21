import { describe, expect, it } from 'vitest'
import type { FlightTime } from '../db/types'
import { deriveFlight, flightAirborne, flightElapsed, greatCircleKm, resolveTimes, routeOf, type FlightInput } from './flights'
import { CONTINENTS, COUNTRY_CODES, continentOf } from '../data/continents'
import { formatOffset, localToUtc, tzOffsetMin } from './tz'

const empty: Record<FlightTime, string> = { schedDep: '', schedArr: '', pushback: '', takeoff: '', landing: '', blocksOn: '' }
const flight = (date: string, fromTz: string, toTz: string, times: Partial<Record<FlightTime, string>>, extra: Partial<FlightInput> = {}) => {
  const r = resolveTimes({ date, fromTz, toTz, times: { ...empty, ...times }, arrDayOffset: null, laterFold: [], ...extra })
  return { r, d: deriveFlight(r) }
}

describe('time zones', () => {
  it('uses winter and summer time of the flight date', () => {
    expect(flight('2026-01-15', 'Europe/Budapest', 'America/New_York', { schedDep: '10:00', schedArr: '13:00' }).d.schedDurationMin).toBe(540)
    expect(flight('2026-07-15', 'Europe/Budapest', 'America/New_York', { schedDep: '10:00', schedArr: '13:00' }).d.schedDurationMin).toBe(540)
    // The US switched to summer time on 8 March, Europe only on 29 March.
    expect(flight('2026-03-20', 'Europe/Budapest', 'America/New_York', { schedDep: '10:00', schedArr: '13:00' }).d.schedDurationMin).toBe(480)
  })

  it('handles the southern hemisphere, half-hour zones and the date line', () => {
    expect(flight('2026-01-10', 'Australia/Sydney', 'Asia/Singapore', { schedDep: '09:00', schedArr: '15:00' }).d.schedDurationMin).toBe(540)
    expect(flight('2026-07-10', 'Australia/Sydney', 'Asia/Singapore', { schedDep: '09:00', schedArr: '15:00' }).d.schedDurationMin).toBe(480)
    expect(flight('2026-05-01', 'Asia/Kolkata', 'Asia/Kathmandu', { schedDep: '10:00', schedArr: '12:00' }).d.schedDurationMin).toBe(105)
    const west = flight('2026-01-10', 'America/Los_Angeles', 'Australia/Sydney', { schedDep: '22:00', schedArr: '06:00' })
    expect(west.d.schedDurationMin).toBe(780)
    expect(west.r.schedArr?.dayOffset).toBe(2)
    const east = flight('2026-01-10', 'Australia/Sydney', 'America/Los_Angeles', { schedDep: '10:00', schedArr: '06:00' })
    expect(east.d.schedDurationMin).toBe(900)
    expect(east.r.schedArr?.dayOffset).toBe(0)
  })

  it('applies the historical rules of past dates', () => {
    // Turkey kept summer time permanently from late 2016.
    expect(tzOffsetMin(Date.UTC(2015, 0, 10, 12), 'Europe/Istanbul')).toBe(120)
    expect(tzOffsetMin(Date.UTC(2020, 0, 10, 12), 'Europe/Istanbul')).toBe(180)
    expect(flight('2015-01-10', 'Europe/Budapest', 'Europe/Istanbul', { schedDep: '10:00', schedArr: '13:00' }).d.schedDurationMin).toBe(120)
    expect(flight('2020-01-10', 'Europe/Budapest', 'Europe/Istanbul', { schedDep: '10:00', schedArr: '13:00' }).d.schedDurationMin).toBe(60)
  })

  it('detects clock-change gaps and repeated hours', () => {
    expect(localToUtc('2026-03-29', '02:30', 'Europe/Budapest')).toHaveLength(0)
    expect(localToUtc('2026-10-25', '02:30', 'Europe/Budapest')).toHaveLength(2)
    const gap = flight('2026-03-29', 'Europe/Budapest', 'Europe/London', { schedDep: '02:30', schedArr: '04:00' })
    expect(gap.r.schedDep?.gap).toBe(true)
    const early = flight('2026-10-25', 'Europe/Budapest', 'Europe/London', { schedDep: '02:30', schedArr: '04:00' })
    const late = flight('2026-10-25', 'Europe/Budapest', 'Europe/London', { schedDep: '02:30', schedArr: '04:00' }, { laterFold: ['schedDep'] })
    expect(early.r.schedDep?.ambiguous).toBe(true)
    expect(early.d.schedDurationMin! - late.d.schedDurationMin!).toBe(60)
    // Push-back in the first 02:50, take-off at the repeated 02:10 an hour of real time later.
    const taxi = flight('2026-10-25', 'Europe/Budapest', 'Europe/London', { schedDep: '02:30', pushback: '02:50', takeoff: '02:10' })
    expect(taxi.d.taxiOutMin).toBe(20)
    expect(taxi.r.takeoff?.later).toBe(true)
  })

  it('formats offsets', () => {
    expect(formatOffset(60)).toBe('UTC+1')
    expect(formatOffset(-300)).toBe('UTC−5')
    expect(formatOffset(345)).toBe('UTC+5:45')
  })
})

describe('actual times', () => {
  it('computes block time, flight time, taxi times and signed delays across midnight', () => {
    const { r, d } = flight('2026-02-01', 'Europe/Budapest', 'Europe/London', {
      schedDep: '23:30',
      schedArr: '01:00',
      pushback: '00:20',
      takeoff: '00:35',
      landing: '01:40',
      blocksOn: '01:50',
    })
    expect(r.pushback?.dayOffset).toBe(1)
    expect(d.schedDurationMin).toBe(150)
    expect(d.depDelayMin).toBe(50)
    expect(d.arrDelayMin).toBe(50)
    expect(d.actualDurationMin).toBe(150)
    expect(d.flightTimeMin).toBe(125)
    expect(d.taxiOutMin).toBe(15)
    expect(d.taxiInMin).toBe(10)
  })

  it('allows early arrivals and a manual arrival day', () => {
    const { d } = flight('2026-02-01', 'Europe/Budapest', 'Europe/Budapest', { schedDep: '10:00', schedArr: '11:00', pushback: '09:58', blocksOn: '10:45' })
    expect(d.depDelayMin).toBe(-2)
    expect(d.arrDelayMin).toBe(-15)
    const manual = flight('2026-02-01', 'Europe/Budapest', 'Europe/Budapest', { schedDep: '10:00', schedArr: '11:00' }, { arrDayOffset: 1 })
    expect(manual.d.schedDurationMin).toBe(25 * 60)
  })

  it('resolves nothing without a valid date', () => {
    expect(flight('', 'Europe/Budapest', 'Europe/London', { schedDep: '10:00', schedArr: '11:00' }).r.schedDep).toBeNull()
  })

  it('falls back to plain clock arithmetic without time zones', () => {
    expect(flight('2026-02-01', '', '', { schedDep: '22:00', schedArr: '01:15' }).d.schedDurationMin).toBe(195)
    expect(flight('2026-02-01', 'Europe/Budapest', '', { schedDep: '10:00', schedArr: '12:00' }).d.schedDurationMin).toBe(120)
  })
})

describe('helpers', () => {
  it('measures great-circle distance and builds undirected routes', () => {
    expect(greatCircleKm(47.4394, 19.2617, 49.0097, 2.5478)).toBeGreaterThan(1240)
    expect(greatCircleKm(47.4394, 19.2617, 49.0097, 2.5478)).toBeLessThan(1260)
    expect(routeOf({ from: 'CDG', to: 'BUD' })).toBe(routeOf({ from: 'BUD', to: 'CDG' }))
  })
})

describe('fallbacks and data', () => {
  it('lets push-back/take-off and landing/blocks-on stand in for each other, else uses the schedule', () => {
    const m = (h: number, min = 0) => Date.UTC(2026, 0, 1, h, min)
    const utc = { schedDep: m(10), schedArr: m(12), pushback: null, takeoff: m(10, 20), landing: null, blocksOn: m(12, 30) }
    const f = { utc, schedDurationMin: 120, actualDurationMin: null, flightTimeMin: null }
    expect(flightElapsed(f)).toBe(130)
    expect(flightAirborne(f)).toBe(130)
    expect(flightElapsed({ ...f, actualDurationMin: 145, flightTimeMin: 110, utc: { ...utc, pushback: m(10, 5), landing: m(12, 10) } })).toBe(145)
    expect(flightAirborne({ ...f, actualDurationMin: 145, flightTimeMin: 110, utc: { ...utc, pushback: m(10, 5), landing: m(12, 10) } })).toBe(110)
    expect(flightElapsed({ ...f, utc: { ...utc, blocksOn: null } })).toBe(120)
    expect(flightAirborne({ ...f, utc: { ...utc, takeoff: null } })).toBe(120)
  })

  it('prefers saved durations, and one stands in for the other before the schedule', () => {
    const utc = { schedDep: null, schedArr: null, pushback: null, takeoff: null, landing: null, blocksOn: null }
    const f = { utc, schedDurationMin: 120, actualDurationMin: 150, flightTimeMin: null }
    expect(flightElapsed(f)).toBe(150)
    expect(flightAirborne(f)).toBe(150)
    expect(flightAirborne({ ...f, actualDurationMin: null })).toBe(120)
  })

  it('maps every country to a real continent', () => {
    for (const c of COUNTRY_CODES) expect(CONTINENTS).toContain(continentOf(c))
    expect(continentOf('US')).toBe('NA')
    expect(continentOf('SI')).toBe('EU')
    expect(continentOf('TR')).toBe('AS')
    expect(continentOf('SH')).toBe('AF')
  })
})
