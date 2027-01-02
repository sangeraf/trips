import { calcDelay, calcDuration, formatDuration, parseDuration } from '../lib/duration'
import { deriveFlight, resolveTimes } from '../lib/flights'
import { addressOf, cleanAddress, emptyAddress } from '../lib/address'
import { isJunction, isTwin, lineHas, lineRoutes, sameText, tripLine, tripLineIdentity } from '../lib/lines'
import { freeTitle, groupLabel, groupsWithName, nameIn, older, resolveGroup, resolveStop, stopMap, stopText, upgradeStopGroup } from '../lib/stops'
import { clean, newId, normalize, todayIso } from '../lib/text'
import { DEFAULT_CATEGORY, missingCategories, upgradeTransit } from '../lib/categories'
import { cleanExtras, missingFields, upgradeExtras } from '../lib/extras'
import { db, emitLocalChange, stripLegacyFlight, stripLegacyTrip, upgradeCarTrip, upgradeVehicleType, type TripsDb } from './db'
import { airportKey, dedupe, lineKey, mergeDatasets, personKey, typeKey, unitKey } from './merge'
import {
  type CarType,
  type Address,
  type CustomAirport,
  type Place,
  type StopGroup,
  type TransitTrip,
  type Category,
  type ExtraField,
  type StopName,
  type StopRef,
  type Dataset,
  type Flight,
  type FlightClass,
  type FlightDuration,
  type FlightTime,
  type Mode,
  type SeatType,
  type VehiclePool,
  type LineRoute,
  type Person,
  type SavedLine,
  type SyncRecord,
  type Trip,
  type VehicleType,
  type VehicleUnit,
  hasBodyType,
  DURATION_FIELD,
  FLIGHT_DURATIONS,
} from './types'

/** Editable form state; vehicles and people are entered as text and resolved to ids on save. */
export interface TripDraft {
  id?: string
  createdAt?: number
  mode: Mode
  date: string
  departureTime: string
  arrivalTime: string
  durationMin: number | null
  /** Editing only: the duration doesn't follow the times; it is `durationMin`, which may be empty on purpose. */
  durationManual: boolean
  manufacturer: string
  model: string
  licence: string
  bodyType: string
  companions: string[]
  notes: string
  carType: CarType
  driver: string
  start: Address
  end: Address
  startPlaceId: string | null
  endPlaceId: string | null
  distanceKm: number | null
  company: string
  categoryId: string
  city: string
  line: string
  from: string
  to: string
  /** City trips: the stop group picked for From/To, or a new group's main name typed in the group field. */
  fromGroup: StopPick
  toGroup: StopPick
  /** Extra field values by field id; the form keeps only those of the fields it shows. */
  extras: Record<string, string>
  number: string
  /** Transit: the saved line picked, or null for one typed (linked on save if it matches a saved line). */
  lineId: string | null
  /** Transit: `distanceKm` is typed; otherwise it comes from the line's km posts. */
  kmManual: boolean
  actualDeparture: string
  actualArrival: string
  actualDurationMin: number | null
  actualDurationManual: boolean
}

export interface StopPick {
  id: string | null
  text: string
  /** The stop's city where it is not the trip's or line's. */
  city?: string
}
export const noPick = (): StopPick => ({ id: null, text: '' })

/** The pick of a saved stop; it keeps its group's city where that is not the trip's or line's. */
export function savedPick(groups: Map<string, StopGroup>, ref: StopRef | null | undefined, city: string): StopPick {
  const g = resolveGroup(groups, ref?.group)
  return { id: g?.id ?? null, text: '', ...(g && !sameText(g.city.trim(), city.trim()) ? { city: g.city } : {}) }
}

export function emptyDraft(mode: Mode): TripDraft {
  return {
    mode,
    date: todayIso(),
    departureTime: '',
    arrivalTime: '',
    durationMin: null,
    durationManual: false,
    manufacturer: '',
    model: '',
    licence: '',
    bodyType: '',
    companions: [],
    notes: '',
    carType: 'personal',
    driver: '',
    start: emptyAddress(),
    end: emptyAddress(),
    startPlaceId: null,
    endPlaceId: null,
    distanceKm: null,
    company: '',
    categoryId: mode === 'transit' ? '' : DEFAULT_CATEGORY,
    city: '',
    line: '',
    from: '',
    to: '',
    fromGroup: noPick(),
    toGroup: noPick(),
    extras: {},
    number: '',
    lineId: null,
    kmManual: false,
    actualDeparture: '',
    actualArrival: '',
    actualDurationMin: null,
    actualDurationManual: false,
  }
}

export const alive = <T extends SyncRecord>(r: T | undefined): T | undefined => (r && !r.deleted ? r : undefined)

export async function loadAll(d: TripsDb = db): Promise<Dataset> {
  const [trips, vehicleTypes, vehicleUnits, people, flights, airports, lines, places, stops, categories, fields] = await Promise.all([
    d.trips.toArray(),
    d.vehicleTypes.toArray(),
    d.vehicleUnits.toArray(),
    d.people.toArray(),
    d.flights.toArray(),
    d.airports.toArray(),
    d.lines.toArray(),
    d.places.toArray(),
    d.stops.toArray(),
    d.categories.toArray(),
    d.fields.toArray(),
  ])
  return { trips, vehicleTypes, vehicleUnits, people, flights, airports, lines, places, stops, categories, fields }
}

const ALL_TABLES = (d: TripsDb) => [d.trips, d.vehicleTypes, d.vehicleUnits, d.people, d.flights, d.airports, d.lines, d.places, d.stops, d.categories, d.fields]

export function tripToDraft(trip: Trip, ds: Pick<Dataset, 'vehicleTypes' | 'vehicleUnits' | 'people'> & Partial<Pick<Dataset, 'stops'>>): TripDraft {
  const unit = ds.vehicleUnits.find((u) => u.id === trip.vehicleUnitId)
  const type = unit && ds.vehicleTypes.find((t) => t.id === unit.vehicleTypeId)
  const name = (id: string) => ds.people.find((p) => p.id === id)?.name ?? ''
  const driverId = trip.mode === 'car' && trip.carType === 'personal' ? trip.driverId : null
  const base = emptyDraft(trip.mode)
  const groups = stopMap(ds.stops ?? [])
  const common = {
    ...base,
    id: trip.id,
    createdAt: trip.createdAt,
    date: trip.date,
    departureTime: trip.departureTime,
    arrivalTime: trip.arrivalTime,
    durationMin: trip.durationMin,
    durationManual: trip.durationMin !== calcDuration(trip.departureTime, trip.arrivalTime),
    manufacturer: type?.manufacturer ?? '',
    model: type?.model ?? '',
    licence: unit?.licence ?? '',
    bodyType: type?.bodyType ?? '',
    companions: trip.companionIds.filter((id) => id !== driverId).map(name).filter(Boolean),
    notes: trip.notes,
  }
  if (trip.mode === 'car') {
    return {
      ...common,
      carType: trip.carType,
      driver: trip.driverId ? name(trip.driverId) : '',
      start: addressOf(trip.start),
      end: addressOf(trip.end),
      startPlaceId: trip.startPlaceId,
      endPlaceId: trip.endPlaceId,
      distanceKm: trip.distanceKm,
      company: trip.company,
    }
  }
  return {
    ...common,
    categoryId: trip.categoryId,
    company: trip.company,
    number: trip.number,
    distanceKm: trip.distanceKm,
    lineId: trip.lineId ?? null,
    kmManual: trip.kmManual ?? trip.distanceKm != null,
    actualDeparture: trip.actualDeparture,
    actualArrival: trip.actualArrival,
    actualDurationMin: trip.actualDurationMin,
    actualDurationManual: trip.actualDurationMin !== calcDuration(trip.actualDeparture, trip.actualArrival),
    city: trip.city,
    line: trip.line,
    from: stopText(groups, trip.from, trip.fromStop),
    to: stopText(groups, trip.to, trip.toStop),
    fromGroup: savedPick(groups, trip.fromStop, trip.city),
    toGroup: savedPick(groups, trip.toStop, trip.city),
    extras: { ...trip.extras },
  }
}

async function resolvePerson(d: TripsDb, rawName: string, now: number): Promise<string | null> {
  const name = clean(rawName)
  if (!name) return null
  const key = personKey({ name })
  const existing = (await d.people.toArray()).find((p) => !p.deleted && personKey(p) === key)
  if (existing) return existing.id
  const p: Person = { id: newId(), name, createdAt: now, updatedAt: now }
  await d.people.add(p)
  return p.id
}

async function resolveVehicle(
  d: TripsDb,
  pool: VehiclePool,
  manufacturer: string,
  model: string,
  licence: string,
  bodyType: string,
  now: number,
): Promise<string | null> {
  const t = {
    pool,
    manufacturer: clean(manufacturer),
    model: clean(model),
    bodyType: hasBodyType(pool) ? clean(bodyType) : '',
  }
  const lic = clean(licence).toUpperCase()
  if (!t.manufacturer && !t.model && !t.bodyType && !lic) return null
  const tk = typeKey(t)
  let type = (await d.vehicleTypes.where('pool').equals(pool).toArray()).find((x) => !x.deleted && typeKey(x) === tk)
  if (!type) {
    type = { id: newId(), ...t, createdAt: now, updatedAt: now }
    await d.vehicleTypes.add(type)
  }
  const uk = unitKey({ vehicleTypeId: type.id, licence: lic })
  let unit = (await d.vehicleUnits.where('vehicleTypeId').equals(type.id).toArray()).find(
    (u) => !u.deleted && unitKey(u) === uk,
  )
  if (!unit) {
    unit = { id: newId(), vehicleTypeId: type.id, licence: lic, createdAt: now, updatedAt: now }
    await d.vehicleUnits.add(unit)
  }
  return unit.id
}

/** The stop group of a typed stop in its city (the trip's unless picked): the picked one, a new one named in the group field, else one with that name; the name is added to it if new. */
async function resolveStopPick(d: TripsDb, rawCity: string, rawText: string, pick: StopPick, now: number): Promise<StopRef | null> {
  const text = clean(rawText)
  const city = clean(pick.city ?? rawCity)
  if (!text) return null
  const groups = await d.stops.toArray()
  const inCity = groups.filter((g) => !g.deleted && sameText(g.city.trim(), city)).sort(older)
  // A stop made in the Új megálló window may have been cleaned up (by a sync) before the trip or line was saved.
  const gone = groups.find((x) => x.id === pick.id && x.deleted && !x.mergedInto)
  let g = gone ? { ...gone, deleted: undefined } : resolveGroup(stopMap(groups), pick.id)
  if (g && !sameText(g.city.trim(), city)) g = undefined
  const gText = clean(pick.text)
  if (!g && gText) g = inCity.find((x) => sameText(groupLabel(x), gText)) ?? inCity.find((x) => nameIn(x, gText))
  // A new group is named as typed in the group field; it has only the stop's name.
  if (!g && gText) g = { id: newId(), city, title: freeTitle(inCity, city, gText), names: [], createdAt: now, updatedAt: now }
  g ??= groupsWithName(inCity, city, text)[0]
  if (!g) {
    const n: StopName = { id: newId(), name: text, kind: 'other' }
    const id = newId()
    await d.stops.put({ id, city, title: freeTitle(inCity, city, text), names: [n], createdAt: now, updatedAt: now })
    return { group: id, name: n.id }
  }
  // A revived group must beat its tombstone, whose clock may be ahead.
  const at = gone && g.id === gone.id ? Math.max(now, g.updatedAt + 1) : now
  let n = nameIn(g, text)
  if (!n) {
    n = { id: newId(), name: text, kind: 'other' }
    await d.stops.put({ ...g, names: [...g.names, n], updatedAt: at })
  } else if (gone && g.id === gone.id) await d.stops.put({ ...g, updatedAt: at })
  return { group: g.id, name: n.id }
}

/** Creates a stop name right away, in the given group or a new one, for picking it on a trip. */
export async function createStop(city: string, name: string, group: StopPick, d: TripsDb = db): Promise<StopRef | null> {
  const ref = await d.transaction('rw', d.stops, () => resolveStopPick(d, city, name, { ...group, city: clean(city) }, Date.now()))
  emitLocalChange()
  return ref
}

export async function saveTrip(draft: TripDraft, d: TripsDb = db): Promise<Trip> {
  const now = Date.now()
  const trip = await d.transaction('rw', [d.trips, d.vehicleTypes, d.vehicleUnits, d.people, d.stops, d.categories, d.lines], async () => {
    const transit = draft.mode === 'transit'
    const fromStop = transit ? await resolveStopPick(d, draft.city, draft.from, draft.fromGroup, now) : null
    const toStop = transit ? await resolveStopPick(d, draft.city, draft.to, draft.toGroup, now) : null
    const category = transit ? await d.categories.get(draft.categoryId) : undefined
    const vehicleUnitId = await resolveVehicle(
      d,
      draft.mode === 'car' ? 'car' : (category?.pool ?? 'bus'),
      draft.manufacturer,
      draft.model,
      draft.licence,
      draft.bodyType,
      now,
    )
    const isPersonalCar = draft.mode === 'car' && draft.carType === 'personal'
    const driverId = isPersonalCar ? await resolvePerson(d, draft.driver, now) : null
    const companionIds: string[] = driverId ? [driverId] : []
    for (const name of draft.companions) {
      const id = await resolvePerson(d, name, now)
      if (id && !companionIds.includes(id)) companionIds.push(id)
    }
    const computed = calcDuration(draft.departureTime, draft.arrivalTime)
    // A manual duration may be null: the calculated one was cleared.
    const durationManual = draft.durationManual
    const base = {
      id: draft.id ?? newId(),
      createdAt: draft.createdAt ?? now,
      updatedAt: now,
      date: draft.date,
      departureTime: draft.departureTime,
      arrivalTime: draft.arrivalTime,
      durationMin: durationManual ? draft.durationMin : computed,
      vehicleUnitId,
      companionIds,
      notes: draft.notes.trim(),
    }
    const actualComputed = calcDuration(draft.actualDeparture, draft.actualArrival)
    const actualManual = draft.actualDurationManual
    const t: Trip =
      draft.mode === 'car'
        ? {
            ...base,
            mode: 'car',
            carType: draft.carType,
            company: draft.carType === 'taxi' ? clean(draft.company) : '',
            driverId,
            start: cleanAddress(draft.start),
            end: cleanAddress(draft.end),
            startPlaceId: draft.startPlaceId,
            endPlaceId: draft.endPlaceId,
            distanceKm: draft.distanceKm,
          }
        : {
            ...base,
            mode: 'transit',
            categoryId: draft.categoryId,
            city: clean(draft.city),
            line: clean(draft.line),
            company: clean(draft.company),
            number: clean(draft.number),
            from: clean(draft.from),
            to: clean(draft.to),
            fromStop,
            toStop,
            extras: cleanExtras(draft.extras, () => true),
            lineId: await tripLineId(d, draft),
            kmManual: draft.kmManual,
            distanceKm: draft.kmManual ? draft.distanceKm : null,
            actualDeparture: draft.actualDeparture,
            actualArrival: draft.actualArrival,
            actualDurationMin: actualManual ? draft.actualDurationMin : actualComputed,
            delayMin: calcDelay(draft.arrivalTime, draft.actualArrival),
          }
    await d.trips.put(t)
    return t
  })
  await tidyAfterSave(d)
  emitLocalChange()
  return trip
}

export async function deleteTrip(id: string, d: TripsDb = db): Promise<void> {
  await d.trips.update(id, { deleted: true, updatedAt: Date.now() })
  await tidyAfterSave(d)
  emitLocalChange()
}

/** Runs the duplicate merge over the whole database; used after renames and after sync. */
export async function runDedupe(d: TripsDb = db): Promise<void> {
  await d.transaction('rw', ALL_TABLES(d), async () => {
    const { changed } = dedupe(await loadAll(d))
    await Promise.all([
      d.trips.bulkPut(changed.trips),
      d.vehicleTypes.bulkPut(changed.vehicleTypes),
      d.vehicleUnits.bulkPut(changed.vehicleUnits),
      d.people.bulkPut(changed.people),
      d.flights.bulkPut(changed.flights),
      d.airports.bulkPut(changed.airports),
      d.lines.bulkPut(changed.lines),
      d.places.bulkPut(changed.places),
      d.stops.bulkPut(changed.stops),
      d.categories.bulkPut(changed.categories),
      d.fields.bulkPut(changed.fields),
    ])
  })
}

/** Saving a trip, line or stop can leave stop names unused: they and emptied groups go right away. */
const tidyAfterSave = (d: TripsDb) => runDedupe(d)

/** Returns the live type that would be merged into if `id` were renamed. */
export function findTypeCollision(
  types: VehicleType[],
  id: string,
  manufacturer: string,
  model: string,
  bodyType: string,
): VehicleType | undefined {
  const self = types.find((t) => t.id === id)
  if (!self) return undefined
  const k = typeKey({ ...self, manufacturer, model, bodyType })
  return types.find((t) => !t.deleted && t.id !== id && typeKey(t) === k)
}

export function findUnitCollision(
  units: VehicleUnit[],
  id: string,
  vehicleTypeId: string,
  licence: string,
): VehicleUnit | undefined {
  const k = unitKey({ vehicleTypeId, licence })
  return units.find((u) => !u.deleted && u.id !== id && unitKey(u) === k)
}

export function findPersonCollision(people: Person[], id: string, name: string): Person | undefined {
  const k = normalize(name)
  return people.find((p) => !p.deleted && p.id !== id && personKey(p) === k)
}

export async function updateVehicleType(
  id: string,
  manufacturer: string,
  model: string,
  bodyType: string,
  d: TripsDb = db,
): Promise<void> {
  await d.vehicleTypes.update(id, {
    manufacturer: clean(manufacturer),
    model: clean(model),
    bodyType: clean(bodyType),
    updatedAt: Date.now(),
  })
  await runDedupe(d)
  emitLocalChange()
}

export async function updateVehicleUnit(
  id: string,
  patch: { licence?: string; vehicleTypeId?: string },
  d: TripsDb = db,
): Promise<void> {
  const p = { ...patch, updatedAt: Date.now() }
  if (p.licence !== undefined) p.licence = clean(p.licence).toUpperCase()
  await d.vehicleUnits.update(id, p)
  await runDedupe(d)
  emitLocalChange()
}

export async function renamePerson(id: string, name: string, d: TripsDb = db): Promise<void> {
  await d.people.update(id, { name: clean(name), updatedAt: Date.now() })
  await runDedupe(d)
  emitLocalChange()
}

/** Tombstones a record; callers only offer this for vehicles and people no live trip uses. */
export async function deleteRecord(
  table: 'vehicleTypes' | 'vehicleUnits' | 'people',
  id: string,
  d: TripsDb = db,
): Promise<void> {
  const now = Date.now()
  await d.transaction('rw', [d.vehicleTypes, d.vehicleUnits, d.people], async () => {
    await d[table].update(id, { deleted: true, updatedAt: now })
    if (table === 'vehicleTypes') {
      await d.vehicleUnits.where('vehicleTypeId').equals(id).modify({ deleted: true, updatedAt: now })
    }
  })
  emitLocalChange()
}

/** Merges a remote or imported dataset into the local database. Returns the merged dataset. */
export async function mergeIntoLocal(remote: Dataset, d: TripsDb = db): Promise<Dataset> {
  remote.trips.forEach(stripLegacyTrip)
  remote.trips.forEach(upgradeCarTrip)
  remote.vehicleTypes.forEach(upgradeVehicleType)
  remote.places ??= []
  remote.stops ??= []
  remote.stops.forEach(upgradeStopGroup)
  remote.categories ??= []
  remote.categories.push(...missingCategories(remote.categories, upgradeTransit(remote)))
  remote.fields ??= []
  remote.fields.push(...missingFields(remote.fields, upgradeExtras(remote.trips)))
  remote.flights.forEach(stripLegacyFlight)
  return d.transaction('rw', ALL_TABLES(d), async () => {
    const local = await loadAll(d)
    const { dataset, changed } = dedupe(mergeDatasets(local, remote))
    // Records newer than the local copy, plus relinks from the dedupe, which keep their timestamp.
    const toWrite = <T extends SyncRecord>(merged: T[], before: T[], relinked: T[]) => {
      const prev = new Map(before.map((r) => [r.id, r]))
      const out = new Map(relinked.map((r) => [r.id, r]))
      for (const r of merged) {
        const p = prev.get(r.id)
        if (!p || p.updatedAt !== r.updatedAt || !!p.deleted !== !!r.deleted) out.set(r.id, r)
      }
      return [...out.values()]
    }
    await Promise.all([
      d.trips.bulkPut(toWrite(dataset.trips, local.trips, changed.trips)),
      d.vehicleTypes.bulkPut(toWrite(dataset.vehicleTypes, local.vehicleTypes, changed.vehicleTypes)),
      d.vehicleUnits.bulkPut(toWrite(dataset.vehicleUnits, local.vehicleUnits, changed.vehicleUnits)),
      d.people.bulkPut(toWrite(dataset.people, local.people, changed.people)),
      d.flights.bulkPut(toWrite(dataset.flights, local.flights, changed.flights)),
      d.airports.bulkPut(toWrite(dataset.airports, local.airports, changed.airports)),
      d.lines.bulkPut(toWrite(dataset.lines, local.lines, changed.lines)),
      d.places.bulkPut(toWrite(dataset.places, local.places, changed.places)),
      d.stops.bulkPut(toWrite(dataset.stops, local.stops, changed.stops)),
      d.categories.bulkPut(toWrite(dataset.categories, local.categories, changed.categories)),
      d.fields.bulkPut(toWrite(dataset.fields, local.fields, changed.fields)),
    ])
    return dataset
  })
}


export interface FlightDraft {
  id?: string
  createdAt?: number
  date: string
  from: string
  to: string
  fromCountry: string
  toCountry: string
  fromTz: string
  toTz: string
  airline: string
  flightNumber: string
  times: Record<FlightTime, string>
  arrDayOffset: number | null
  laterFold: FlightTime[]
  distanceKm: number | null
  /** Editing only: the distance doesn't follow the airports; it is `distanceKm`, which may be empty on purpose. */
  distanceManual: boolean
  /** Durations differing from the calculated ones (h:mm); '' = calculated from the times, or none if listed in `noDefault`. */
  durations: Record<FlightDuration, string>
  noDefault: FlightDuration[]
  travelClass: FlightClass | ''
  seatType: SeatType | ''
  seat: string
  manufacturer: string
  model: string
  licence: string
  companions: string[]
  notes: string
}

export function emptyFlightDraft(): FlightDraft {
  return {
    date: todayIso(),
    from: '',
    to: '',
    fromCountry: '',
    toCountry: '',
    fromTz: '',
    toTz: '',
    airline: '',
    flightNumber: '',
    times: { schedDep: '', schedArr: '', pushback: '', takeoff: '', landing: '', blocksOn: '' },
    arrDayOffset: null,
    laterFold: [],
    distanceKm: null,
    distanceManual: false,
    durations: { sched: '', actual: '', flight: '' },
    noDefault: [],
    travelClass: '',
    seatType: '',
    seat: '',
    manufacturer: '',
    model: '',
    licence: '',
    companions: [],
    notes: '',
  }
}

export function flightToDraft(f: Flight, ds: Pick<Dataset, 'vehicleTypes' | 'vehicleUnits' | 'people'>): FlightDraft {
  const unit = ds.vehicleUnits.find((u) => u.id === f.vehicleUnitId)
  const type = unit && ds.vehicleTypes.find((t) => t.id === unit.vehicleTypeId)
  const name = (id: string) => ds.people.find((p) => p.id === id)?.name ?? ''
  const draft: FlightDraft = {
    ...emptyFlightDraft(),
    id: f.id,
    createdAt: f.createdAt,
    date: f.date,
    from: f.from,
    to: f.to,
    fromCountry: f.fromCountry,
    toCountry: f.toCountry,
    fromTz: f.fromTz,
    toTz: f.toTz,
    airline: f.airline,
    flightNumber: f.flightNumber,
    times: { ...emptyFlightDraft().times, ...f.times },
    arrDayOffset: f.arrDayOffset,
    laterFold: f.laterFold ?? [],
    distanceKm: f.distanceKm,
    // The form compares it with the airports' distance once the airport list has loaded.
    distanceManual: true,
    travelClass: f.travelClass,
    seatType: f.seatType,
    seat: f.seat,
    manufacturer: type?.manufacturer ?? '',
    model: type?.model ?? '',
    licence: unit?.licence ?? '',
    companions: f.companionIds.map(name).filter(Boolean),
    notes: f.notes,
  }
  // A saved duration equal to the calculated one follows the times.
  const calc = deriveFlight(resolveTimes(draft))
  const own = FLIGHT_DURATIONS.filter((k) => f[DURATION_FIELD[k]] !== calc[DURATION_FIELD[k]])
  return {
    ...draft,
    durations: Object.fromEntries(FLIGHT_DURATIONS.map((k) => [k, own.includes(k) ? formatDuration(f[DURATION_FIELD[k]]) : ''])) as Record<
      FlightDuration,
      string
    >,
    noDefault: own.filter((k) => f[DURATION_FIELD[k]] == null),
  }
}

/** `computedKm`: the airport-to-airport distance, used unless the draft's distance was typed by hand. */
export async function saveFlight(draft: FlightDraft, computedKm: number | null, d: TripsDb = db): Promise<Flight> {
  const now = Date.now()
  const flight = await d.transaction('rw', [d.flights, d.vehicleTypes, d.vehicleUnits, d.people], async () => {
    const vehicleUnitId = await resolveVehicle(d, 'air', draft.manufacturer, draft.model, draft.licence, '', now)
    const companionIds: string[] = []
    for (const n of draft.companions) {
      const id = await resolvePerson(d, n, now)
      if (id && !companionIds.includes(id)) companionIds.push(id)
    }
    const derived = deriveFlight(resolveTimes(draft))
    const distanceManual = draft.distanceManual
    const manualDurations = FLIGHT_DURATIONS.filter(
      (k) => parseDuration(draft.durations[k]) !== null || (draft.noDefault.includes(k) && !draft.durations[k].trim()),
    )
    for (const k of manualDurations) derived[DURATION_FIELD[k]] = parseDuration(draft.durations[k])
    const f: Flight = {
      id: draft.id ?? newId(),
      createdAt: draft.createdAt ?? now,
      updatedAt: now,
      date: draft.date,
      from: clean(draft.from).toUpperCase(),
      to: clean(draft.to).toUpperCase(),
      fromCountry: draft.fromCountry,
      toCountry: draft.toCountry,
      fromTz: draft.fromTz,
      toTz: draft.toTz,
      airline: clean(draft.airline),
      flightNumber: clean(draft.flightNumber).toUpperCase(),
      times: draft.times,
      arrDayOffset: draft.arrDayOffset,
      laterFold: draft.laterFold.filter((k) => draft.times[k]),
      utc: derived.utc,
      schedDurationMin: derived.schedDurationMin,
      actualDurationMin: derived.actualDurationMin,
      flightTimeMin: derived.flightTimeMin,
      depDelayMin: derived.depDelayMin,
      arrDelayMin: derived.arrDelayMin,
      distanceKm: distanceManual ? draft.distanceKm : computedKm,
      travelClass: draft.travelClass,
      seatType: draft.seatType,
      seat: clean(draft.seat).toUpperCase(),
      vehicleUnitId,
      companionIds,
      notes: draft.notes.trim(),
    }
    await d.flights.put(f)
    return f
  })
  emitLocalChange()
  return flight
}

export async function deleteFlight(id: string, d: TripsDb = db): Promise<void> {
  await d.flights.update(id, { deleted: true, updatedAt: Date.now() })
  emitLocalChange()
}

/** Adds (or updates, by code) an airport missing from the built-in list. */
export async function saveCustomAirport(a: Omit<CustomAirport, keyof SyncRecord>, d: TripsDb = db): Promise<CustomAirport> {
  const now = Date.now()
  const code = clean(a.code).toUpperCase()
  const existing = (await d.airports.toArray()).find((x) => !x.deleted && airportKey(x) === airportKey({ code }))
  const rec: CustomAirport = {
    ...a,
    code,
    name: clean(a.name),
    city: clean(a.city),
    id: existing?.id ?? newId(),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
  await d.airports.put(rec)
  emitLocalChange()
  return rec
}

export type PlaceDraft = Omit<Place, keyof SyncRecord> & { id?: string; createdAt?: number }

export async function savePlace(draft: PlaceDraft, d: TripsDb = db): Promise<Place> {
  const now = Date.now()
  const rec: Place = { ...cleanAddress(draft), name: clean(draft.name), id: draft.id ?? newId(), createdAt: draft.createdAt ?? now, updatedAt: now }
  await d.places.put(rec)
  emitLocalChange()
  return rec
}

/** Trips linked to the place keep its address as their own. */
export async function deletePlace(id: string, d: TripsDb = db): Promise<void> {
  await d.places.update(id, { deleted: true, updatedAt: Date.now() })
  emitLocalChange()
}

export type LineDraft = Omit<SavedLine, keyof SyncRecord> & { id?: string; createdAt?: number; stopPicks?: Record<string, StopPick> }

export const emptyLine = (): LineDraft => ({ categoryId: 'cat-tram', city: '', company: '', line: '', stops: ['', ''] })

/** Drops blank stops; termini are two-way; defaults are left out. */
function cleanRoute(r: LineRoute): LineRoute {
  const stops = r.stops.map((s, i) => ({ stop: clean(s), dir: r.dirs?.[i] ?? 'both', skip: !!r.skip?.includes(i), km: r.kms?.[i] ?? null })).filter((x) => x.stop)
  const skip = stops.flatMap((x, i) => (x.skip ? [i] : []))
  return {
    line: clean(r.line),
    stops: stops.map((x) => x.stop),
    dirs: stops.some((x, i) => i > 0 && i < stops.length - 1 && x.dir !== 'both')
      ? stops.map((x, i) => (i === 0 || i === stops.length - 1 ? 'both' : x.dir))
      : undefined,
    skip: skip.length ? skip : undefined,
    color: r.color,
    kms: stops.some((x) => x.km != null) ? stops.map((x) => x.km) : undefined,
    stubs: r.stubs?.length ? r.stubs : undefined,
  }
}

/** The picked saved line if it's still there, else the one the typed line matches. */
async function tripLineId(d: TripsDb, draft: TripDraft): Promise<string | null> {
  const lines = (await d.lines.toArray()).filter((l) => !l.deleted)
  const id = { ...draft, city: clean(draft.city), company: clean(draft.company), line: clean(draft.line) }
  return tripLine(lines, id)?.id ?? null
}

/** Trips on the line (linked, or matching its old identity) take its category, city, company and renamed numbers. */
async function followLine(d: TripsDb, old: SavedLine | undefined, rec: SavedLine, now: number) {
  const [was, is] = [old ? lineRoutes(old) : [], lineRoutes(rec)]
  // A number is renamed only where it's gone and its place holds a new one; a number kept anywhere stays.
  const names = (rs: LineRoute[]) => new Set(rs.map((r) => r.line.toLowerCase()))
  const [wasNames, isNames] = [names(was), names(is)]
  const renamed = new Map(
    was.length === is.length
      ? was.flatMap((r, i) => (!isNames.has(r.line.toLowerCase()) && !wasNames.has(is[i].line.toLowerCase()) ? [[r.line.toLowerCase(), is[i].line] as const] : []))
      : [],
  )
  for (const t of await d.trips.toArray()) {
    if (t.deleted || t.mode !== 'transit') continue
    const id = tripLineIdentity(t)
    if (t.lineId ? t.lineId !== rec.id : !(old && !old.deleted && id && lineHas(old, id))) continue
    const next: TransitTrip = { ...t, lineId: rec.id, categoryId: rec.categoryId, city: rec.city, company: rec.company, line: renamed.get(t.line.toLowerCase()) ?? t.line }
    if (next.lineId !== t.lineId || next.categoryId !== t.categoryId || next.city !== t.city || next.company !== t.company || next.line !== t.line)
      await d.trips.put({ ...next, updatedAt: now })
  }
}

export async function saveLine(draft: LineDraft, d: TripsDb = db): Promise<SavedLine> {
  const now = Date.now()
  const [first, ...more] = lineRoutes(draft).map(cleanRoute)
  const rec = await d.transaction('rw', [d.lines, d.stops, d.trips], async () => {
  const city = clean(draft.city)
  const stopRefs: Record<string, StopRef> = {}
  {
    const texts = [...new Set([first, ...more].flatMap((r) => r.stops).filter((x) => !isJunction(x) && !isTwin(x) && x !== '\u0000'))]
    const groups = stopMap(await d.stops.toArray())
    for (const x of texts) {
      const k = x.toLowerCase()
      const prev = draft.stopRefs?.[k]
      const pick = draft.stopPicks?.[k] ?? { id: prev?.group ?? null, text: '' }
      // An untouched stop keeps its picked name, even where the line shows another spelling of it.
      const was = prev && resolveStop(groups, prev)
      const kept = was?.name && !pick.text && pick.id && resolveGroup(groups, pick.id)?.id === was.group.id && sameText(was.group.city.trim(), clean(pick.city ?? city))
      const ref = kept ? prev : await resolveStopPick(d, city, x, pick, now)
      if (ref) stopRefs[k] = ref
    }
  }
  const rec: SavedLine = {
    categoryId: draft.categoryId,
    city,
    company: clean(draft.company),
    ...first,
    more: more.length ? more : undefined,
    stopRefs,
    id: draft.id ?? newId(),
    createdAt: draft.createdAt ?? now,
    updatedAt: now,
  }
  await followLine(d, draft.id ? await d.lines.get(draft.id) : undefined, rec, now)
  await d.lines.put(rec)
  return rec
  })
  await tidyAfterSave(d)
  emitLocalChange()
  return rec
}

export async function deleteLine(id: string, d: TripsDb = db): Promise<void> {
  await d.lines.update(id, { deleted: true, updatedAt: Date.now() })
  await tidyAfterSave(d)
  emitLocalChange()
}

export type StopGroupDraft = Pick<StopGroup, 'city' | 'title' | 'names'> & { id?: string; createdAt?: number }

/** Blank names are dropped; a blank title becomes the first name. */
export async function saveStopGroup(draft: StopGroupDraft, d: TripsDb = db): Promise<StopGroup> {
  const now = Date.now()
  const names = draft.names.map((n) => ({ ...n, name: clean(n.name) })).filter((n) => n.name)
  const rec: StopGroup = {
    id: draft.id ?? newId(),
    city: clean(draft.city),
    title: clean(draft.title) || (names.find((n) => n.kind !== 'legacy') ?? names[0])?.name || '',
    names,
    createdAt: draft.createdAt ?? now,
    updatedAt: now,
  }
  await d.stops.put(rec)
  await tidyAfterSave(d)
  emitLocalChange()
  return rec
}

export async function deleteStopGroup(id: string, d: TripsDb = db): Promise<void> {
  await d.stops.update(id, { deleted: true, updatedAt: Date.now() })
  emitLocalChange()
}

/** `from`'s names move into `into`, also from another city; trips and lines follow the merge without being rewritten. */
export async function mergeStopGroups(into: string, from: string, d: TripsDb = db): Promise<void> {
  const now = Date.now()
  await d.transaction('rw', [d.stops, d.trips, d.lines], async () => {
    const [a, b] = [await d.stops.get(into), await d.stops.get(from)]
    if (!a || !b || a.id === b.id) return
    // A name spelled the same in both is kept once, and trips and lines on the dropped one move to it.
    // Ones synced later with the old ref find it by its spelling (resolveStop).
    const names = [...a.names]
    const moved = new Map<string, string>()
    for (const n of b.names) {
      const i = names.findIndex((x) => sameText(x.name.trim(), n.name.trim()))
      if (i < 0) names.push(n)
      else {
        moved.set(n.id, names[i].id)
        if (names[i].kind === 'legacy' && n.kind !== 'legacy') names[i] = { ...names[i], kind: n.kind }
      }
    }
    const groups = stopMap(await d.stops.toArray())
    const remap = (r: StopRef | null | undefined) =>
      r && moved.has(r.name) && resolveGroup(groups, r.group)?.id === b.id ? { group: a.id, name: moved.get(r.name)! } : r
    if (moved.size) {
      for (const t of await d.trips.toArray()) {
        if (t.deleted || t.mode !== 'transit') continue
        const [f, to] = [remap(t.fromStop), remap(t.toStop)]
        if (f === t.fromStop && to === t.toStop) continue
        const next: TransitTrip = { ...t, fromStop: f, toStop: to, updatedAt: now }
        await d.trips.put(next)
      }
      for (const l of await d.lines.toArray()) {
        if (l.deleted || !l.stopRefs) continue
        const refs = Object.fromEntries(Object.entries(l.stopRefs).map(([k, r]) => [k, remap(r)!]))
        if (Object.entries(refs).some(([k, r]) => r !== l.stopRefs![k])) await d.lines.put({ ...l, stopRefs: refs, updatedAt: now })
      }
    }
    await d.stops.put({ ...a, names, updatedAt: now })
    await d.stops.put({ ...b, deleted: true, mergedInto: a.id, updatedAt: now })
  })
  await tidyAfterSave(d)
  emitLocalChange()
}

/**
 * A name becomes its own stop group (as main), taking the trips and lines that use it — only those on the given lines, if any.
 * When every use moves, the name leaves the old group.
 */
export async function splitStopName(groupId: string, nameId: string, onLines: string[] | null, d: TripsDb = db): Promise<StopGroup | undefined> {
  const now = Date.now()
  const res = await d.transaction('rw', [d.stops, d.trips, d.lines], async () => {
    const g = await d.stops.get(groupId)
    const n = g?.names.find((x) => x.id === nameId)
    if (!g || !n) return undefined
    // When the whole name moves it keeps its id, so a trip synced later with the old ref still finds it.
    const to: StopGroup = {
      id: newId(),
      city: g.city,
      title: freeTitle(await d.stops.toArray(), g.city, n.name),
      names: [{ id: onLines ? newId() : nameId, name: n.name, kind: 'other' }],
      createdAt: now,
      updatedAt: now,
    }
    const ref: StopRef = { group: to.id, name: to.names[0].id }
    const on = onLines && new Set(onLines.map((x) => x.trim().toLowerCase()))
    const cityLines = (await d.lines.toArray()).filter((l) => !l.deleted)
    // A saved line's numbers share its stop refs, so picking one of them moves the trips of all of them.
    if (on) for (const l of cityLines) if (lineRoutes(l).some((r) => on.has(r.line.trim().toLowerCase()))) for (const r of lineRoutes(l)) on.add(r.line.trim().toLowerCase())
    const picked = (line: string) => !on || on.has(line.trim().toLowerCase())
    const groups = stopMap(await d.stops.toArray())
    const uses = (ref: StopRef | null | undefined) => {
      const r = resolveStop(groups, ref)
      return r?.group.id === groupId && r.name?.id === nameId
    }
    for (const t of await d.trips.toArray()) {
      if (t.deleted || t.mode !== 'transit' || !picked(t.line) || !(uses(t.fromStop) || uses(t.toStop))) continue
      const next: TransitTrip = { ...t, fromStop: uses(t.fromStop) ? ref : t.fromStop, toStop: uses(t.toStop) ? ref : t.toStop, updatedAt: now }
      await d.trips.put(next)
    }
    for (const l of cityLines) {
      if (!l.stopRefs || !lineRoutes(l).some((r) => picked(r.line))) continue
      const refs = Object.fromEntries(Object.entries(l.stopRefs).map(([k, r]) => [k, uses(r) ? ref : r]))
      if (Object.values(l.stopRefs).some(uses)) await d.lines.put({ ...l, stopRefs: refs, updatedAt: now })
    }
    await d.stops.put(to)
    if (!on) {
      const rest = g.names.filter((x) => x.id !== nameId)
      if (rest.length) await d.stops.put({ ...g, names: rest, updatedAt: now })
      else await d.stops.put({ ...g, deleted: true, mergedInto: to.id, updatedAt: now })
    }
    return to
  })
  await tidyAfterSave(d)
  emitLocalChange()
  return res
}

export type CategoryDraft = Pick<Category, 'name' | 'pool' | 'level'> & { id?: string; createdAt?: number }

export async function saveCategory(draft: CategoryDraft, d: TripsDb = db): Promise<Category> {
  const now = Date.now()
  const rec: Category = { ...draft, id: draft.id ?? newId(), name: clean(draft.name), createdAt: draft.createdAt ?? now, updatedAt: now }
  await d.categories.put(rec)
  emitLocalChange()
  return rec
}

/** Moves the trips and lines of `fromIds` (or only those lines, and their trips) into category `to`. */
async function moveToCategory(d: TripsDb, to: string, pick: (x: { categoryId: string }) => boolean, lineIds: Set<string> | null, now: number) {
  const live = (await d.lines.toArray()).filter((l) => !l.deleted)
  const lines = live.filter((l) => l.categoryId !== to && pick(l) && (!lineIds || lineIds.has(l.id)))
  // A line that is already in `to` keeps its record and gets the moved line's numbers added after its own.
  const into = new Map(live.filter((l) => l.categoryId === to).map((l) => [lineKey(l), l]))
  const joinedInto = new Map<string, string>()
  for (const l of lines) {
    const moved = { ...l, categoryId: to, updatedAt: now }
    const k = lineKey(moved)
    const there = into.get(k)
    if (!there) {
      into.set(k, moved)
      await d.lines.put(moved)
      continue
    }
    const joined = { ...there, more: [...(there.more ?? []), ...lineRoutes(l)], stopRefs: { ...l.stopRefs, ...there.stopRefs }, updatedAt: now }
    into.set(k, joined)
    joinedInto.set(l.id, there.id)
    await d.lines.put(joined)
    await d.lines.put({ ...l, deleted: true, updatedAt: now })
  }
  for (const t of await d.trips.toArray()) {
    if (t.deleted || t.mode !== 'transit' || !pick(t)) continue
    const id = tripLineIdentity(t)
    if (lineIds && !(t.lineId ? lines.some((l) => l.id === t.lineId) : id && lines.some((l) => lineHas(l, id)))) continue
    const lineId = t.lineId ? (joinedInto.get(t.lineId) ?? t.lineId) : t.lineId
    await d.trips.put({ ...t, categoryId: to, lineId, updatedAt: now } as TransitTrip)
  }
}

/** All trips and lines of `from` move to `to`, and `from` is deleted. */
export async function mergeCategory(from: string, to: string, d: TripsDb = db): Promise<void> {
  if (from === to) return
  const now = Date.now()
  await d.transaction('rw', [d.trips, d.lines, d.categories], async () => {
    await moveToCategory(d, to, (x) => x.categoryId === from, null, now)
    await d.categories.update(from, { deleted: true, mergedInto: to, updatedAt: now })
  })
  emitLocalChange()
}

/** The given saved lines and the trips on them move to category `to`. */
export async function moveLinesToCategory(lineIds: string[], to: string, d: TripsDb = db): Promise<void> {
  const now = Date.now()
  const ids = new Set(lineIds)
  await d.transaction('rw', [d.trips, d.lines], async () => {
    const from = new Set((await d.lines.bulkGet(lineIds)).flatMap((l) => (l ? [l.categoryId] : [])))
    await moveToCategory(d, to, (x) => from.has(x.categoryId), ids, now)
  })
  emitLocalChange()
}

export async function deleteCategory(id: string, d: TripsDb = db): Promise<void> {
  await d.categories.update(id, { deleted: true, updatedAt: Date.now() })
  emitLocalChange()
}

export type FieldDraft = Pick<ExtraField, 'name' | 'all' | 'vehicleTypeIds' | 'categoryIds' | 'lineIds'> & { id?: string; createdAt?: number }

export const emptyField = (): FieldDraft => ({ name: '', all: false, vehicleTypeIds: [], categoryIds: [], lineIds: [] })

export async function saveField(draft: FieldDraft, d: TripsDb = db): Promise<ExtraField> {
  const now = Date.now()
  const rec: ExtraField = { ...draft, id: draft.id ?? newId(), name: clean(draft.name), createdAt: draft.createdAt ?? now, updatedAt: now }
  await d.fields.put(rec)
  emitLocalChange()
  return rec
}

/** Deletes the field and its value on every trip. */
export async function deleteField(id: string, d: TripsDb = db): Promise<void> {
  const now = Date.now()
  await d.transaction('rw', [d.trips, d.fields], async () => {
    await d.fields.update(id, { deleted: true, updatedAt: now })
    for (const t of await d.trips.toArray()) {
      if (t.deleted || t.mode !== 'transit' || !t.extras?.[id]) continue
      await d.trips.put({ ...t, extras: cleanExtras(t.extras, (k) => k !== id), updatedAt: now } as TransitTrip)
    }
  })
  emitLocalChange()
}
