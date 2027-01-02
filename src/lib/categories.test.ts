import { beforeEach, describe, expect, it } from 'vitest'
import { TripsDb } from '../db/db'
import { emptyDraft, loadAll, mergeCategory, moveLinesToCategory, saveCategory, saveLine, saveTrip } from '../db/repo'
import type { TransitTrip } from '../db/types'
import { missingCategories, upgradeTransit } from './categories'
import { dedupe } from '../db/merge'

let d: TripsDb
let n = 0
beforeEach(async () => {
  d = new TripsDb(`categories-${n++}`)
  await d.open()
})

describe('0.28 data', () => {
  const old = () => ({
    trips: [
      { id: 'h', mode: 'city', transitType: 'commuter', city: 'Budapest', line: 'H5', from: 'Batthyány tér', to: 'Szentendre', carriage: 'first', seatColor: 'red' },
      { id: 'i', mode: 'long', longType: 'train', company: 'MÁV', lineType: 'IC', lineName: 'Tokaj', number: '560', from: 'Keleti', to: 'Miskolc', distanceKm: 183, delayMin: 5 },
      { id: 'i2', mode: 'long', longType: 'train', company: 'MÁV', lineType: 'ic ', lineName: '', number: '562', from: 'Keleti', to: 'Miskolc', distanceKm: 183, delayMin: 0 },
      { id: 't', mode: 'long', longType: 'train', company: 'MÁV', lineType: '', lineName: '', number: '1', from: 'a', to: 'b' },
      { id: 'c', mode: 'long', longType: 'coach', company: 'Volán', lineType: '', lineName: '', number: '', from: 'a', to: 'b' },
    ] as Record<string, unknown>[],
    lines: [
      { id: 'l', mode: 'city', subtype: 'tram', city: 'Budapest', company: '', lineType: '', line: '4', stops: ['a', 'b'] },
      { id: 'l2', mode: 'long', subtype: 'train', city: '', company: 'MÁV', lineType: 'IC', line: 'Tokaj', stops: ['a', 'b'] },
    ] as Record<string, unknown>[],
  })

  it('gives every trip and line a category, the same one on every device', () => {
    const a = old()
    const made = upgradeTransit(a)
    const [h, i, i2, t, c] = a.trips
    expect(h).toMatchObject({ mode: 'transit', categoryId: 'cat-hev', line: 'H5', carriage: 'first', seatColor: 'red', company: '', number: '', distanceKm: null })
    expect(i).toMatchObject({ mode: 'transit', company: 'MÁV', line: 'Tokaj', number: '560', city: '', distanceKm: 183, delayMin: 5 })
    expect(i).not.toHaveProperty('lineType')
    expect(i).not.toHaveProperty('longType')
    expect(i2.categoryId).toBe(i.categoryId)
    expect(made).toEqual([expect.objectContaining({ id: i.categoryId, name: 'IC', pool: 'rail', level: 'long' })])
    expect([t.categoryId, c.categoryId]).toEqual(['cat-train', 'cat-coach'])
    expect(a.lines.map((l) => l.categoryId)).toEqual(['cat-tram', i.categoryId])
    expect(a.lines[0]).not.toHaveProperty('subtype')
    const b = old()
    upgradeTransit(b)
    expect(b.trips.map((x) => x.categoryId)).toEqual(a.trips.map((x) => x.categoryId))
  })

  it('adds built-in categories, never ones deleted since', () => {
    const all = missingCategories([])
    expect(all.map((c) => c.id)).toContain('cat-hev')
    expect(missingCategories([{ ...all[0], deleted: true }]).map((c) => c.id)).not.toContain(all[0].id)
  })
})

describe('category editing', () => {
  it('starts with the built-in categories and takes the vehicle pool from the category', async () => {
    const ds = await loadAll(d)
    expect(ds.categories.map((c) => c.id)).toContain('cat-metro')
    const sz = await saveCategory({ name: 'S/Z', pool: 'rail', level: 'suburban' }, d)
    const t = await saveTrip({ ...emptyDraft('transit'), categoryId: sz.id, line: 'Z72', manufacturer: 'Stadler', model: 'FLIRT', licence: '415 001', distanceKm: 40, kmManual: true }, d)
    const ic = await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-train', manufacturer: 'Stadler', model: 'FLIRT', licence: '415 001' }, d)
    expect(ic.vehicleUnitId).toBe(t.vehicleUnitId)
    expect(t).toMatchObject({ distanceKm: 40 })
  })

  it('merges a category into another with its trips and lines', async () => {
    const a = await saveCategory({ name: 'Személy', pool: 'rail', level: 'long' }, d)
    await saveTrip({ ...emptyDraft('transit'), categoryId: a.id, line: 'Z72' }, d)
    await saveLine({ categoryId: a.id, city: '', company: 'MÁV', line: 'Z72', stops: ['Keleti', 'Gödöllő'] }, d)
    await mergeCategory(a.id, 'cat-train', d)
    const ds = await loadAll(d)
    expect(ds.trips.map((x) => (x as TransitTrip).categoryId)).toEqual(['cat-train'])
    expect(ds.lines.map((x) => x.categoryId)).toEqual(['cat-train'])
    expect(ds.categories.find((c) => c.id === a.id)?.deleted).toBe(true)
  })

  it('adds the numbers of a moved line to the same line already in the category', async () => {
    const a = await saveCategory({ name: 'Személy', pool: 'rail', level: 'long' }, d)
    const old = await saveLine({ categoryId: 'cat-train', city: '', company: 'MÁV', line: 'Z72', stops: ['Keleti', 'Gödöllő'] }, d)
    await saveLine({ categoryId: a.id, city: '', company: 'MÁV', line: 'Z72', stops: ['Keleti', 'Rákos', 'Gödöllő'] }, d)
    await saveTrip({ ...emptyDraft('transit'), categoryId: a.id, company: 'MÁV', line: 'Z72' }, d)
    await mergeCategory(a.id, 'cat-train', d)
    const { dataset } = dedupe(await loadAll(d))
    const live = dataset.lines.filter((l) => !l.deleted)
    expect(live.map((l) => l.id)).toEqual([old.id])
    expect(live[0].more?.map((r) => r.stops)).toEqual([['Keleti', 'Rákos', 'Gödöllő']])
    expect(dataset.trips.map((x) => (x as TransitTrip).categoryId)).toEqual(['cat-train'])
  })

    it('moves only the picked lines and the trips on them', async () => {
    const sz = await saveCategory({ name: 'S/Z', pool: 'rail', level: 'suburban' }, d)
    const z = await saveLine({ categoryId: 'cat-train', city: '', company: 'MÁV', line: 'Z72', stops: ['Keleti', 'Gödöllő'] }, d)
    await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-train', company: 'MÁV', line: 'Z72' }, d)
    await saveTrip({ ...emptyDraft('transit'), categoryId: 'cat-train', company: 'MÁV', line: 'Tokaj' }, d)
    await moveLinesToCategory([z.id], sz.id, d)
    const ds = await loadAll(d)
    const by = Object.fromEntries(ds.trips.map((x) => [(x as TransitTrip).line, (x as TransitTrip).categoryId]))
    expect(by).toEqual({ Z72: sz.id, Tokaj: 'cat-train' })
    expect(ds.lines[0].categoryId).toBe(sz.id)
  })
})

describe('category sync', () => {
  it('moves trips synced after a merge to the category it was merged into', async () => {
    const { dedupe } = await import('../db/merge')
    const a = await saveCategory({ name: 'Személy', pool: 'rail', level: 'long' }, d)
    await mergeCategory(a.id, 'cat-train', d)
    const late = await saveTrip({ ...emptyDraft('transit'), categoryId: a.id, line: 'Z72' }, d)
    const { dataset } = dedupe(await loadAll(d))
    expect((dataset.trips.find((x) => x.id === late.id) as TransitTrip).categoryId).toBe('cat-train')
  })

  it('keeps same-named categories of different levels apart', async () => {
    const { dedupe } = await import('../db/merge')
    await saveCategory({ name: 'S', pool: 'rail', level: 'suburban' }, d)
    await saveCategory({ name: 'S', pool: 'rail', level: 'long' }, d)
    const { dataset } = dedupe(await loadAll(d))
    expect(dataset.categories.filter((c) => c.name === 'S' && !c.deleted)).toHaveLength(2)
  })
})
