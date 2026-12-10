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

export type Route = Pick<SavedLine, 'stops' | 'shape' | 'backVia' | 'endLoop' | 'startLoop'>

const low = (s: string) => s.toLowerCase()
const ret = (r: Route) => r.backVia ?? r.stops.slice(1, -1).reverse()

/**
 * The closed route as a cyclic stop sequence: each stop leads to the next one, the last one back to
 * the first. Out and back: outward stops, end loop, return stops, start loop.
 */
export function lineWalk(r: Route): string[] {
  const s = r.stops
  if (r.shape === 'ring' || s.length < 2) return [...s]
  const w = [...s]
  if (r.endLoop?.length) w.push(...r.endLoop, s[s.length - 1])
  w.push(...ret(r))
  if (r.startLoop?.length) w.push(s[0], ...r.startLoop)
  return w
}

/** Every stop of the route once, in route order. */
export function lineStops(r: Route): string[] {
  const seen = new Set<string>()
  return lineWalk(r).filter((s) => !seen.has(low(s)) && !!seen.add(low(s)))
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

/** Walk indexes of one lap from a stop back to itself: round the loop it anchors, otherwise the whole route. */
function lapPath(r: Route, walk: string[], stop: string): number[] | null {
  const k = low(stop)
  if (!walk.some((x) => low(x) === k)) return null
  const s = r.stops
  const range = (from: number, len: number) => Array.from({ length: len }, (_, j) => (from + j) % walk.length)
  if (r.shape !== 'ring' && s.length >= 2) {
    if (r.endLoop?.length && k === low(s[s.length - 1])) return range(s.length - 1, r.endLoop.length + 1)
    if (r.startLoop?.length && k === low(s[0])) return range(walk.length - r.startLoop.length - 1, r.startLoop.length + 1)
  }
  return range(0, walk.length)
}

/**
 * A ride from A to D counts on every segment it travels along the route: A–B, B–C and C–D.
 * A ride back to its own start counts one lap.
 */
export function lineLoad(r: Route, trips: Trip[]): LineLoad {
  const walk = lineWalk(r)
  const edges = new Map<string, number>()
  const unmatched: Trip[] = []
  for (const t of trips) {
    if (t.mode === 'car') continue
    const path = low(t.from) === low(t.to) ? lapPath(r, walk, t.from) : ridePath(walk, t.from, t.to)
    if (!path) unmatched.push(t)
    else
      for (const i of path) {
        const key = edgeKey(walk[i], walk[(i + 1) % walk.length])
        edges.set(key, (edges.get(key) ?? 0) + 1)
      }
  }
  return { edges, max: Math.max(0, ...edges.values()), unmatched }
}

export interface GraphNode {
  stop: string
  /** Terminus, or the stop a loop returns to. */
  end?: boolean
  /** Served in one direction only. */
  side?: 'down' | 'up'
  /** Drawn again where a loop closes. */
  back?: boolean
}
/** Between two neighbouring nodes: both directions on the out-and-back part, one on a loop. */
export type GraphGap = { down: number; up: number } | { one: number }

/** Outward and return stops on one vertical axis; a stop missing from one direction sits on its own side. */
export function trunkRows(r: Route): GraphNode[] | null {
  const out = r.stops
  const back = [out[0], ...[...ret(r)].reverse(), out[out.length - 1]]
  const inBack = new Set(back.map(low))
  const inOut = new Set(out.map(low))
  const rows: GraphNode[] = []
  let i = 0
  let j = 0
  while (i < out.length || j < back.length) {
    if (i < out.length && !inBack.has(low(out[i]))) rows.push({ stop: out[i++], side: 'down' })
    else if (j < back.length && !inOut.has(low(back[j]))) rows.push({ stop: back[j++], side: 'up' })
    else if (i < out.length && j < back.length && low(out[i]) === low(back[j])) {
      rows.push({ stop: out[i++] })
      j++
    } else return null
  }
  rows[0].end = rows[rows.length - 1].end = true
  return rows
}

/** The route drawn top to bottom: start loop, out-and-back part, end loop; or the ring. */
export function lineGraph(r: Route, edges: Map<string, number>): { nodes: GraphNode[]; gaps: GraphGap[] } {
  const c = (a: string, b: string) => edges.get(edgeKey(a, b)) ?? 0
  const chain = (seq: string[]) => seq.slice(1).map((s, i) => ({ one: c(seq[i], s) }))
  const s = r.stops
  if (r.shape === 'ring') {
    const seq = [...s, s[0]]
    return { nodes: seq.map((stop, i) => ({ stop, end: i === 0 || i === s.length, back: i === s.length })), gaps: chain(seq) }
  }
  const rows = trunkRows(r) ?? s.map((stop) => ({ stop }))
  const pos = new Map(rows.map((x, i) => [low(x.stop), i]))
  const gaps = rows.slice(1).map(() => ({ down: 0, up: 0 }))
  const fill = (seq: string[], dir: 'down' | 'up') =>
    seq.slice(1).forEach((b, i) => {
      const p = pos.get(low(seq[i])) ?? 0
      const q = pos.get(low(b)) ?? 0
      for (let g = Math.min(p, q); g < Math.max(p, q); g++) gaps[g][dir] = c(seq[i], b)
    })
  fill(s, 'down')
  fill([s[s.length - 1], ...ret(r), s[0]], 'up')
  const nodes: GraphNode[] = [...rows]
  const all: GraphGap[] = [...gaps]
  if (r.startLoop?.length) {
    const seq = [s[0], ...r.startLoop, s[0]]
    nodes.unshift(...seq.slice(0, -1).map((stop, i) => ({ stop, end: i === 0 })))
    nodes[r.startLoop.length + 1] = { ...nodes[r.startLoop.length + 1], back: true }
    all.unshift(...chain(seq))
  }
  if (r.endLoop?.length) {
    const z = s[s.length - 1]
    const seq = [z, ...r.endLoop, z]
    nodes.push(...r.endLoop.map((stop) => ({ stop })), { stop: z, end: true, back: true })
    all.push(...chain(seq))
  }
  return { nodes, gaps: all }
}

export type RouteError = 'needStops' | 'needRingStops' | 'needLoopStops' | 'repeatedStop' | 'backOrder'

export function routeError(r: Route): RouteError | null {
  const s = r.stops
  const dup = (xs: string[]) => new Set(xs.map(low)).size !== xs.length
  if (r.shape === 'ring') return s.length < 3 ? 'needRingStops' : dup(s) ? 'repeatedStop' : null
  if (s.length < 2) return 'needStops'
  if (dup(s)) return 'repeatedStop'
  const ends = [s[0], s[s.length - 1]]
  if (r.backVia && dup([...ends, ...r.backVia])) return 'repeatedStop'
  for (const loop of [r.startLoop, r.endLoop]) if (loop && !loop.length) return 'needLoopStops'
  const loops = [...(r.startLoop ?? []), ...(r.endLoop ?? [])]
  if (dup([...new Set([...s, ...(r.backVia ?? [])].map(low)), ...loops])) return 'repeatedStop'
  return trunkRows(r) ? null : 'backOrder'
}

/** The same route travelled the other way: the return becomes the outward leg, and the loops swap ends. */
type RouteOf<T> = { stops: T[]; shape?: 'line' | 'ring'; backVia?: T[]; endLoop?: T[]; startLoop?: T[] }

export function reverseRoute<T>(r: RouteOf<T>): RouteOf<T> {
  const s = r.stops
  if (r.shape === 'ring') return { ...r, stops: s.length ? [s[0], ...s.slice(1).reverse()] : s }
  if (!r.backVia) return { ...r, stops: [...s].reverse(), startLoop: r.endLoop, endLoop: r.startLoop }
  return { ...r, stops: [s[s.length - 1], ...r.backVia, s[0]], backVia: s.slice(1, -1), startLoop: r.endLoop, endLoop: r.startLoop }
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
