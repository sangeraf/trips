import type { CityType, LongType, Mode, SavedLine, StopDir, Trip } from '../db/types'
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

export type Route = Pick<SavedLine, 'stops' | 'dirs'>

const low = (s: string) => s.toLowerCase()

/** Which directions stop `i` is served in; termini are always served both ways. */
export const stopDir = (r: Route, i: number): StopDir => (i === 0 || i === r.stops.length - 1 ? 'both' : (r.dirs?.[i] ?? 'both'))

/**
 * The closed route as a cyclic stop sequence: each stop leads to the next one, the last one back to
 * the first. Down from the first stop to the last, then up through the stops served upwards.
 */
export function lineWalk(r: Route): string[] {
  const s = r.stops
  const down = s.filter((_, i) => stopDir(r, i) !== 'up')
  const up = s.filter((_, i) => i > 0 && i < s.length - 1 && stopDir(r, i) !== 'down')
  return [...down, ...up.reverse()]
}

/** Walk indexes of the segments a ride uses: forward along the route, to the nearest matching stop. */
export function ridePath(walk: string[], from: string, to: string): number[] | null {
  const n = walk.length
  const k = walk.map(low)
  const a = low(from)
  const b = low(to)
  if (a === b) return null
  let best = 0
  let start = -1
  for (let i = 0; i < n; i++) {
    if (k[i] !== a) continue
    for (let d = 1; d < n && (!best || d < best); d++)
      if (k[(i + d) % n] === b) {
        best = d
        start = i
        break
      }
  }
  return start < 0 ? null : Array.from({ length: best }, (_, j) => (start + j) % n)
}

export const edgeKey = (from: string, to: string) => `${low(from)}\u0000${low(to)}`

export interface LineLoad {
  /** Rides per directed segment, keyed by `edgeKey`. */
  edges: Map<string, number>
  max: number
  /** Rides whose start or end is not on the line. */
  unmatched: Trip[]
}

/** A ride from A to D counts on every segment it travels along the route: A–B, B–C and C–D. */
export function lineLoad(r: Route, trips: Trip[]): LineLoad {
  const walk = lineWalk(r)
  const edges = new Map<string, number>()
  const unmatched: Trip[] = []
  for (const t of trips) {
    if (t.mode === 'car') continue
    const path = ridePath(walk, t.from, t.to)
    if (!path) unmatched.push(t)
    else
      for (const i of path) {
        const key = edgeKey(walk[i], walk[(i + 1) % walk.length])
        edges.set(key, (edges.get(key) ?? 0) + 1)
      }
  }
  return { edges, max: Math.max(0, ...edges.values()), unmatched }
}

/** One side of a stretch with one-way stops: its stops top to bottom and the rides on each segment around them. */
export interface Branch {
  stops: string[]
  counts: number[]
}

export type GraphBlock =
  | { kind: 'stop'; stop: string; end: boolean }
  | { kind: 'gap'; down: number; up: number }
  | { kind: 'split'; down: Branch; up: Branch }

/** The line top to bottom: two-way stops, the segments between them, and stretches where the directions part. */
export function lineGraph(r: Route, edges: Map<string, number>): GraphBlock[] {
  const s = r.stops
  const c = (a: string, b: string) => edges.get(edgeKey(a, b)) ?? 0
  if (!s.length) return []
  const blocks: GraphBlock[] = [{ kind: 'stop', stop: s[0], end: true }]
  for (let i = 0; i < s.length - 1; ) {
    let j = i + 1
    while (stopDir(r, j) !== 'both') j++
    const mid = s.slice(i + 1, j).map((stop, k) => ({ stop, dir: stopDir(r, i + 1 + k) }))
    if (!mid.length) blocks.push({ kind: 'gap', down: c(s[i], s[j]), up: c(s[j], s[i]) })
    else {
      const branch = (dir: 'down' | 'up'): Branch => {
        const stops = mid.filter((m) => m.dir === dir).map((m) => m.stop)
        const seq = [s[i], ...stops, s[j]]
        return { stops, counts: seq.slice(1).map((b, k) => (dir === 'down' ? c(seq[k], b) : c(b, seq[k]))) }
      }
      blocks.push({ kind: 'split', down: branch('down'), up: branch('up') })
    }
    blocks.push({ kind: 'stop', stop: s[j], end: j === s.length - 1 })
    i = j
  }
  return blocks
}

export type RouteError = 'needStops' | 'repeatedStop'

export function routeError(r: Route): RouteError | null {
  if (r.stops.length < 2) return 'needStops'
  return new Set(r.stops.map(low)).size !== r.stops.length ? 'repeatedStop' : null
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
