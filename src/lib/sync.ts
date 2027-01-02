import i18n from 'i18next'
import { mergeIntoLocal } from '../db/repo'
import type { Dataset, Flight, SyncRecord, Trip } from '../db/types'
import { storedTrip } from './stops'
import { ConflictError, getFile, listDir, putFile, repoInfo, type GhConfig } from './github'

/** Version of the saved data's structure, written as `format` in every synced file and backup. Raise it when the structure changes. */
export const FORMAT = 10

/** Refuses data written by an app with a newer structure, so an older app never merges or overwrites it. */
export function checkFormat(j: { format?: unknown }) {
  if (typeof j.format === 'number' && j.format > FORMAT) throw new Error(i18n.t('settings.newerData'))
}

/** JSON with sorted keys so the same data always serializes to the same text. */
export function stableStringify(v: unknown): string {
  return JSON.stringify(
    v,
    (_k, val) =>
      val && typeof val === 'object' && !Array.isArray(val)
        ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : val,
    1,
  ) + '\n'
}

const byId = <T extends SyncRecord>(xs: T[]) => [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

function byYear<T extends Trip | Flight>(list: T[]): Map<string, T[]> {
  const years = new Map<string, T[]>()
  for (const t of list) {
    const y = /^\d{4}/.exec(t.date)?.[0] ?? 'undated'
    years.set(y, [...(years.get(y) ?? []), t])
  }
  return years
}

export function serialize(ds: Dataset): Map<string, string> {
  const files = new Map<string, string>()
  files.set('people.json', stableStringify({ format: FORMAT, people: byId(ds.people) }))
  files.set(
    'vehicles.json',
    stableStringify({ format: FORMAT, vehicleTypes: byId(ds.vehicleTypes), vehicleUnits: byId(ds.vehicleUnits) }),
  )
  if (ds.airports.length) files.set('airports.json', stableStringify({ format: FORMAT, airports: byId(ds.airports) }))
  if (ds.lines.length) files.set('lines.json', stableStringify({ format: FORMAT, lines: byId(ds.lines) }))
  if (ds.places.length) files.set('places.json', stableStringify({ format: FORMAT, places: byId(ds.places) }))
  if (ds.stops.length) files.set('stops.json', stableStringify({ format: FORMAT, stops: byId(ds.stops) }))
  if (ds.categories.length) files.set('categories.json', stableStringify({ format: FORMAT, categories: byId(ds.categories) }))
  if (ds.fields.length) files.set('fields.json', stableStringify({ format: FORMAT, fields: byId(ds.fields) }))
  // Car files go first, so an interrupted sync never removes car trips from trips/ before they exist in cars/.
  for (const [y, list] of byYear(ds.trips.filter((t) => t.mode === 'car'))) files.set(`cars/${y}.json`, stableStringify({ format: FORMAT, cars: byId(list.map(storedTrip)) }))
  for (const [y, trips] of byYear(ds.trips.filter((t) => t.mode !== 'car'))) files.set(`trips/${y}.json`, stableStringify({ format: FORMAT, trips: byId(trips.map(storedTrip)) }))
  for (const [y, flights] of byYear(ds.flights)) files.set(`flights/${y}.json`, stableStringify({ format: FORMAT, flights: byId(flights) }))
  return files
}

export function parse(files: Map<string, string>): Dataset {
  const ds: Dataset = { trips: [], vehicleTypes: [], vehicleUnits: [], people: [], flights: [], airports: [], lines: [], places: [], stops: [], categories: [], fields: [] }
  for (const [path, text] of files) {
    const j = JSON.parse(text) as Partial<Dataset> & { format?: unknown; cars?: Trip[] }
    checkFormat(j)
    if (path === 'people.json') ds.people.push(...(j.people ?? []))
    else if (path === 'vehicles.json') {
      ds.vehicleTypes.push(...(j.vehicleTypes ?? []))
      ds.vehicleUnits.push(...(j.vehicleUnits ?? []))
    } else if (path === 'airports.json') ds.airports.push(...(j.airports ?? []))
    else if (path === 'lines.json') ds.lines.push(...(j.lines ?? []))
    else if (path === 'places.json') ds.places.push(...(j.places ?? []))
    else if (path === 'stops.json') ds.stops.push(...(j.stops ?? []))
    else if (path === 'categories.json') ds.categories.push(...(j.categories ?? []))
    else if (path === 'fields.json') ds.fields.push(...(j.fields ?? []))
    else if (path.startsWith('cars/')) ds.trips.push(...(j.cars ?? []))
    else if (path.startsWith('flights/')) ds.flights.push(...(j.flights ?? []))
    else ds.trips.push(...(j.trips ?? []))
  }
  return ds
}

/** A yearly file left with no records (e.g. a year whose car trips moved to cars/) is rewritten empty. */
export function emptyLeftovers(out: Map<string, string>, remotePaths: Iterable<string>) {
  for (const p of remotePaths) {
    const dir = /^(trips|cars|flights)\//.exec(p)?.[1]
    if (dir && !out.has(p)) out.set(p, stableStringify({ format: FORMAT, [dir]: [] }))
  }
}

export interface SyncResult {
  pulled: number
  pushed: number
}

/** Pulls every file, merges into the local database and pushes the files whose content changed. */
export async function syncWithGitHub(cfg: GhConfig, deviceName = 'device'): Promise<SyncResult> {
  if (!(await repoInfo(cfg)).private) throw new Error(`${cfg.owner}/${cfg.repo} is public; trips are only synced to a private repository`)
  for (let attempt = 0; ; attempt++) {
    const [tripFiles, carFiles, flightFiles] = await Promise.all([listDir(cfg, 'trips'), listDir(cfg, 'cars'), listDir(cfg, 'flights')])
    const paths = [
      'people.json',
      'vehicles.json',
      'airports.json',
      'lines.json',
      'places.json',
      'stops.json',
      'categories.json',
      'fields.json',
      ...tripFiles.map((n) => `trips/${n}`),
      ...carFiles.map((n) => `cars/${n}`),
      ...flightFiles.map((n) => `flights/${n}`),
    ]
    const remote = new Map<string, { sha: string; text: string }>()
    await Promise.all(
      paths.map(async (p) => {
        const f = await getFile(cfg, p)
        if (f) remote.set(p, f)
      }),
    )
    const remoteData = parse(new Map([...remote].map(([p, f]) => [p, f.text])))
    const merged = await mergeIntoLocal(remoteData)
    const out = serialize(merged)
    emptyLeftovers(out, remote.keys())
    let pushed = 0
    try {
      for (const [path, text] of out) {
        const cur = remote.get(path)
        if (cur?.text === text) continue
        await putFile(cfg, path, text, cur?.sha, `Sync ${path} from ${deviceName}`)
        pushed++
      }
    } catch (e) {
      if (e instanceof ConflictError && attempt < 3) continue
      throw e
    }
    const pulled = Object.values(remoteData).reduce((n, xs: unknown[]) => n + xs.length, 0)
    return { pulled, pushed }
  }
}
