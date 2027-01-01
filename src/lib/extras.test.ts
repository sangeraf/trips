import { describe, expect, it } from 'vitest'
import type { ExtraField, SavedLine } from '../db/types'
import { cleanExtras, extraOptions, fieldApplies, missingFields, typedVehicleTypes, upgradeExtras } from './extras'

const F = (p: Partial<ExtraField>): ExtraField => ({ id: 'f', name: 'F', all: false, vehicleTypeIds: [], categoryIds: [], lineIds: [], createdAt: 1, updatedAt: 1, ...p })

describe('upgradeExtras', () => {
  it('moves carriage and seat colour into extras and makes only the fields used', () => {
    const trips: Record<string, unknown>[] = [
      { id: 'a', mode: 'transit', carriage: '2', seatColor: 'mav' },
      { id: 'b', mode: 'transit', carriage: '', seatColor: 'zöld csíkos' },
      { id: 'c', mode: 'transit', carriage: '', seatColor: '' },
    ]
    const made = upgradeExtras(trips)
    expect(trips[0]).toEqual({ id: 'a', mode: 'transit', extras: { 'field-carriage': '2', 'field-seat-color': 'MÁV' } })
    expect(trips[1]).toEqual({ id: 'b', mode: 'transit', extras: { 'field-seat-color': 'zöld csíkos' } })
    expect(trips[2]).toEqual({ id: 'c', mode: 'transit' })
    expect(made.map((f) => [f.id, f.name, f.all])).toEqual([['field-carriage', 'Kocsi', true], ['field-seat-color', 'Ülés színe', true]])
  })
  it('keeps custom seat colours that look like object keys', () => {
    const trips: Record<string, unknown>[] = [{ id: 'a', mode: 'transit', seatColor: 'toString' }]
    upgradeExtras(trips)
    expect(trips[0].extras).toEqual({ 'field-seat-color': 'toString' })
  })
  it('makes no field without data, and never revives a deleted one', () => {
    expect(upgradeExtras([{ id: 'a', mode: 'transit' }])).toEqual([])
    const made = upgradeExtras([{ id: 'a', mode: 'transit', carriage: '1' }])
    expect(missingFields([F({ id: 'field-carriage', deleted: true })], made)).toEqual([])
  })
})

describe('fieldApplies', () => {
  const line = { id: 'L', categoryId: 'cat-hev', city: 'Budapest', company: '', line: 'H5', stops: [] } as unknown as SavedLine
  const trip = { mode: 'transit' as const, categoryId: 'cat-hev', city: 'Budapest', company: '', line: 'H5', vehicleTypeIds: ['mxa'] }
  it('matches by vehicle type, category, saved line or everywhere', () => {
    expect(fieldApplies(F({ all: true }), { ...trip, vehicleTypeIds: [] }, [])).toBe(true)
    expect(fieldApplies(F({ vehicleTypeIds: ['mxa'] }), trip, [])).toBe(true)
    expect(fieldApplies(F({ vehicleTypeIds: ['mxa'] }), { ...trip, vehicleTypeIds: [] }, [])).toBe(false)
    expect(fieldApplies(F({ categoryIds: ['cat-hev'] }), trip, [])).toBe(true)
    expect(fieldApplies(F({ lineIds: ['L'] }), trip, [line])).toBe(true)
    expect(fieldApplies(F({ lineIds: ['L'] }), { ...trip, line: 'H6' }, [line])).toBe(false)
  })
})

describe('extra values', () => {
  it('suggests the most used values first', () => {
    const t = (v: string) => ({ mode: 'transit', extras: { f: v } }) as never
    expect(extraOptions([t('Kék'), t('Barna'), t('barna')], 'f').map((o) => [o.value, o.count])).toEqual([['Barna', 2], ['Kék', 1]])
  })
  it('keeps only non-empty values of kept fields', () => {
    expect(cleanExtras({ a: '  x  y ', b: ' ', c: 'z' }, (k) => k !== 'c')).toEqual({ a: 'x y' })
    expect(cleanExtras({ a: '' }, () => true)).toBeUndefined()
  })
})

describe('typedVehicleTypes', () => {
  const v = (id: string, p: object) => ({ id, pool: 'bus', manufacturer: 'Mercedes', model: 'Citaro', bodyType: '', createdAt: 0, updatedAt: 0, ...p }) as never
  const types = [v('std', { bodyType: 'standard' }), v('art', { bodyType: 'articulated' }), v('none', { manufacturer: '', model: '' })]
  it('matches the type the vehicle is saved as', () => {
    expect(typedVehicleTypes(types, 'bus', 'mercedes', 'Citaro', 'articulated', '')).toEqual(['art'])
    expect(typedVehicleTypes(types, 'bus', '', '', '', 'NLE-123')).toEqual(['none'])
    expect(typedVehicleTypes(types, 'bus', '', '', '', '')).toEqual([])
  })
})
