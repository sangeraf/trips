import { describe, expect, it } from 'vitest'
import type { SavedLine, TransitTrip } from '../db/types'
import { hierOptions } from './suggest'

const trip = (categoryId: string, city: string, company: string, line: string, number: string) =>
  ({ id: `${city}${line}${number}`, mode: 'transit', categoryId, city, company, line, number, date: '2026-01-01' }) as TransitTrip
const trips = [
  trip('cat-train', 'Budapest', 'MÁV', 'Z72', '2712'),
  trip('cat-train', 'Budapest', 'MÁV', 'Z72', '2714'),
  trip('cat-train', 'Budapest', 'MÁV', 'S70', '2510'),
  trip('cat-bus', 'Budapest', 'BKV', '7', ''),
  trip('cat-bus', 'Gödöllő', 'Volánbusz', '2', ''),
]
const lines = [{ id: 'l', categoryId: 'cat-bus', city: 'Budapest', company: 'BKV', line: '9', stops: [], more: [{ line: '9A' }] }] as unknown as SavedLine[]
const scope = { categoryId: 'cat-bus', city: '', company: '', line: '', number: '' }
const values = (o: { value: string }[]) => o.map((x) => x.value)

describe('hierOptions', () => {
  it('limits every field by the earlier ones that are filled in', () => {
    expect(values(hierOptions(trips, lines, 'line', { ...scope, city: 'Budapest' })).sort()).toEqual(['7', '9', '9A', 'S70', 'Z72'])
    expect(values(hierOptions(trips, lines, 'line', { ...scope, city: 'Budapest', company: 'MÁV' })).sort()).toEqual(['S70', 'Z72'])
    expect(values(hierOptions(trips, lines, 'number', { ...scope, company: 'MÁV', line: 'z72' })).sort()).toEqual(['2712', '2714'])
    expect(values(hierOptions(trips, lines, 'company', { ...scope, city: 'Gödöllő', line: 'Z72' }))).toEqual(['Volánbusz'])
  })

  it('puts values of the same category first', () => {
    const o = hierOptions(trips, lines, 'company', scope)
    expect(o.find((x) => x.value === 'BKV')!.boost).toBeGreaterThan(o.find((x) => x.value === 'MÁV')!.boost!)
  })
})
