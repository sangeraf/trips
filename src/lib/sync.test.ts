import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db/db'
import { emptyDraft, emptyFlightDraft, loadAll, saveFlight, savePlace, saveTrip } from '../db/repo'
import { parseBackup } from './backup'
import { fromBase64, toBase64 } from './github'
import { FORMAT, syncWithGitHub } from './sync'

/** Minimal in-memory GitHub Contents API. */
function fakeGitHub() {
  const files = new Map<string, { sha: string; text: string }>()
  let n = 0
  let isPrivate = true
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (new URL(url).pathname === '/repos/me/data') return json({ private: isPrivate, default_branch: 'main', permissions: { push: true } })
    const path = decodeURIComponent(new URL(url).pathname.replace(/^\/repos\/me\/data\/contents\//, ''))
    if (init.method === 'PUT') {
      const body = JSON.parse(init.body as string) as { content: string; sha?: string }
      const cur = files.get(path)
      if (cur && cur.sha !== body.sha) return json({ message: 'sha mismatch' }, 409)
      files.set(path, { sha: `sha${n++}`, text: fromBase64(body.content) })
      return json({})
    }
    const f = files.get(path)
    if (f) return json({ sha: f.sha, content: toBase64(f.text), encoding: 'base64', size: f.text.length })
    const dir = [...files.keys()].filter((k) => k.startsWith(`${path}/`))
    if (dir.length) return json(dir.map((k) => ({ name: k.slice(path.length + 1), type: 'file' })))
    return json({ message: 'Not Found' }, 404)
  })
  return { files, fetchMock, setPrivate: (v: boolean) => (isPrivate = v) }
}

const cfg = { owner: 'me', repo: 'data', branch: '', token: 't' }

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('syncWithGitHub', () => {
  it('pushes local data, then pulls changes made on another device', async () => {
    const gh = fakeGitHub()
    vi.stubGlobal('fetch', gh.fetchMock)
    await saveTrip({ ...emptyDraft('transit'), date: '2026-03-01', line: '4', companions: ['Anna'] })
    await saveTrip({ ...emptyDraft('car'), date: '2025-12-31', driver: 'Béla', manufacturer: 'Skoda' })
    expect((await syncWithGitHub(cfg)).pushed).toBe(5)
    expect([...gh.files.keys()].sort()).toEqual(['cars/2025.json', 'categories.json', 'people.json', 'trips/2026.json', 'vehicles.json'])
    expect((await syncWithGitHub(cfg)).pushed).toBe(0)

    const other = JSON.parse(gh.files.get('trips/2026.json')!.text)
    other.trips[0].line = '6'
    other.trips[0].updatedAt += 10_000
    gh.files.set('trips/2026.json', { sha: 'other', text: JSON.stringify(other) })
    await syncWithGitHub(cfg)
    const trip = (await loadAll()).trips.find((t) => t.date === '2026-03-01')!
    expect(trip.mode === 'transit' && trip.line).toBe('6')
  })

  it('moves 0.24 car trips into cars/ as addresses and empties their old file', async () => {
    const gh = fakeGitHub()
    vi.stubGlobal('fetch', gh.fetchMock)
    const old = (id: string, carType: string) => ({
      id, mode: 'car', carType, city: carType === 'taxi' ? 'Szeged' : '', company: '', driverId: null, startPlace: 'Otthon', endPlace: 'Dóm tér',
      distanceKm: 5, date: '2025-04-01', departureTime: '', arrivalTime: '', durationMin: null, vehicleUnitId: null, companionIds: [], notes: '', createdAt: 1, updatedAt: 1,
    })
    gh.files.set('trips/2025.json', { sha: 'old', text: JSON.stringify({ format: 2, trips: [old('a', 'taxi'), old('b', 'personal')] }) })
    await saveTrip({ ...emptyDraft('car'), date: '2025-05-01' })
    await syncWithGitHub(cfg)
    expect(JSON.parse(gh.files.get('trips/2025.json')!.text).trips).toEqual([])
    const cars = JSON.parse(gh.files.get('cars/2025.json')!.text).cars
    expect(cars).toHaveLength(3)
    const taxi = cars.find((c: { id: string }) => c.id === 'a')
    expect(taxi.start).toEqual({ country: 'HU', zip: '', city: 'Szeged', street: 'Otthon' })
    expect(taxi.end).toEqual({ country: 'HU', zip: '', city: 'Szeged', street: 'Dóm tér' })
    expect(taxi).not.toHaveProperty('city')
    expect(taxi).not.toHaveProperty('startPlace')
    expect(cars.find((c: { id: string }) => c.id === 'b').start.city).toBe('')
    expect((await syncWithGitHub(cfg)).pushed).toBe(0)
  })

  it('syncs saved places in places.json', async () => {
    const gh = fakeGitHub()
    vi.stubGlobal('fetch', gh.fetchMock)
    const home = await savePlace({ name: ' Otthon ', country: 'hu', zip: '1117', city: 'Budapest', street: 'Bartók Béla út 12' })
    expect(home.country).toBe('HU')
    expect(home.name).toBe('Otthon')
    await syncWithGitHub(cfg)
    expect(JSON.parse(gh.files.get('places.json')!.text).places[0].name).toBe('Otthon')
  })

  it('syncs flights in their own yearly files', async () => {
    const gh = fakeGitHub()
    vi.stubGlobal('fetch', gh.fetchMock)
    await saveFlight({ ...emptyFlightDraft(), date: '2026-05-01', from: 'BUD', to: 'LTN', companions: ['Anna'] }, 1450)
    await syncWithGitHub(cfg)
    expect([...gh.files.keys()].sort()).toEqual(['categories.json', 'flights/2026.json', 'people.json', 'vehicles.json'])
    const remote = JSON.parse(gh.files.get('flights/2026.json')!.text)
    remote.flights[0].airline = 'Wizz Air'
    remote.flights[0].updatedAt += 10_000
    gh.files.set('flights/2026.json', { sha: 'other', text: JSON.stringify(remote) })
    await syncWithGitHub(cfg)
    expect((await loadAll()).flights[0].airline).toBe('Wizz Air')
  })

  it('retries when another device pushed in between', async () => {
    const gh = fakeGitHub()
    let raced = false
    const racing = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && !raced) {
        raced = true
        gh.files.set('people.json', { sha: 'race', text: '{"people":[]}' })
      }
      return gh.fetchMock(url, init)
    })
    vi.stubGlobal('fetch', racing)
    await saveTrip({ ...emptyDraft('transit'), companions: ['Anna'] })
    await syncWithGitHub(cfg)
    expect(JSON.parse(gh.files.get('people.json')!.text).people).toHaveLength(1)
  })

  it('refuses to sync to a public repository', async () => {
    const gh = fakeGitHub()
    gh.setPrivate(false)
    vi.stubGlobal('fetch', gh.fetchMock)
    await saveTrip(emptyDraft('transit'))
    await expect(syncWithGitHub(cfg)).rejects.toThrow(/public/)
    expect(gh.files.size).toBe(0)
  })

  it('refuses data from a newer app without pulling or pushing anything', async () => {
    const gh = fakeGitHub()
    vi.stubGlobal('fetch', gh.fetchMock)
    const newer = JSON.stringify({ format: FORMAT + 1, people: [{ id: 'p1', name: 'Anna', createdAt: 1, updatedAt: 1 }] })
    gh.files.set('people.json', { sha: 'old', text: newer })
    await saveTrip(emptyDraft('transit'))
    await expect(syncWithGitHub(cfg)).rejects.toThrow()
    expect([...gh.files.keys()]).toEqual(['people.json'])
    expect(gh.files.get('people.json')?.text).toBe(newer)
    expect((await loadAll()).people).toHaveLength(0)
    expect(() => parseBackup(JSON.stringify({ app: 'trips', format: FORMAT + 1, trips: [] }))).toThrow()
    expect(parseBackup(JSON.stringify({ app: 'trips', format: FORMAT, trips: [] })).trips).toEqual([])
  })

  it('rewrites files of an older format', async () => {
    const gh = fakeGitHub()
    vi.stubGlobal('fetch', gh.fetchMock)
    gh.files.set('people.json', { sha: 'old', text: JSON.stringify({ format: FORMAT - 1, people: [] }) })
    await syncWithGitHub(cfg)
    expect(JSON.parse(gh.files.get('people.json')!.text).format).toBe(FORMAT)
  })
})
