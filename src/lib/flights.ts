import { DEP_SIDE, DURATION_FIELD, FLIGHT_TIMES, type Flight, type FlightTime } from '../db/types'
import { parseTime } from './duration'
import { addDays, localToUtc, tzOffsetMin, wallClock } from './tz'

export interface ResolvedTime {
  ms: number
  /** Days after the flight date in the airport's local calendar. */
  dayOffset: number
  /** The clock skips this time (spring forward); the instant assumes the clock had not changed yet. */
  gap: boolean
  /** The clock shows this time twice (fall back); `ms` follows the chosen occurrence. */
  ambiguous: boolean
  /** The later of the two occurrences. */
  later?: boolean
  /** The later occurrence offered automatically, only where time must move forward (e.g. take-off after push-back). */
  alt?: boolean
}

export type Resolved = Record<FlightTime, ResolvedTime | null>

export interface FlightInput {
  date: string
  fromTz: string
  toTz: string
  times: Record<FlightTime, string>
  arrDayOffset: number | null
  laterFold: FlightTime[]
}

const DAY = 86400000
const HOUR = 3600000

function instantOn(date: string, time: string, tz: string, later: boolean): Omit<ResolvedTime, 'dayOffset'> | null {
  const all = localToUtc(date, time, tz)
  if (all.length === 2) return { ms: later ? all[1] : all[0], gap: false, ambiguous: true, later }
  if (all.length === 1) return { ms: all[0], gap: false, ambiguous: false }
  // Inside a spring-forward gap: read the time with the offset from before the change.
  const [y, mo, d] = date.split('-').map(Number)
  const [h, m] = time.split(':').map(Number)
  const naive = Date.UTC(y, mo - 1, d, h, m)
  if (Number.isNaN(naive)) return null
  return { ms: naive - tzOffsetMin(naive - 36e6, tz) * 60000, gap: true, ambiguous: false }
}

/** Candidates for a clock time on the days around the flight date. */
function candidates(input: FlightInput, field: FlightTime, tz: string) {
  const time = input.times[field]
  if (parseTime(time) === null) return []
  const later = input.laterFold.includes(field)
  return [-1, 0, 1, 2, 3].flatMap((d): ResolvedTime[] => {
    const r = instantOn(addDays(input.date, d), time, tz, later)
    if (!r) return []
    const chosen = { ...r, dayOffset: d }
    if (!r.ambiguous || later) return [chosen]
    const [, second] = localToUtc(addDays(input.date, d), time, tz)
    return [chosen, { ...chosen, ms: second, later: true, alt: true }]
  })
}

const nearest = (list: ResolvedTime[], anchor: number) =>
  list.filter((c) => !c.alt).reduce<ResolvedTime | null>((best, c) => (!best || Math.abs(c.ms - anchor) < Math.abs(best.ms - anchor) ? c : best), null)

/** The first candidate strictly after `after` (or at it when `allowEqual`). */
const firstAfter = (list: ResolvedTime[], after: number, allowEqual = false) =>
  list.find((c) => (allowEqual ? c.ms >= after : c.ms > after)) ?? null

/**
 * Turns local clock times into instants. The scheduled arrival is the first time after the scheduled departure,
 * actual departure-side times are the ones nearest to the scheduled departure, arrival-side ones nearest to the scheduled arrival,
 * and each step of the chain (push-back → take-off → landing → blocks-on) never goes back in time.
 */
export function resolveTimes(input: FlightInput): Resolved {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(input.date))) {
    return Object.fromEntries(FLIGHT_TIMES.map((f) => [f, null])) as Resolved
  }
  // Without both zones, convert neither: plain clock arithmetic beats mixing one real zone with UTC.
  const zoned = !!input.fromTz && !!input.toTz
  const tz = (f: FlightTime) => (zoned ? (DEP_SIDE.includes(f) ? input.fromTz : input.toTz) : 'UTC')
  const c = Object.fromEntries(FLIGHT_TIMES.map((f) => [f, candidates(input, f, tz(f))])) as Record<FlightTime, ResolvedTime[]>
  const noon = instantOn(input.date, '12:00', tz('schedDep'), false)?.ms ?? Date.parse(`${input.date}T12:00:00Z`)
  const schedDep = nearest(c.schedDep.filter((x) => x.dayOffset === 0), noon)
  const depAnchor = schedDep?.ms ?? noon
  const schedArr =
    input.arrDayOffset !== null
      ? (c.schedArr.find((x) => x.dayOffset === input.arrDayOffset) ?? null)
      : firstAfter(c.schedArr, schedDep ? depAnchor : depAnchor - 12 * HOUR)
  const pushback = nearest(c.pushback, depAnchor)
  const takeoff = pushback ? firstAfter(c.takeoff, pushback.ms, true) : nearest(c.takeoff, depAnchor)
  const lastDep = takeoff ?? pushback
  const landing = schedArr
    ? nearest(lastDep ? c.landing.filter((x) => x.ms > lastDep.ms) : c.landing, schedArr.ms)
    : firstAfter(c.landing, lastDep?.ms ?? depAnchor)
  const blocksOn = landing
    ? firstAfter(c.blocksOn, landing.ms, true)
    : schedArr
      ? nearest(lastDep ? c.blocksOn.filter((x) => x.ms > lastDep.ms) : c.blocksOn, schedArr.ms)
      : firstAfter(c.blocksOn, lastDep?.ms ?? depAnchor)
  return { schedDep, schedArr, pushback, takeoff, landing, blocksOn }
}

const minutes = (a: ResolvedTime | null, b: ResolvedTime | null) =>
  a && b && b.ms >= a.ms && b.ms - a.ms < 3 * DAY ? Math.round((b.ms - a.ms) / 60000) : null

export interface Derived {
  utc: Record<FlightTime, number | null>
  schedDurationMin: number | null
  actualDurationMin: number | null
  flightTimeMin: number | null
  taxiOutMin: number | null
  taxiInMin: number | null
  depDelayMin: number | null
  arrDelayMin: number | null
}

export function deriveFlight(r: Resolved): Derived {
  const delay = (actual: ResolvedTime | null, sched: ResolvedTime | null) =>
    actual && sched ? Math.round((actual.ms - sched.ms) / 60000) : null
  return {
    utc: Object.fromEntries(FLIGHT_TIMES.map((f) => [f, r[f]?.ms ?? null])) as Record<FlightTime, number | null>,
    schedDurationMin: minutes(r.schedDep, r.schedArr),
    actualDurationMin: minutes(r.pushback, r.blocksOn),
    flightTimeMin: minutes(r.takeoff, r.landing),
    taxiOutMin: minutes(r.pushback, r.takeoff),
    taxiInMin: minutes(r.landing, r.blocksOn),
    depDelayMin: delay(r.pushback, r.schedDep),
    arrDelayMin: delay(r.blocksOn, r.schedArr),
  }
}

type FlightTimes = Pick<Flight, 'utc' | 'schedDurationMin' | 'actualDurationMin' | 'flightTimeMin'>

const span = (f: FlightTimes, dep: FlightTime[], arr: FlightTime[]) => {
  const first = (keys: FlightTime[]) => keys.map((k) => f.utc?.[k]).find((v) => v != null) ?? null
  const a = first(dep)
  const b = first(arr)
  return a != null && b != null && b >= a && b - a < 3 * DAY ? Math.round((b - a) / 60000) : null
}
/** A duration differing from the one calculated from its own times was typed, or cleared on purpose. */
const typed = (f: FlightTimes, k: 'actual' | 'flight') =>
  f[DURATION_FIELD[k]] !== (k === 'actual' ? span(f, ['pushback'], ['blocksOn']) : span(f, ['takeoff'], ['landing']))
const manual = (f: FlightTimes, k: 'actual' | 'flight') => (typed(f, k) ? f[DURATION_FIELD[k]] : null)

/** Time spent: a typed actual duration, else push-back/take-off → blocks-on/landing, else a typed flight time, else the schedule. */
export const flightElapsed = (f: FlightTimes) =>
  (typed(f, 'actual') ? f.actualDurationMin : span(f, ['pushback', 'takeoff'], ['blocksOn', 'landing'])) ?? manual(f, 'flight') ?? f.schedDurationMin

/** Airborne time: a typed flight time, else take-off/push-back → landing/blocks-on, else a typed actual duration, else the schedule. */
export const flightAirborne = (f: FlightTimes) =>
  (typed(f, 'flight') ? f.flightTimeMin : span(f, ['takeoff', 'pushback'], ['landing', 'blocksOn'])) ?? manual(f, 'actual') ?? f.schedDurationMin

/** Great-circle distance in km. */
export function greatCircleKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2
  return Math.round(2 * 6371.0088 * Math.asin(Math.sqrt(a)))
}

/** Local wall clock of a stored instant, for display. */
export const localOf = (ms: number, tz: string) => wallClock(ms, tz || 'UTC')

/** Route ignoring direction and airline: "BUD–CDG". */
export const routeOf = (f: Pick<Flight, 'from' | 'to'>) => {
  const [a, b] = [f.from || '?', f.to || '?'].sort()
  return `${a}–${b}`
}

export const isDomestic = (f: Pick<Flight, 'fromCountry' | 'toCountry'>) => !!f.fromCountry && f.fromCountry === f.toCountry
