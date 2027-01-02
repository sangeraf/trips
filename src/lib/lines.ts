import type { LineRoute, Mode, SavedLine, StopDir, StopRef, Trip } from '../db/types'
import type { Option } from './suggest'
import { clean } from './text'

/** Lines and stops match ignoring case only; accents, spaces and punctuation count. */
export const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export type LineIdentity = Pick<SavedLine, 'categoryId' | 'city' | 'company' | 'line'>

export interface LineFields {
  mode: Mode
  categoryId?: string
  city?: string
  company?: string
  line?: string
  lineId?: string | null
}

/** Category + city + company + line number or name. */
export function tripLineIdentity(t: LineFields): LineIdentity | null {
  if (t.mode !== 'transit' || !t.categoryId || !t.line) return null
  return { categoryId: t.categoryId, city: t.city ?? '', company: t.company ?? '', line: t.line }
}

export function sameLine(a: LineIdentity, b: LineIdentity): boolean {
  return a.categoryId === b.categoryId && sameText(a.line, b.line) && sameText(a.city, b.city) && sameText(a.company, b.company)
}

export type LineRoutes = Pick<SavedLine, 'line' | 'stops' | 'dirs' | 'skip' | 'color' | 'kms' | 'stubs' | 'more'>

/** The line's numbers, the record's own one first. */
export const lineRoutes = (l: LineRoutes): LineRoute[] => [{ line: l.line, stops: l.stops, dirs: l.dirs, skip: l.skip, color: l.color, kms: l.kms, stubs: l.stubs }, ...(l.more ?? [])]

/**
 * The numbers as drawn: stops at a number's ends that it skips and that no number serves are left out, so a branch
 * nobody serves is drawn as a shorter line ending at the junction, as is a branch without stops. Single numbers are
 * drawn as saved.
 */
export function drawnRoutes(l: LineRoutes): LineRoute[] {
  const routes = lineRoutes(l).map((r) => (r.stubs ? { ...r, stubs: undefined } : r))
  if (routes.length < 2) return routes
  // A stop can go only if every number that has it skips it within a run of skipped stops at one of its ends.
  const atEnd = (r: LineRoute) => {
    const sk = (i: number) => !!r.skip?.includes(i)
    const n = r.stops.length
    let [a, b] = [0, n - 1]
    while (a < n && sk(a)) a++
    while (b >= 0 && sk(b)) b--
    return r.stops.filter((_, i) => i < a || i > b).map(low)
  }
  const ends = routes.map((r) => new Set(atEnd(r)))
  const idleStop = (s: string) => routes.every((r, n) => ends[n].has(s) || !r.stops.some((x) => low(x) === s))
  return routes.map((r) => {
    const idle = (i: number) => !!r.skip?.includes(i) && idleStop(low(r.stops[i]))
    let [a, b] = [0, r.stops.length - 1]
    while (a < b && idle(a)) a++
    while (b > a && idle(b)) b--
    if (b - a < 1 || (a === 0 && b === r.stops.length - 1)) return r
    const pick = <T,>(xs?: T[]) => xs?.slice(a, b + 1)
    return { ...r, stops: r.stops.slice(a, b + 1), dirs: pick(r.dirs), kms: pick(r.kms), skip: r.skip?.filter((i) => i >= a && i <= b).map((i) => i - a) }
  })
}

export const routeIndex = (l: LineRoutes, number: string) => lineRoutes(l).findIndex((r) => sameText(r.line, number))

/** Whether a trip's line is one of the saved line's numbers. */
export function lineHas(l: SavedLine, id: LineIdentity): boolean {
  return lineRoutes(l).some((r) => sameLine({ ...l, line: r.line }, id))
}

export function findLine(lines: SavedLine[], id: LineIdentity | null): SavedLine | undefined {
  return id ? lines.find((l) => !l.deleted && lineHas(l, id)) : undefined
}

/** The trip's linked saved line, else the one its category, city, company and number match. */
export function tripLine(lines: SavedLine[], t: LineFields): SavedLine | undefined {
  const linked = t.lineId ? lines.find((l) => l.id === t.lineId && !l.deleted) : undefined
  return linked ?? findLine(lines, tripLineIdentity(t))
}

export function lineTrips(line: SavedLine, trips: Trip[]): Trip[] {
  return trips.filter((t) => {
    if (t.deleted || t.mode !== 'transit') return false
    if (t.lineId) return t.lineId === line.id
    const id = tripLineIdentity(t)
    return !!id && lineHas(line, id)
  })
}

/** Trips whose distance isn't typed get it from their line's km posts. */
export function withLineKm<D extends { trips: Trip[]; lines: SavedLine[] }>(ds: D): D {
  const lines = ds.lines.filter((l) => !l.deleted)
  const trips = ds.trips.map((t) => {
    if (t.mode !== 'transit' || t.kmManual !== false) return t
    const line = tripLine(lines, t)
    const km = line ? lineDistance(line, t.from ?? '', t.to ?? '') : null
    return km === t.distanceKm ? t : { ...t, distanceKm: km }
  })
  return { ...ds, trips }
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

/** The stretch a number runs: its first to last stop it stops at. Skipped stops in between are passed. */
export function served(r: LineRoute): Route & { pass: Set<string> } {
  const skip = new Set(r.skip ?? [])
  const a = r.stops.findIndex((_, i) => !skip.has(i))
  if (a < 0) return { stops: [], pass: new Set() }
  let b = r.stops.length - 1
  while (skip.has(b)) b--
  const pass = new Set(r.stops.flatMap((s, i) => (i > a && i < b && skip.has(i) ? [low(s)] : [])))
  return { stops: r.stops.slice(a, b + 1), dirs: r.dirs?.slice(a, b + 1), pass }
}

/** The stops a number stops at, in order. */
export function routeStops(r: LineRoute): string[] {
  const s = served(r)
  return s.stops.filter((x) => !s.pass.has(low(x)))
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
  /** The same per number, in `lineRoutes` order. */
  byRoute: Map<string, number>[]
  max: number
  /** Rides whose start or end is not a stop of their number. */
  unmatched: Trip[]
}

/** A ride from A to D counts on every segment its number travels: A–B, B–C and C–D, also past stops it skips. */
export function lineLoad(l: LineRoutes, trips: Trip[]): LineLoad {
  const routes = drawnRoutes(l)
  const runs = graphRoutes(routes, routes.length > 1 ? lineLayout(routes) : null).map(served)
  const walks = runs.map(lineWalk)
  const byRoute = routes.map(() => new Map<string, number>())
  const edges = new Map<string, number>()
  const unmatched: Trip[] = []
  // A city stop under another name of the same group is the line's stop.
  const byGroup = new Map(Object.entries((l as Partial<SavedLine>).stopRefs ?? {}).map(([k, r]) => [r.group, k]))
  const end = (text: string, ref: StopRef | null | undefined) => (ref && byGroup.get(ref.group)) ?? text
  for (const t of trips) {
    if (t.mode === 'car') continue
    const n = Math.max(0, routeIndex(l, tripLineIdentity(t)?.line ?? ''))
    const walk = walks[n]
    const [from, to] = t.mode === 'transit' ? [end(t.from, t.fromStop), end(t.to, t.toStop)] : ['', '']
    const passed = runs[n].pass.has(low(from)) || runs[n].pass.has(low(to))
    const path = passed ? null : ridePath(walk, from, to)
    if (!path) unmatched.push(t)
    else
      for (const i of path) {
        const key = edgeKey(walk[i], walk[(i + 1) % walk.length])
        byRoute[n].set(key, (byRoute[n].get(key) ?? 0) + 1)
        edges.set(key, (edges.get(key) ?? 0) + 1)
      }
  }
  return { edges, byRoute, max: Math.max(0, ...edges.values()), unmatched }
}

/** One side of a stretch with one-way stops: its stops top to bottom and the rides on each segment around them. */
export interface Branch {
  stops: string[]
  /** Per segment, the rides of each number. */
  counts: number[][]
}

export type GraphBlock =
  | { kind: 'stop'; stop: string; end: boolean }
  | { kind: 'gap'; down: number[]; up: number[] }
  | { kind: 'split'; down: Branch; up: Branch }
  /** A one-way stop where a number turns back: `stop` sits on its `side` lane, and the turn runs from the `from` lane across to the other. */
  | { kind: 'turn'; stop: string; side: 'down' | 'up'; from: 'down' | 'up' }

/** The line top to bottom: two-way stops, the segments between them, and stretches where the directions part. */
export function lineGraph(r: Route, edges: Map<string, number>[]): GraphBlock[] {
  const s = r.stops
  const c = (a: string, b: string) => edges.map((m) => m.get(edgeKey(a, b)) ?? 0)
  if (!s.length) return []
  const blocks: GraphBlock[] = [{ kind: 'stop', stop: s[0], end: true }]
  for (let i = 0; i < s.length - 1; ) {
    let j = i + 1
    while (stopDir(r, j) !== 'both') j++
    const mid = s.slice(i + 1, j).map((stop, k) => ({ stop, dir: stopDir(r, i + 1 + k) as 'down' | 'up' }))
    if (!mid.length) blocks.push({ kind: 'gap', down: c(s[i], s[j]), up: c(s[j], s[i]) })
    else {
      // A stop and its twin on the other lane make one turn row, and the lanes run on to it from either side.
      let ends = { down: s[i], up: s[i] }
      let part: typeof mid = []
      const branch = (dir: 'down' | 'up', to: string): Branch => {
        const stops = part.filter((m) => m.dir === dir).map((m) => m.stop)
        const seq = [ends[dir], ...stops, to]
        return { stops, counts: seq.slice(1).map((b, k) => (dir === 'down' ? c(seq[k], b) : c(b, seq[k]))) }
      }
      const flush = (down: string, up: string) => blocks.push({ kind: 'split', down: branch('down', down), up: branch('up', up) })
      for (let k = 0; k < mid.length; k++) {
        const [m, n] = [mid[k], mid[k + 1]]
        if (n && (low(n.stop) === TWIN + low(m.stop) || low(m.stop) === TWIN + low(n.stop))) {
          const real = isTwin(m.stop) ? n : m
          const lanes = m.dir === 'down' ? { down: m.stop, up: n.stop } : { down: n.stop, up: m.stop }
          flush(lanes.down, lanes.up)
          blocks.push({ kind: 'turn', stop: real.stop, side: real.dir, from: m.dir })
          ends = lanes
          part = []
          k++
        } else part.push(m)
      }
      flush(s[j], s[j])
    }
    blocks.push({ kind: 'stop', stop: s[j], end: j === s.length - 1 })
    i = j
  }
  return blocks
}

/** Where the legs part: a point on the line between two stops, not a stop itself. */
export const JUNCTION = { top: '\u0001top', bottom: '\u0001bottom' } as const
export const isJunction = (s: string) => s.startsWith('\u0001')

/** A one-way stop's place on the other lane, where numbers that end at the stop turn back. */
const TWIN = '\u0002'
export const isTwin = (s: string) => s.startsWith(TWIN)

/** A stretch beyond a fork: from the junction outwards, and the numbers that run on it. */
export interface Leg {
  path: Route
  routes: number[]
}

/** The shared middle and, at each end, either nothing (it is part of the trunk) or two legs; the first number's leg first. The trunk and the legs meet at a `JUNCTION`. */
export interface LineLayout {
  trunk: Route
  top: Leg[]
  bottom: Leg[]
}

/**
 * Lays the numbers out as a straight line, a Y or an X. Every number must run along one unbroken
 * stretch of the first number, and may leave it at either end with stops of its own. At most one
 * fork per end; null when the numbers don't fit that.
 */
export function lineLayout(routes: LineRoute[]): LineLayout | null {
  const T = routes[0].stops
  const at = new Map(T.map((s, i) => [low(s), i]))
  type Own = { fork: number; own: string[]; n: number }
  const tops: Own[] = []
  const bottoms: Own[] = []
  // Flagged numbers ending where the first number ends: they share its branch without stops, if it has one.
  const tips: Record<'top' | 'bottom', number[]> = { top: [0], bottom: [0] }
  for (const [n, r] of routes.entries()) {
    if (!n) continue
    const p = r.stops.map((s) => at.get(low(s)) ?? -1)
    const first = p.findIndex((x) => x >= 0)
    if (first < 0) return null
    let last = first
    while (last + 1 < p.length && p[last + 1] === p[last] + 1) last++
    if (p.slice(last + 1).some((x) => x >= 0)) return null
    // A branch without stops of its own leaves at the number's last stop on the first number.
    if (first > 0) tops.push({ fork: p[first], own: r.stops.slice(0, first), n })
    else if (r.stubs?.includes('top') && p[first] > 0) tops.push({ fork: p[first], own: [], n })
    else if (r.stubs?.includes('top')) tips.top.push(n)
    if (last < p.length - 1) bottoms.push({ fork: p[last], own: r.stops.slice(last + 1), n })
    else if (r.stubs?.includes('bottom') && p[last] < T.length - 1) bottoms.push({ fork: p[last], own: [], n })
    else if (r.stubs?.includes('bottom')) tips.bottom.push(n)
  }
  const same = (a: string[], b: string[]) => a.every((x, i) => low(x) === low(b[i]))
  // Stops of their own that leave at the same place must be one stretch, the shorter one part of the longer.
  const merge = (xs: Own[], top: boolean) =>
    xs.reduce<string[] | null>((acc, { own }) => {
      if (!acc) return null
      const [s, l] = acc.length <= own.length ? [acc, own] : [own, acc]
      return same(s, top ? l.slice(l.length - s.length) : l) ? l : null
    }, [])
  const side = (xs: Own[], end: number, top: boolean) => {
    // The first number on a branch without stops: what the others run on beyond its end is the other branch.
    if (routes[0].stubs?.includes(top ? 'top' : 'bottom') && xs.length && xs.every((o) => o.fork === end)) {
      const own = merge(xs, top)
      return own ? { ext: [], fork: end, own, bare: tips[top ? 'top' : 'bottom'], empty: own.length ? [] : xs.map((o) => o.n) } : null
    }
    const ext = merge(
      xs.filter((o) => o.fork === end),
      top,
    )
    const rest = xs.filter((o) => o.fork !== end)
    if (!ext || rest.some((o) => o.fork !== rest[0].fork)) return null
    // Flagged numbers ending with the first number, while others run on: their branch without stops leaves there.
    const flagged = tips[top ? 'top' : 'bottom'].slice(1)
    if (!rest.length && ext.length && flagged.length) return { ext, fork: end, own: [], bare: [] as number[], empty: flagged }
    const own = rest.length ? merge(rest, top) : []
    return own ? { ext, fork: rest.length ? rest[0].fork : -1, own, bare: [] as number[], empty: own.length ? [] : rest.map((o) => o.n) } : null
  }
  const up = side(tops, 0, true)
  const down = side(bottoms, T.length - 1, false)
  if (!up || !down) return null
  const lo = up.fork < 0 ? 0 : up.fork
  const hi = down.fork < 0 ? T.length - 1 : down.fork
  if (lo >= hi && (up.fork >= 0 || down.fork >= 0)) return null
  const trunk = [...(up.fork < 0 ? up.ext : [JUNCTION.top]), ...T.slice(lo, hi + 1), ...(down.fork < 0 ? down.ext : [JUNCTION.bottom])]
  const topLegs = up.fork < 0 ? [] : [[...up.ext, ...T.slice(0, lo), JUNCTION.top], [...up.own, JUNCTION.top]]
  const bottomLegs = down.fork < 0 ? [] : [[JUNCTION.bottom, ...T.slice(hi + 1), ...down.ext], [JUNCTION.bottom, ...down.own]]
  const all = [...trunk, ...topLegs.flatMap((l) => l.slice(0, -1)), ...bottomLegs.flatMap((l) => l.slice(1))].map(low)
  if (new Set(all).size !== all.length) return null

  const dirs = sharedDirs(routes)
  const tw = turns(routes, dirs)
  const path = (stops: string[]): Route => {
    const s = withTwins(stops, dirs, tw)
    return { stops: s, dirs: s.map((x) => dirOf(x, dirs)) }
  }
  // Numbers on a branch without stops are on it by their flag; the others by the stops they have on it.
  const leg = (stops: string[], own: string[], flagged: number[]): Leg => {
    const set = new Set(own.map(low))
    return { path: path(stops), routes: routes.flatMap((r, i) => (flagged.includes(i) || r.stops.some((s) => set.has(low(s))) ? [i] : [])) }
  }
  return {
    trunk: path(trunk),
    top: topLegs.map((l, i) => leg(l, l.slice(0, -1), i ? up.empty : up.bare)),
    bottom: bottomLegs.map((l, i) => leg(l, l.slice(1), i ? down.empty : down.bare)),
  }
}

/** One-way stops by name (lower case): a stop is one-way wherever a number serving it marks it so in its middle. */
function sharedDirs(routes: LineRoute[]): Map<string, StopDir> {
  const dirs = new Map<string, StopDir>()
  for (const r of routes.map(served))
    r.stops.forEach((s, i) => {
      const d = r.dirs?.[i]
      if (i > 0 && i < r.stops.length - 1 && d && d !== 'both') dirs.set(low(s), d)
    })
  return dirs
}

const flip = (d: StopDir): StopDir => (d === 'down' ? 'up' : d === 'up' ? 'down' : d)
const dirOf = (s: string, dirs: Map<string, StopDir>): StopDir => (isTwin(s) ? flip(dirs.get(low(s.slice(1))) ?? 'both') : (dirs.get(low(s)) ?? 'both'))

/**
 * One-way stops where a number ends, and the lane it reaches them on: going down at its last stop,
 * going up at its first. It turns back there, across to the other lane.
 */
function turns(routes: LineRoute[], dirs: Map<string, StopDir>): Map<string, 'down' | 'up'> {
  const out = new Map<string, 'down' | 'up'>()
  for (const { stops } of routes.map(served)) {
    if (stops.length < 2) continue
    const [first, last] = [low(stops[0]), low(stops[stops.length - 1])]
    if (dirs.has(last)) out.set(last, 'down')
    if (dirs.has(first) && !out.has(first)) out.set(first, 'up')
  }
  return out
}

/** Puts each turning stop's twin next to it, the lane the turn starts from first. */
function withTwins(stops: string[], dirs: Map<string, StopDir>, tw: Map<string, 'down' | 'up'>): string[] {
  return stops.flatMap((s) => {
    const from = tw.get(low(s))
    if (!from) return [s]
    return dirs.get(low(s)) === from ? [s, TWIN + s] : [TWIN + s, s]
  })
}

/**
 * The numbers as the graph counts them: shared stops take the line's directions, a number turns
 * back at a one-way end through the stop's twin, and each number that crosses a junction passes it,
 * so a ride is split there between the trunk and its leg.
 */
export function graphRoutes(routes: LineRoute[], layout: LineLayout | null): LineRoute[] {
  const dirs = sharedDirs(routes)
  const tw = turns(routes, dirs)
  const t = layout?.trunk.stops ?? []
  const real = (s: string) => low(isTwin(s) ? s.slice(1) : s)
  const top = layout?.top.length ? real(t[1]) : null
  const bottom = layout?.bottom.length ? real(t[t.length - 2]) : null
  return routes.map((r) => {
    const sv = served(r)
    const stops = withTwins(sv.stops, dirs, tw)
    const a = stops.findIndex((s) => real(s) === top)
    if (a > 0) stops.splice(a, 0, JUNCTION.top)
    const b = stops.findLastIndex((s) => real(s) === bottom)
    if (b >= 0 && b < stops.length - 1) stops.splice(b + 1, 0, JUNCTION.bottom)
    const skip = stops.flatMap((s, i) => (isJunction(s) || sv.pass.has(low(s)) || (isTwin(s) && i > 0 && i < stops.length - 1) ? [i] : []))
    return { ...r, stops, dirs: stops.map((s) => dirOf(s, dirs)), skip }
  })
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

/** The distance between two stops from their kilometre posts, or null when either post is unknown. */
export function lineDistance(l: LineRoutes, from: string, to: string): number | null {
  const posts = new Map<string, number>()
  for (const r of lineRoutes(l))
    r.stops.forEach((s, i) => {
      const km = r.kms?.[i]
      if (km != null && !posts.has(low(clean(s)))) posts.set(low(clean(s)), km)
    })
  const [a, b] = [posts.get(low(clean(from))), posts.get(low(clean(to)))]
  if (a === undefined || b === undefined || !clean(from) || !clean(to)) return null
  return Math.round(Math.abs(b - a) * 10) / 10
}
