import { beforeEach, describe, expect, it } from 'vitest'
import { withLineKm } from '../lib/lines'
import { withStopNames } from '../lib/stops'
import { TripsDb } from './db'
import { emptyDraft, loadAll, runDedupe, saveLine, saveTrip, type TripDraft } from './repo'
import type { TransitTrip } from './types'

let d: TripsDb
let n = 0
beforeEach(async () => {
  d = new TripsDb(`linelink-${n++}`)
  await d.open()
})

const z72 = { categoryId: 'cat-metro', city: 'Budapest', company: 'MÁV', line: 'Z72', stops: ['Nyugati', 'Rákos', 'Gödöllő'] }
const trip = (more: Partial<TripDraft> = {}): TripDraft => ({ ...emptyDraft('transit'), categoryId: 'cat-metro', city: 'Budapest', company: 'MÁV', line: 'Z72', from: 'Nyugati', to: 'Gödöllő', ...more })
const shown = async (id: string) => withLineKm(withStopNames(await loadAll(d))).trips.find((t) => t.id === id) as TransitTrip

describe('trips linked to a saved line', () => {
  it('links a typed trip that matches a line, and follows the line when it is edited', async () => {
    const l = await saveLine(z72, d)
    const t = await saveTrip(trip(), d)
    expect(t).toMatchObject({ lineId: l.id })
    await saveLine({ ...l, company: 'MÁV-HÉV', line: 'Z70' }, d)
    expect(await shown(t.id)).toMatchObject({ lineId: l.id, company: 'MÁV-HÉV', line: 'Z70', city: 'Budapest' })
  })

  it('keeps a typed line that matches no saved line unlinked', async () => {
    await saveLine(z72, d)
    const t = await saveTrip(trip({ line: 'S70' }), d)
    expect(t).toMatchObject({ lineId: null, line: 'S70' })
  })

  it('an automatic distance appears once the line gets km posts and follows their changes', async () => {
    const l = await saveLine(z72, d)
    const t = await saveTrip(trip(), d)
    expect(t).toMatchObject({ kmManual: false, distanceKm: null })
    expect((await shown(t.id)).distanceKm).toBeNull()
    await saveLine({ ...l, kms: [0, 10, 31.4] }, d)
    expect((await shown(t.id)).distanceKm).toBe(31.4)
    await saveLine({ ...l, kms: [0, 10, 32] }, d)
    expect((await shown(t.id)).distanceKm).toBe(32)
  })

  it('a typed distance stays as typed', async () => {
    await saveLine({ ...z72, kms: [0, 10, 31.4] }, d)
    const t = await saveTrip(trip({ kmManual: true, distanceKm: 35 }), d)
    expect((await shown(t.id)).distanceKm).toBe(35)
  })

  it('old trips: the line distance becomes automatic, any other stays typed, and matching trips get linked', async () => {
    const l = await saveLine({ ...z72, kms: [0, 10, 31.4] }, d)
    const base = await saveTrip(trip(), d)
    const old = ({ id, distanceKm }: { id: string; distanceKm: number | null }) => {
      const { kmManual: _k, lineId: _l, ...rest } = base as TransitTrip
      return { ...rest, id, distanceKm }
    }
    await d.trips.bulkPut([old({ id: 'same', distanceKm: 31.4 }), old({ id: 'other', distanceKm: 33 }), old({ id: 'none', distanceKm: null })])
    await runDedupe(d)
    const raw = new Map((await d.trips.toArray()).map((t) => [t.id, t as TransitTrip]))
    expect(raw.get('same')).toMatchObject({ lineId: l.id, kmManual: false, distanceKm: null })
    expect(raw.get('other')).toMatchObject({ lineId: l.id, kmManual: true, distanceKm: 33 })
    expect(raw.get('none')).toMatchObject({ lineId: l.id, kmManual: false })
    expect((await shown('same')).distanceKm).toBe(31.4)
    expect((await shown('none')).distanceKm).toBe(31.4)
  })
  it('a number kept in another place of the line is not renamed', async () => {
    const l = await saveLine({ ...z72, more: [{ line: 'S70', stops: ['Nyugati', 'Rákos'] }] }, d)
    const t = await saveTrip(trip({ line: 'S70', to: 'Rákos' }), d)
    await saveLine({ ...l, line: 'S70', stops: ['Nyugati', 'Rákos'], more: [{ line: 'G40', stops: ['Nyugati', 'Gödöllő'] }] }, d)
    expect(await shown(t.id)).toMatchObject({ lineId: l.id, line: 'S70' })
  })
  it('a trip synced after its line was edited takes the line details', async () => {
    const l = await saveLine(z72, d)
    const t = await saveTrip(trip(), d)
    await d.lines.put({ ...l, company: 'MÁV-HÉV', line: 'Z70', updatedAt: l.updatedAt + 1 })
    await runDedupe(d)
    expect(await d.trips.get(t.id)).toMatchObject({ lineId: l.id, company: 'MÁV-HÉV', line: 'Z70', updatedAt: t.updatedAt })
  })
})
