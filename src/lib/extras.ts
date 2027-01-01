import { typeKey } from '../db/merge'
import { hasBodyType, type ExtraField, type SavedLine, type Trip, type VehicleType, type VehiclePool, type VehicleUnit } from '../db/types'
import { findLine, tripLineIdentity, type LineFields } from './lines'
import { clean, normalize } from './text'

const MIGRATED = {
  carriage: { id: 'field-carriage', name: 'Kocsi' },
  seatColor: { id: 'field-seat-color', name: 'Ülés színe' },
} as const
/** 0.30.1 and earlier: the built-in seat colour keys, in Hungarian as the app showed them. */
const SEAT_COLOR_HU: Record<string, string> = { brown: 'Barna', red: 'Vörös', blue: 'Kék', mav: 'MÁV', new: 'Új' }

const field = (id: string, name: string): ExtraField => ({ id, name, all: true, vehicleTypeIds: [], categoryIds: [], lineIds: [], createdAt: 0, updatedAt: 0 })

/**
 * 0.30.1 and earlier: the HÉV carriage and seat colour become values of the extra fields Kocsi and Ülés színe.
 * Deterministic, so every device converts alike. The ids of the fields it fills are added to `made`.
 */
export function upgradeExtrasTrip(t: object, made: Set<string>): void {
  const r = t as Record<string, unknown>
  for (const key of ['carriage', 'seatColor'] as const) {
    const v = typeof r[key] === 'string' ? (r[key] as string).trim() : ''
    delete r[key]
    if (!v) continue
    const { id } = MIGRATED[key]
    r.extras = { ...(r.extras as Record<string, string> | undefined), [id]: key === 'seatColor' && Object.hasOwn(SEAT_COLOR_HU, v) ? SEAT_COLOR_HU[v] : v }
    made.add(id)
  }
}

/** Upgrades trips of an older version in place and returns the fields their values need, attached to every transit trip. */
export function upgradeExtras(trips: object[]): ExtraField[] {
  const made = new Set<string>()
  for (const t of trips) upgradeExtrasTrip(t, made)
  return Object.values(MIGRATED)
    .filter((m) => made.has(m.id))
    .map((m) => field(m.id, m.name))
}

/** Fields made from old data that are missing; never ones that were deleted (they are present as tombstones). */
export const missingFields = (have: ExtraField[], made: ExtraField[]) => made.filter((f) => !have.some((h) => h.id === f.id))

/** Live fields in the order they were made. */
export const liveFields = (fields: ExtraField[]) =>
  fields.filter((f) => !f.deleted).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

export interface FieldTarget extends LineFields {
  /** The vehicle types the trip's vehicle may be. */
  vehicleTypeIds: string[]
}

export function fieldApplies(f: ExtraField, t: FieldTarget, lines: SavedLine[]): boolean {
  if (f.all) return true
  if (t.mode !== 'transit') return false
  if (t.categoryId && f.categoryIds.includes(t.categoryId)) return true
  if (t.vehicleTypeIds.some((id) => f.vehicleTypeIds.includes(id))) return true
  if (!f.lineIds.length) return false
  const line = findLine(lines, tripLineIdentity(t))
  return !!line && f.lineIds.includes(line.id)
}

/** A saved trip's vehicle type. */
export function tripTarget(t: Trip, units: Map<string, VehicleUnit>): FieldTarget {
  const type = t.vehicleUnitId ? units.get(t.vehicleUnitId)?.vehicleTypeId : undefined
  return { ...t, vehicleTypeIds: type ? [type] : [] }
}

/** The type a vehicle typed in the form is saved as (see resolveVehicle). */
export function typedVehicleTypes(types: VehicleType[], pool: VehiclePool, manufacturer: string, model: string, bodyType: string, licence: string): string[] {
  const t = { pool, manufacturer: clean(manufacturer), model: clean(model), bodyType: hasBodyType(pool) ? clean(bodyType) : '' }
  if (!t.manufacturer && !t.model && !t.bodyType && !clean(licence)) return []
  const k = typeKey(t)
  return types.filter((v) => !v.deleted && v.pool === pool && typeKey(v) === k).map((v) => v.id)
}

/** Values used before for a field, most used first. */
export function extraOptions(trips: Trip[], fieldId: string): { value: string; count: number }[] {
  const m = new Map<string, { value: string; count: number }>()
  for (const t of trips) {
    const v = !t.deleted && t.mode === 'transit' ? t.extras?.[fieldId] : undefined
    if (!v) continue
    const k = normalize(v)
    const cur = m.get(k)
    if (cur) cur.count++
    else m.set(k, { value: v, count: 1 })
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}

/** Trips with a value per field. */
export function fieldUses(trips: Trip[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of trips) if (!t.deleted && t.mode === 'transit') for (const [k, v] of Object.entries(t.extras ?? {})) if (v) m.set(k, (m.get(k) ?? 0) + 1)
  return m
}

/** Keeps the values of the given fields, trimmed, and drops empty ones; undefined when none is left. */
export function cleanExtras(extras: Record<string, string> | undefined, keep: (id: string) => boolean): Record<string, string> | undefined {
  const out = Object.fromEntries(
    Object.entries(extras ?? {})
      .map(([k, v]) => [k, clean(v)] as const)
      .filter(([k, v]) => v && keep(k)),
  )
  return Object.keys(out).length ? out : undefined
}
