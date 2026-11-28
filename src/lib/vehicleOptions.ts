import { alive } from '../db/repo'
import { BUS_BODY_TYPES, type VehicleMode, type VehicleType, type VehicleUnit } from '../db/types'
import { bodyTypeLabel } from '../i18n'
import type { Option } from './suggest'
import { normalize } from './text'

export type VehicleData = { manufacturer: string; model: string; bodyType: string }

export function mergeOptions(entries: { value: string; count: number; label?: string; data?: VehicleData }[]) {
  const m = new Map<string, Option<VehicleData>>()
  for (const e of entries) {
    if (!e.value) continue
    const k = `${normalize(e.value)}|${e.label ?? ''}`
    const cur = m.get(k)
    if (cur) cur.count += e.count
    else m.set(k, { ...e })
  }
  return [...m.values()]
}

/** Suggestions for the vehicle fields from one vehicle pool; `unitUse` counts how often each unit was used. */
export function vehicleOptions(
  unitUse: Map<string, number>,
  vehicleTypes: VehicleType[],
  vehicleUnits: VehicleUnit[],
  mode: VehicleMode,
  subtype: string,
  manufacturer: string,
  model: string,
) {
  const types = vehicleTypes.filter((vt) => alive(vt) && vt.mode === mode && vt.subtype === subtype)
  const units = vehicleUnits.filter((u) => alive(u))
  const typeUse = (id: string) => units.filter((u) => u.vehicleTypeId === id).reduce((n, u) => n + (unitUse.get(u.id) ?? 0), 0)
  const mf = normalize(manufacturer)
  const md = normalize(model)
  const matching = types.filter((vt) => (!mf || normalize(vt.manufacturer) === mf) && (!md || normalize(vt.model) === md))
  return {
    manufacturers: mergeOptions(types.map((vt) => ({ value: vt.manufacturer, count: typeUse(vt.id) }))),
    models: mergeOptions(
      types.filter((vt) => !mf || normalize(vt.manufacturer) === mf).map((vt) => ({ value: vt.model, count: typeUse(vt.id) })),
    ),
    licences: mergeOptions(
      (matching.length ? matching : types).flatMap((vt) =>
        units
          .filter((u) => u.vehicleTypeId === vt.id && u.licence)
          .map((u) => ({
            value: u.licence,
            label: `${vt.manufacturer} ${vt.model}`.trim(),
            count: unitUse.get(u.id) ?? 0,
            data: { manufacturer: vt.manufacturer, model: vt.model, bodyType: vt.bodyType },
          })),
      ),
    ),
    bodyTypes: mergeOptions([
      ...BUS_BODY_TYPES.map((k) => ({ value: bodyTypeLabel(k), count: 0 })),
      ...types.filter((vt) => vt.bodyType).map((vt) => ({ value: bodyTypeLabel(vt.bodyType), count: typeUse(vt.id) })),
    ]),
  }
}

export function unitUsage(records: { vehicleUnitId: string | null; deleted?: boolean }[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of records) if (!r.deleted && r.vehicleUnitId) m.set(r.vehicleUnitId, (m.get(r.vehicleUnitId) ?? 0) + 1)
  return m
}
