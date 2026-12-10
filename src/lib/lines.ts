import type { CityType, LongType, Mode, SavedLine, Trip } from '../db/types'
import type { Option } from './suggest'

/** Lines and stops match ignoring case only; accents, spaces and punctuation count. */
export const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export type LineIdentity = Pick<SavedLine, 'mode' | 'subtype' | 'city' | 'company' | 'line'> & { lineType?: string }

interface LineFields {
  mode: Mode
  transitType?: CityType
  longType?: LongType
  city?: string
  company?: string
  lineType?: string
  line?: string
  lineName?: string
}

/** City: subtype + city + line number. Long distance: subtype + company + line type + line name. */
export function tripLineIdentity(t: LineFields): LineIdentity | null {
  if (t.mode === 'city' && t.transitType && t.line)
    return { mode: 'city', subtype: t.transitType, city: t.city ?? '', company: '', lineType: '', line: t.line }
  if (t.mode === 'long' && t.longType && t.lineName)
    return { mode: 'long', subtype: t.longType, city: '', company: t.company ?? '', lineType: t.lineType ?? '', line: t.lineName }
  return null
}

export function sameLine(a: LineIdentity, b: LineIdentity): boolean {
  return (
    a.mode === b.mode &&
    a.subtype === b.subtype &&
    sameText(a.line, b.line) &&
    (a.mode === 'city'
      ? sameText(a.city, b.city)
      : sameText(a.company, b.company) && sameText(a.lineType ?? '', b.lineType ?? ''))
  )
}

export function findLine(lines: SavedLine[], id: LineIdentity | null): SavedLine | undefined {
  return id ? lines.find((l) => !l.deleted && sameLine(l, id)) : undefined
}

export function lineTrips(line: LineIdentity, trips: Trip[]): Trip[] {
  return trips.filter((t) => {
    if (t.deleted) return false
    const id = tripLineIdentity(t)
    return !!id && sameLine(line, id)
  })
}

export interface LineLoad {
  /** Rides per neighbouring stop pair, towards the last stop. */
  down: number[]
  /** Rides per neighbouring stop pair, towards the first stop. */
  up: number[]
  max: number
  /** Rides whose start or end is not on the line. */
  unmatched: Trip[]
}

/** A ride from A to D counts on every segment between them: A–B, B–C and C–D. */
export function lineLoad(stops: string[], trips: Trip[]): LineLoad {
  const n = Math.max(stops.length - 1, 0)
  const down = Array<number>(n).fill(0)
  const up = Array<number>(n).fill(0)
  const unmatched: Trip[] = []
  const index = (s: string) => stops.findIndex((x) => sameText(x, s))
  for (const t of trips) {
    if (t.mode === 'car') continue
    const a = index(t.from)
    const b = index(t.to)
    if (a < 0 || b < 0 || a === b) unmatched.push(t)
    else if (a < b) for (let i = a; i < b; i++) down[i]++
    else for (let i = b; i < a; i++) up[i]++
  }
  return { down, up, max: Math.max(0, ...down, ...up), unmatched }
}

/** Puts the line's stops ahead of the other places; each group keeps its usage order. */
export function withLineStops(places: Option[], stops: string[]): Option[] {
  const onLine = (v: string) => stops.some((s) => sameText(s, v))
  const out = places.map((o) => (onLine(o.value) ? { ...o, boost: 2 } : o))
  const seen = new Set(places.map((o) => o.value.toLowerCase()))
  for (const s of stops) {
    if (!s || seen.has(s.toLowerCase())) continue
    seen.add(s.toLowerCase())
    out.push({ value: s, count: 0, boost: 2 })
  }
  return out
}
