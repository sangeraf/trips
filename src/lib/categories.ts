import type { Category, Level, SavedLine, Trip, TransitPool } from '../db/types'
import { hash } from './stops'

const B = (id: string, pool: TransitPool, level: Level): Category => ({ id, name: '', pool, level, createdAt: 0, updatedAt: 0 })

/** Seeded on every device with the same ids, so they never duplicate; a deleted one stays deleted. */
export const BUILTIN_CATEGORIES: Category[] = [
  B('cat-metro', 'rail', 'city'),
  B('cat-tram', 'tram', 'city'),
  B('cat-trolleybus', 'trolleybus', 'city'),
  B('cat-bus', 'bus', 'city'),
  B('cat-hev', 'rail', 'suburban'),
  B('cat-train', 'rail', 'long'),
  B('cat-coach', 'bus', 'long'),
]
/** Until extra fields come, the HÉV carriage and seat colour belong to this category. */
export const HEV_CATEGORY = 'cat-hev'
export const DEFAULT_CATEGORY = 'cat-bus'

const CITY: Record<string, string> = { metro: 'cat-metro', tram: 'cat-tram', trolleybus: 'cat-trolleybus', bus: 'cat-bus', commuter: 'cat-hev' }
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** 0.28 and earlier: the category of a city transit type, or of a long-distance type and its line type text (IC, Személy…). */
function oldCategory(mode: string, subtype: string, lineType: string, made: Map<string, Category>): string {
  if (mode === 'city') return CITY[subtype] ?? DEFAULT_CATEGORY
  const pool: TransitPool = subtype === 'coach' ? 'bus' : 'rail'
  const text = lineType.trim()
  if (!text) return pool === 'bus' ? 'cat-coach' : 'cat-train'
  const id = `cat-${hash(`${pool}|${text.toLowerCase()}`)}`
  if (!made.has(id)) made.set(id, { id, name: text, pool, level: 'long', createdAt: 0, updatedAt: 0 })
  return id
}

/**
 * 0.28 and earlier: city and long-distance trips become transit trips with a category; the line type text becomes
 * a category of its own. Deterministic, so every device converts alike. Categories it makes are added to `made`.
 */
export function upgradeTransitTrip(t: object, made: Map<string, Category>): void {
  const r = t as Record<string, unknown>
  if (r.mode !== 'city' && r.mode !== 'long') return
  const long = r.mode === 'long'
  r.categoryId = oldCategory(str(r.mode), str(long ? r.longType : r.transitType), str(r.lineType), made)
  if (long) {
    r.line = str(r.lineName)
    r.city = ''
  } else {
    r.company = ''
    r.number = ''
    r.distanceKm = null
    r.actualDeparture = ''
    r.actualArrival = ''
    r.actualDurationMin = null
    r.delayMin = null
  }
  r.mode = 'transit'
  for (const k of ['transitType', 'longType', 'lineType', 'lineName']) delete r[k]
}

export function upgradeLine(l: object, made: Map<string, Category>): void {
  const r = l as Record<string, unknown>
  if (typeof r.categoryId === 'string') return
  r.categoryId = oldCategory(str(r.mode), str(r.subtype), str(r.lineType), made)
  for (const k of ['mode', 'subtype', 'lineType']) delete r[k]
}

/** Upgrades records of an older version in place and returns the categories they need. */
export function upgradeTransit(ds: { trips: object[]; lines?: object[] }): Category[] {
  const made = new Map<string, Category>()
  for (const t of ds.trips) upgradeTransitTrip(t, made)
  for (const l of ds.lines ?? []) upgradeLine(l, made)
  return [...made.values()]
}

/** Built-ins and categories made from old data that are missing; never ones that were deleted (they are present as tombstones). */
export function missingCategories(have: Category[], made: Category[] = []): Category[] {
  const ids = new Set(have.map((c) => c.id))
  return [...BUILTIN_CATEGORIES, ...made].filter((c) => !ids.has(c.id))
}

export const categoryMap = (cats: Category[]) => new Map(cats.map((c) => [c.id, c]))

/** Trips and lines per category. */
export function categoryUses(trips: Trip[], lines: SavedLine[] = []): Map<string, number> {
  const m = new Map<string, number>()
  for (const x of trips) if (!x.deleted && x.mode === 'transit') m.set(x.categoryId, (m.get(x.categoryId) ?? 0) + 1)
  for (const l of lines) if (!l.deleted) m.set(l.categoryId, m.get(l.categoryId) ?? 0)
  return m
}

const BUILTIN_COLOR: Record<string, string> = {
  'cat-metro': 'bg-blue-600',
  'cat-tram': 'bg-yellow-500',
  'cat-trolleybus': 'bg-red-600',
  'cat-bus': 'bg-sky-600',
  'cat-hev': 'bg-green-700',
  'cat-train': 'bg-indigo-700',
  'cat-coach': 'bg-orange-600',
}
const POOL_COLOR: Record<string, Record<string, string>> = {
  rail: { city: 'bg-blue-600', suburban: 'bg-green-700', long: 'bg-indigo-700' },
  bus: { city: 'bg-sky-600', suburban: 'bg-lime-700', long: 'bg-orange-600' },
  tram: { city: 'bg-yellow-500', suburban: 'bg-yellow-600', long: 'bg-yellow-700' },
  trolleybus: { city: 'bg-red-600', suburban: 'bg-red-700', long: 'bg-red-800' },
}
export const categoryColor = (c: Category | undefined) =>
  !c ? 'bg-slate-500' : (BUILTIN_COLOR[c.id] ?? POOL_COLOR[c.pool]?.[c.level] ?? 'bg-slate-500')

/** Live categories, most used first, then by name. */
export function sortedCategories(cats: Category[], trips: Trip[], label: (c: Category) => string): Category[] {
  const uses = categoryUses(trips)
  return cats
    .filter((c) => !c.deleted)
    .sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || label(a).localeCompare(label(b)))
}

export interface CategoryFilterValue {
  level: Level | ''
  category: string
}
export const matchesCategory = (f: CategoryFilterValue, cats: Map<string, Category>, id: string) =>
  f.category ? id === f.category : !f.level || cats.get(id)?.level === f.level
