import { describe, expect, it } from 'vitest'
import type { Trip } from '../db/types'
import { avgMin, byWeekday, delayStats, elapsedMin, lineKey, newestFirst, sortAgg, startMin, type Agg } from './stats'

const agg = (label: string, count: number, minutes: number, timed = count): Agg => ({ key: label, label, count, minutes, timed, km: 0, first: '', last: '' })

describe('sortAgg', () => {
  const list = [agg('b', 1, 90), agg('', 5, 10), agg('A10', 3, 30), agg('A9', 2, 60)]
  it('sorts A–Z with numbers in order and unnamed last', () => {
    expect(sortAgg(list, 'abc').map((a) => a.label)).toEqual(['A9', 'A10', 'b', ''])
  })
  it('sorts by count or time descending', () => {
    expect(sortAgg(list, 'count').map((a) => a.count)).toEqual([5, 3, 2, 1])
    expect(sortAgg(list, 'time').map((a) => a.minutes)).toEqual([90, 60, 30, 10])
  })
  it('sorts by average per timed trip, untimed last', () => {
    const l = [agg('a', 4, 40, 2), agg('b', 1, 30), agg('c', 3, 0, 0), agg('d', 2, 10)]
    expect(avgMin(l[0])).toBe(20)
    expect(avgMin(l[2])).toBeNull()
    expect(sortAgg(l, 'avgAsc').map((a) => a.label)).toEqual(['d', 'a', 'b', 'c'])
    expect(sortAgg(l, 'avgDesc').map((a) => a.label)).toEqual(['b', 'a', 'd', 'c'])
  })
})

describe('long-distance stats', () => {
  const trip = (line: string, delayMin: number | null, actualDurationMin: number | null = null, number = '1') =>
    ({ mode: 'transit', categoryId: 'cat-train', city: '', company: 'MÁV', line, number, delayMin, durationMin: 60, actualDurationMin }) as Trip
  it('uses the actual duration for elapsed time when known', () => {
    expect(elapsedMin(trip('1', null, 75))).toBe(75)
    expect(elapsedMin(trip('1', null))).toBe(60)
  })
  it('groups lines by company, type and line name, never by service number', () => {
    expect(lineKey(trip('Tokaj', 0, null, '236'))?.[0]).toEqual(lineKey(trip('Tokaj', 5, null, '238'))?.[0])
    expect(lineKey(trip('Tokaj', 0))?.[0].label).toBe('Tokaj')
    expect(lineKey(trip('', 0))).toBeNull()
    expect(lineKey({ ...trip('Tokaj', 0), categoryId: 'cat-coach' } as Trip)?.[0].key).not.toBe(lineKey(trip('Tokaj', 0))?.[0].key)
    expect(lineKey(trip('Tokaj', 0))?.[0].key).not.toBe(lineKey(trip('Hernád', 0))?.[0].key)
  })
  it('averages delays, counts on-time trips and ranks lines by average delay', () => {
    const s = delayStats([trip('1', 10), trip('1', 20), trip('2', -2), trip('2', 5), trip('3', null)], (t) => (t.mode === 'transit' ? t.line : ''))
    expect(s).toMatchObject({ count: 4, avg: 8.25, onTime: 2, max: 20 })
    expect(s.byLine.map((l) => [l.label, l.avg])).toEqual([['1', 15], ['2', 1.5]])
  })
})

describe('byWeekday', () => {
  it('buckets trips Monday first and keeps empty days', () => {
    const d = (date: string) => ({ date, mode: 'transit', durationMin: 10 }) as unknown as Trip
    const w = byWeekday([d('2026-11-23'), d('2026-11-29'), d('2026-11-30'), d('2026-13-01'), d('')])
    expect(w.map((x) => x.count)).toEqual([2, 0, 0, 0, 0, 0, 1])
  })
})

describe('trip order', () => {
  const trip = (id: string, createdAt: number, x: Partial<Record<string, unknown>> = {}) =>
    ({ id, mode: 'transit', date: '2026-12-21', departureTime: '', arrivalTime: '', durationMin: null, createdAt, ...x }) as unknown as Trip
  it('starts at the departure, else the arrival less the duration, else the arrival', () => {
    expect(startMin(trip('a', 1, { departureTime: '08:00', arrivalTime: '09:00' }))).toBe(480)
    expect(startMin(trip('a', 1, { arrivalTime: '09:00', durationMin: 30 }))).toBe(510)
    expect(startMin(trip('a', 1, { arrivalTime: '09:00' }))).toBe(540)
    expect(startMin(trip('a', 1, { arrivalTime: '01:00', durationMin: 120 }))).toBe(1380)
    expect(startMin(trip('a', 1))).toBeNull()
  })
  it('sorts newest first, a trip without times right after the one logged before it', () => {
    const list = [
      trip('morning', 1, { departureTime: '08:00' }),
      trip('noon', 2, { arrivalTime: '12:30', durationMin: 20 }),
      trip('untimed', 3),
      trip('evening', 4, { departureTime: '18:00' }),
      trip('older', 0, { date: '2026-12-20', departureTime: '23:00' }),
    ]
    expect(newestFirst(list).map((t) => t.id)).toEqual(['evening', 'untimed', 'noon', 'morning', 'older'])
  })
})
