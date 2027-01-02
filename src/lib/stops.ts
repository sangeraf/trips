import type { Dataset, SavedLine, StopGroup, StopName, StopRef, Trip } from '../db/types'
import { isJunction, isTwin, lineRoutes, sameText } from './lines'

const low = (s: string) => s.trim().toLowerCase()

/** FNV-1a, so ids of groups made from old data are the same on every device. */
export function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(36)
}
export const autoGroupId = (city: string, name: string) => `st-${hash(`${low(city)}|${low(name)}`)}`

export const firstName = (g: StopGroup): StopName | undefined => g.names.find((n) => n.kind !== 'legacy') ?? g.names[0]
export const groupLabel = (g: StopGroup) => g.title?.trim() || firstName(g)?.name || ''

/** `title`, or `title (2)`, `(3)`… when another live group of the city already has it. */
export function freeTitle(groups: StopGroup[], city: string, title: string, self?: string): string {
  const taken = new Set(groups.filter((g) => !g.deleted && g.id !== self && sameText(g.city.trim(), city.trim())).map((g) => low(groupLabel(g))))
  let out = title.trim()
  for (let k = 2; taken.has(low(out)); k++) out = `${title.trim()} (${k})`
  return out
}

/** 0.30 and earlier: the main name was the group's title; it becomes the title and an other name. */
export function upgradeStopGroup(g: object) {
  const r = g as { title?: string; names?: { name: string; kind: string }[] }
  r.names ??= []
  r.title ??= (r.names.find((n) => n.kind === 'main') ?? r.names.find((n) => n.kind !== 'legacy') ?? r.names[0])?.name ?? ''
  for (const n of r.names) if (n.kind === 'main') n.kind = 'other'
}

/**
 * Stop names no live trip or saved line uses are dropped, and groups left without names are deleted.
 * Titles repeated within a city get a number, the oldest group keeping the plain one.
 */
export function tidyStops(ds: Pick<Dataset, 'trips' | 'lines' | 'stops'>, now: number): StopGroup[] {
  const all = stopMap(ds.stops)
  const used = new Set<string>()
  const mark = (ref: StopRef | null | undefined) => {
    const r = resolveStop(all, ref)
    if (r?.name) used.add(`${r.group.id}|${r.name.id}`)
  }
  for (const t of ds.trips) if (!t.deleted && t.mode === 'transit') [t.fromStop, t.toStop].forEach(mark)
  for (const l of ds.lines) if (!l.deleted) Object.values(l.stopRefs ?? {}).forEach(mark)
  const out = new Map<string, StopGroup>()
  const live: StopGroup[] = []
  for (const g of ds.stops) {
    if (g.deleted) continue
    const names = g.names.filter((n) => used.has(`${g.id}|${n.id}`))
    if (!names.length) out.set(g.id, { ...g, deleted: true, updatedAt: Math.max(now, g.updatedAt + 1) })
    else {
      const next = names.length < g.names.length ? { ...g, names, updatedAt: Math.max(now, g.updatedAt + 1) } : g
      if (next !== g) out.set(g.id, next)
      live.push(next)
    }
  }
  const seen: StopGroup[] = []
  for (const g of live.sort(older)) {
    const title = freeTitle(seen, g.city, groupLabel(g))
    if (title !== g.title) out.set(g.id, { ...g, title, updatedAt: Math.max(now, g.updatedAt + 1) })
    seen.push({ ...g, title })
  }
  return [...out.values()]
}
export const stopMap = (groups: StopGroup[]) => new Map(groups.map((g) => [g.id, g]))

/** The live group, following merges. */
export function resolveGroup(groups: Map<string, StopGroup>, id: string | null | undefined): StopGroup | undefined {
  for (let g = id ? groups.get(id) : undefined, n = 0; g && n < 50; g = g.mergedInto ? groups.get(g.mergedInto) : undefined, n++) {
    if (!g.deleted) return g
    if (!g.mergedInto) return undefined
  }
  return undefined
}

export function resolveStop(groups: Map<string, StopGroup>, ref: StopRef | null | undefined): { group: StopGroup; name: StopName | undefined } | undefined {
  const group = resolveGroup(groups, ref?.group)
  if (!group) return undefined
  // A name dropped as a duplicate when its group was merged lives on as the same-spelled name of the target.
  let name = group.names.find((n) => n.id === ref!.name)
  if (!name)
    for (const g of groups.values()) {
      const was = g.deleted && g.mergedInto ? g.names.find((n) => n.id === ref!.name) : undefined
      if (was && resolveGroup(groups, g.id) === group) {
        name = nameIn(group, was.name)
        break
      }
    }
  return { group, name }
}

/** The name shown for a trip or line stop: its picked name as currently spelled, else the saved text, else the stop's main name. */
export function stopText(groups: Map<string, StopGroup>, text: string, ref: StopRef | null | undefined) {
  const r = resolveStop(groups, ref)
  return r?.name?.name ?? (text || (r ? groupLabel(r.group) : ''))
}

/** Live groups of a city that have this name. */
export const groupsWithName = (groups: StopGroup[], city: string, name: string) =>
  groups.filter((g) => !g.deleted && sameText(g.city.trim(), city.trim()) && g.names.some((n) => sameText(n.name.trim(), name.trim())))

export const nameIn = (g: StopGroup, name: string) => g.names.find((n) => sameText(n.name.trim(), name.trim()))

export const older = (a: StopGroup, b: StopGroup) => (a.createdAt !== b.createdAt ? a.createdAt - b.createdAt : a.id < b.id ? -1 : 1)

/** Stop texts of a city line, without the markers of junctions and one-way twins. */
export const lineStopTexts = (l: SavedLine) =>
  [...new Set(lineRoutes(l).flatMap((r) => r.stops).filter((s) => s.trim() && !isJunction(s) && !isTwin(s) && s !== '\u0000'))]

export interface LinkResult {
  trips: Trip[]
  lines: SavedLine[]
  stops: StopGroup[]
}

/**
 * Links every city stop that has no (live) group: to a group of the city with that name, the one on the trip's saved line first,
 * else to a group made from the name. Deterministic, so every device links alike; timestamps are kept so it never beats a real edit.
 */
export function linkStops(ds: Pick<Dataset, 'trips' | 'lines' | 'stops'>, findLineFor: (t: Trip) => SavedLine | undefined): LinkResult {
  const all = new Map((ds.stops ?? []).map((g) => [g.id, g]))
  const changed = new Map<string, StopGroup>()
  // A group deleted while unused (on another device) comes back when a trip or line synced later still uses it.
  const refs = [
    ...ds.trips.flatMap((t) => (!t.deleted && t.mode === 'transit' ? [t.fromStop, t.toStop] : [])),
    ...(ds.lines ?? []).flatMap((l) => (l.deleted ? [] : Object.values(l.stopRefs ?? {}))),
  ]
  for (const r of refs) {
    let g = r ? all.get(r.group) : undefined
    for (let n = 0; g?.deleted && g.mergedInto && n < 50; n++) g = all.get(g.mergedInto)
    if (g?.deleted && !g.mergedInto) {
      const rec = { ...g, deleted: undefined, updatedAt: g.updatedAt + 1 }
      all.set(g.id, rec)
      changed.set(g.id, rec)
    }
  }
  const live = () => [...all.values()]
  const pick = (city: string, text: string, prefer?: StopRef | null): StopRef => {
    const found = groupsWithName(live(), city, text).sort(older)
    const pref = prefer && resolveGroup(all, prefer.group)
    const g = (pref && found.find((x) => x.id === pref.id)) ?? found[0]
    if (g) return { group: g.id, name: nameIn(g, text)!.id }
    // A live group at the made-up id was renamed since: the next id is tried, so it is never overwritten.
    for (let k = 0; ; k++) {
      const id = autoGroupId(city, k ? `${text}#${k}` : text)
      const cur = all.get(id)
      const via = resolveGroup(all, id)
      const n = via && nameIn(via, text)
      if (n) return { group: via.id, name: n.id }
      if (via) continue
      const nameId = `sn-${id.slice(3)}`
      const title = freeTitle(live(), city, text)
      const rec: StopGroup = cur
        ? { ...cur, deleted: undefined, mergedInto: undefined, title, names: [{ id: nameId, name: text.trim(), kind: 'other' }], updatedAt: cur.updatedAt + 1 }
        : { id, city: city.trim(), title, names: [{ id: nameId, name: text.trim(), kind: 'other' }], createdAt: 0, updatedAt: 0 }
      all.set(id, rec)
      changed.set(id, rec)
      return { group: id, name: nameId }
    }
  }
  const ok = (ref: StopRef | null | undefined) => !!resolveStop(all, ref)?.name
  // A name lost to a newer copy of its group (added offline on another device) is put back, so the pick survives sync.
  const restore = (ref: StopRef | null | undefined, text: string): StopRef | undefined => {
    const g = ref && resolveGroup(all, ref.group)
    if (!g) return undefined
    const moved = [...all.values()].find((x) => !x.deleted && x.names.some((y) => y.id === ref.name))
    if (moved) return { group: moved.id, name: ref.name }
    const n = nameIn(g, text)
    if (n) return { group: g.id, name: n.id }
    const rec: StopGroup = { ...g, names: [...g.names, { id: ref.name, name: text.trim(), kind: 'other' }], updatedAt: g.updatedAt + 1 }
    all.set(g.id, rec)
    changed.set(g.id, rec)
    return { group: g.id, name: ref.name }
  }

  // A stored trip end has only its stop: a name gone from it is looked up by id elsewhere, else the trip keeps the stop under its main name.
  const keep = (ref: StopRef | null | undefined): StopRef | null => {
    const moved = ref && live().find((x) => !x.deleted && x.names.some((y) => y.id === ref.name))
    if (moved) return { group: moved.id, name: ref.name }
    const g = ref && resolveGroup(all, ref.group)
    const main = g && firstName(g)
    return g && main ? { group: g.id, name: main.id } : null
  }

  const lines: SavedLine[] = []
  const lineNow = new Map<string, SavedLine>()
  for (const l of ds.lines ?? []) {
    if (l.deleted) continue
    let refs = l.stopRefs
    for (const s of lineStopTexts(l)) {
      if (ok(refs?.[low(s)])) continue
      refs = { ...refs, [low(s)]: restore(refs?.[low(s)], s) ?? pick(l.city, s) }
    }
    if (refs !== l.stopRefs) {
      const nl = { ...l, stopRefs: refs }
      lines.push(nl)
      lineNow.set(l.id, nl)
    }
  }
  const trips: Trip[] = []
  for (const t of ds.trips) {
    if (t.deleted || t.mode !== 'transit') continue
    let next = t
    for (const side of ['from', 'to'] as const) {
      const key = side === 'from' ? 'fromStop' : 'toStop'
      const text = t[side] ?? ''
      if (ok(next[key])) continue
      if (!text.trim()) {
        if (next[key]) next = { ...next, [key]: keep(next[key]) }
        continue
      }
      const line = findLineFor(t)
      const onLine = line && (lineNow.get(line.id) ?? line).stopRefs?.[low(text)]
      next = { ...next, [key]: restore(next[key], text) ?? pick(t.city, text, onLine) }
    }
    if (next !== t) trips.push(next)
  }
  return { trips, lines, stops: [...changed.values()] }
}

/** Statistics key of a trip end: its group, else the text. */
export function stopKey(groups: Map<string, StopGroup>, text: string, ref: StopRef | null | undefined): { key: string; label: string } {
  const g = resolveGroup(groups, ref?.group)
  return g ? { key: `g:${g.id}`, label: groupLabel(g) } : { key: low(text), label: text }
}

/** Lines with their stops renamed in a group; stops are matched by text, so this is done once for the whole dataset. */
function renameLine(l: SavedLine, groups: Map<string, StopGroup>): SavedLine {
  const to = new Map<string, string>()
  // A rename onto another stop of the line is skipped, so two stops never merge into one.
  const taken = new Set([...Object.keys(l.stopRefs ?? {}), ...lineStopTexts(l).map(low)])
  for (const [k, ref] of Object.entries(l.stopRefs ?? {})) {
    const n = resolveStop(groups, ref)?.name?.name
    if (n && low(n) !== k && !taken.has(low(n))) {
      to.set(k, n)
      taken.add(low(n))
    }
  }
  if (!to.size) return l
  const ren = (s: string) => to.get(low(s)) ?? s
  const route = <R extends { stops: string[] }>(r: R): R => ({ ...r, stops: r.stops.map(ren) })
  return {
    ...route(l),
    more: l.more?.map(route),
    stopRefs: Object.fromEntries(Object.entries(l.stopRefs!).map(([k, r]) => [low(ren(k)), r])),
  }
}

/** A ref pointing at its live group, so merged groups compare equal. */
function live(groups: Map<string, StopGroup>, ref: StopRef | null | undefined) {
  const g = ref && resolveGroup(groups, ref.group)
  return !ref || !g || g.id === ref.group ? ref : { ...ref, group: g.id }
}

/** City trips and lines show the current spelling of their picked stop names. */
/** Also points every ref at its live group. */
export function withStopNames<D extends Pick<Dataset, 'trips' | 'lines' | 'stops'>>(ds: D): D {
  if (!ds.stops?.length) return ds
  const groups = stopMap(ds.stops)
  const trips = ds.trips.map((t) => {
    if (t.mode !== 'transit') return t
    const from = stopText(groups, t.from ?? '', t.fromStop)
    const to = stopText(groups, t.to ?? '', t.toStop)
    const [fromStop, toStop] = [live(groups, t.fromStop), live(groups, t.toStop)]
    return from === t.from && to === t.to && fromStop === t.fromStop && toStop === t.toStop ? t : { ...t, from, to, fromStop, toStop }
  })
  const lines = ds.lines.map((l) => {
    if (!l.stopRefs) return l
    const r = renameLine(l, groups)
    return { ...r, stopRefs: Object.fromEntries(Object.entries(r.stopRefs!).map(([k, x]) => [k, live(groups, x)!])) }
  })
  return { ...ds, trips, lines }
}

/** City trips per stop group. */
export function stopUses(trips: Trip[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const x of trips) if (!x.deleted && x.mode === 'transit') for (const r of [x.fromStop, x.toStop]) if (r) m.set(r.group, (m.get(r.group) ?? 0) + 1)
  return m
}

/** A trip end with a stop stores only the stop: its name comes from the stop group. */
export function stripStopText(t: object) {
  const r = t as Record<string, unknown>
  if (r.mode !== 'transit') return
  if (r.fromStop) delete r.from
  if (r.toStop) delete r.to
  if (r.kmManual === false) r.distanceKm = null
}
export function storedTrip<T extends object>(t: T): T {
  const r = { ...t }
  stripStopText(r)
  return r
}
