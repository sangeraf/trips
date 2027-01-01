import { calcDelay, calcDuration, formatDuration, parseDuration } from '../lib/duration'
import { deriveFlight, resolveTimes } from '../lib/flights'
import { addressOf, cleanAddress, emptyAddress } from '../lib/address'
import { lineRoutes } from '../lib/lines'
import { clean, newId, normalize, todayIso } from '../lib/text'
import { db, emitLocalChange, stripLegacyFlight, stripLegacyTrip, upgradeCarTrip, type TripsDb } from './db'
import { airportKey, dedupe, mergeDatasets, personKey, typeKey, unitKey } from './merge'
import {
  vehicleSubtype,
  type CarTrip,
  type CarType,
  type CityType,
  type LongType,
  type Address,
  type CustomAirport,
  type Place,
  type Dataset,
  type Flight,
  type FlightClass,
  type FlightDuration,
  type FlightTime,
  type Mode,
  type SeatType,
  type VehicleMode,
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
  transitType: CityType
  city: string
  line: string
  from: string
  to: string
  carriage: string
  seatColor: string
  longType: LongType
  lineType: string
  lineName: string
  number: string
  actualDeparture: string
  actualArrival: string
  actualDurationMin: number | null
  actualDurationManual: boolean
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
    transitType: 'bus',
    city: '',
    line: '',
    from: '',
    to: '',
    carriage: '',
    seatColor: '',
    longType: 'train',
    lineType: '',
    lineName: '',
    number: '',
    actualDeparture: '',
    actualArrival: '',
    actualDurationMin: null,
    actualDurationManual: false,
  }
}

export const alive = <T extends SyncRecord>(r: T | undefined): T | undefined => (r && !r.deleted ? r : undefined)

export async function loadAll(d: TripsDb = db): Promise<Dataset> {
  const [trips, vehicleTypes, vehicleUnits, people, flights, airports, lines, places] = await Promise.all([
    d.trips.toArray(),
    d.vehicleTypes.toArray(),
    d.vehicleUnits.toArray(),
    d.people.toArray(),
    d.flights.toArray(),
    d.airports.toArray(),
    d.lines.toArray(),
    d.places.toArray(),
  ])
  return { trips, vehicleTypes, vehicleUnits, people, flights, airports, lines, places }
}

const ALL_TABLES = (d: TripsDb) => [d.trips, d.vehicleTypes, d.vehicleUnits, d.people, d.flights, d.airports, d.lines, d.places]

export function tripToDraft(trip: Trip, ds: Pick<Dataset, 'vehicleTypes' | 'vehicleUnits' | 'people'>): TripDraft {
  const unit = ds.vehicleUnits.find((u) => u.id === trip.vehicleUnitId)
  const type = unit && ds.vehicleTypes.find((t) => t.id === unit.vehicleTypeId)
  const name = (id: string) => ds.people.find((p) => p.id === id)?.name ?? ''
  const driverId = trip.mode === 'car' && trip.carType === 'personal' ? trip.driverId : null
  const base = emptyDraft(trip.mode)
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
  if (trip.mode === 'long') {
    return {
      ...common,
      longType: trip.longType,
      company: trip.company,
      lineType: trip.lineType,
      lineName: trip.lineName ?? '',
      number: trip.number,
      from: trip.from,
      to: trip.to,
      distanceKm: trip.distanceKm,
      actualDeparture: trip.actualDeparture,
      actualArrival: trip.actualArrival,
      actualDurationMin: trip.actualDurationMin,
      actualDurationManual: trip.actualDurationMin !== calcDuration(trip.actualDeparture, trip.actualArrival),
    }
  }
  return {
    ...common,
    transitType: trip.transitType,
    city: trip.city,
    line: trip.line,
    from: trip.from,
    to: trip.to,
    carriage: trip.carriage ?? '',
    seatColor: trip.seatColor ?? '',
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
  mode: VehicleMode,
  subtype: string,
  manufacturer: string,
  model: string,
  licence: string,
  bodyType: string,
  now: number,
): Promise<string | null> {
  const t = {
    mode,
    subtype,
    manufacturer: clean(manufacturer),
    model: clean(model),
    bodyType: hasBodyType(subtype) ? clean(bodyType) : '',
  }
  const lic = clean(licence).toUpperCase()
  if (!t.manufacturer && !t.model && !t.bodyType && !lic) return null
  const tk = typeKey(t)
  let type = (await d.vehicleTypes.where('mode').equals(mode).toArray()).find((x) => !x.deleted && typeKey(x) === tk)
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

export async function saveTrip(draft: TripDraft, d: TripsDb = db): Promise<Trip> {
  const now = Date.now()
  const trip = await d.transaction('rw', [d.trips, d.vehicleTypes, d.vehicleUnits, d.people], async () => {
    const subtype = vehicleSubtype(draft)
    const vehicleUnitId = await resolveVehicle(
      d,
      draft.mode,
      subtype,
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
      draft.mode === 'long'
        ? {
            ...base,
            mode: 'long',
            longType: draft.longType,
            company: clean(draft.company),
            lineType: clean(draft.lineType),
            lineName: clean(draft.lineName),
            number: clean(draft.number),
            from: clean(draft.from),
            to: clean(draft.to),
            distanceKm: draft.distanceKm,
            actualDeparture: draft.actualDeparture,
            actualArrival: draft.actualArrival,
            actualDurationMin: actualManual ? draft.actualDurationMin : actualComputed,
            delayMin: calcDelay(draft.arrivalTime, draft.actualArrival),
          }
        : draft.mode === 'car'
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
            mode: 'city',
            transitType: draft.transitType,
            city: clean(draft.city),
            line: clean(draft.line),
            from: clean(draft.from),
            to: clean(draft.to),
            carriage: draft.transitType === 'commuter' ? clean(draft.carriage) : '',
            seatColor: draft.transitType === 'commuter' ? clean(draft.seatColor) : '',
          }
    await d.trips.put(t)
    return t
  })
  emitLocalChange()
  return trip
}

export async function deleteTrip(id: string, d: TripsDb = db): Promise<void> {
  await d.trips.update(id, { deleted: true, updatedAt: Date.now() })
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
    ])
  })
}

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
  remote.places ??= []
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
    const vehicleUnitId = await resolveVehicle(d, 'air', '', draft.manufacturer, draft.model, draft.licence, '', now)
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
/** Deletes a place, first copying its current address into the trips linked to it. */
export async function deletePlace(id: string, d: TripsDb = db): Promise<void> {
  const now = Date.now()
  await d.transaction('rw', d.places, d.trips, async () => {
    const place = await d.places.get(id)
    if (!place) return
    const address = addressOf(place)
    const trips = await d.trips.filter((t) => !t.deleted && t.mode === 'car' && (t.startPlaceId === id || t.endPlaceId === id)).toArray()
    for (const t of trips) {
      if (t.mode !== 'car') continue
      const updated: CarTrip = {
        ...t,
        start: t.startPlaceId === id ? address : t.start,
        end: t.endPlaceId === id ? address : t.end,
        updatedAt: now,
      }
      await d.trips.put(updated)
    }
    await d.places.update(id, { deleted: true, updatedAt: now })
  })
  emitLocalChange()
}

export type LineDraft = Omit<SavedLine, keyof SyncRecord> & { id?: string; createdAt?: number }

export const emptyLine = (): LineDraft => ({ mode: 'city', subtype: 'tram', city: '', company: '', lineType: '', line: '', stops: ['', ''] })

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

export async function saveLine(draft: LineDraft, d: TripsDb = db): Promise<SavedLine> {
  const now = Date.now()
  const [first, ...more] = lineRoutes(draft).map(cleanRoute)
  const rec: SavedLine = {
    mode: draft.mode,
    subtype: draft.subtype,
    city: draft.mode === 'city' ? clean(draft.city) : '',
    company: draft.mode === 'long' ? clean(draft.company) : '',
    lineType: draft.mode === 'long' ? clean(draft.lineType ?? '') : '',
    ...first,
    more: more.length ? more : undefined,
    id: draft.id ?? newId(),
    createdAt: draft.createdAt ?? now,
    updatedAt: now,
  }
  await d.lines.put(rec)
  emitLocalChange()
  return rec
}

export async function deleteLine(id: string, d: TripsDb = db): Promise<void> {
  await d.lines.update(id, { deleted: true, updatedAt: Date.now() })
  emitLocalChange()
}
