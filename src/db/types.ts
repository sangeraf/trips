export type Mode = 'car' | 'transit'
export const MODES: Mode[] = ['car', 'transit']

export type CarType = 'taxi' | 'personal'
export const CAR_TYPES: CarType[] = ['taxi', 'personal']

/** City, suburban (HÉV, S-Bahn, Z72, 22/710 buses) or long-distance service. */
export type Level = 'city' | 'suburban' | 'long'
export const LEVELS: Level[] = ['city', 'suburban', 'long']

export const BUS_BODY_TYPES = ['standard', 'articulated']
/** Takes a vehicle pool or a city transit type; both name buses and trolleybuses alike. */
export const hasBodyType = (pool: string | null | undefined) => pool === 'bus' || pool === 'trolleybus'

/** What physically ran, whatever the service: the same train or bus is one vehicle on a city, commuter or long-distance trip. */
export type VehiclePool = 'rail' | 'tram' | 'trolleybus' | 'bus' | 'car' | 'air'
export const TRANSIT_POOLS = ['rail', 'tram', 'trolleybus', 'bus'] as const satisfies VehiclePool[]
export type TransitPool = (typeof TRANSIT_POOLS)[number]

/** A service category of the user's own (Metró, HÉV, S-Bahn Berlin, IC…): what it ran with and how far it goes. */
export interface Category extends SyncRecord {
  /** '' on a built-in category that was never renamed: shown in the app's language. */
  name: string
  pool: TransitPool
  level: Level
  /** On a deleted category merged into another: that one, so records synced later still follow. */
  mergedInto?: string
}

/** 0.28 and earlier: the pool of a trip mode and its city or long-distance type. */
export function poolOf(mode: string, subtype: string): VehiclePool {
  if (mode === 'air' || mode === 'car') return mode
  if (subtype === 'tram' || subtype === 'trolleybus') return subtype
  if (subtype === 'bus' || subtype === 'coach') return 'bus'
  if (subtype === 'metro' || subtype === 'commuter' || subtype === 'train') return 'rail'
  return mode === 'long' ? 'rail' : 'bus'
}

/** Rail vehicles and trolleybuses carry a registration number ("pályaszám"), road vehicles a licence plate, aircraft a registration. */
export function plateKind(pool: VehiclePool): 'licence' | 'reg' | 'registration' {
  return pool === 'air' ? 'registration' : pool === 'bus' || pool === 'car' ? 'licence' : 'reg'
}

/** Every synced record carries these fields; `deleted` records are tombstones kept so deletions sync. */
export interface SyncRecord {
  id: string
  createdAt: number
  updatedAt: number
  deleted?: boolean
}

interface TripBase extends SyncRecord {
  /** YYYY-MM-DD */
  date: string
  /** HH:MM; scheduled times for long-distance trips */
  departureTime: string
  /** HH:MM */
  arrivalTime: string
  durationMin: number | null
  vehicleUnitId: string | null
  companionIds: string[]
  notes: string
}

/** A postal address; `country` is an ISO code (raw text if typed and not matched to a country). */
export interface Address {
  country: string
  zip: string
  city: string
  street: string
}

/** A saved place (Helyeim), e.g. "Home". */
export interface Place extends SyncRecord, Address {
  name: string
}

export interface CarTrip extends TripBase {
  mode: 'car'
  carType: CarType
  /** Taxi only */
  company: string
  driverId: string | null
  /** The address at save time; a linked place's current address is shown while the place exists. */
  start: Address
  end: Address
  startPlaceId: string | null
  endPlaceId: string | null
  distanceKm: number | null
}

/** Any public transport trip; which fields are filled depends on its category, but every one can be. */
export interface TransitTrip extends TripBase {
  mode: 'transit'
  categoryId: string
  /** The city or area, e.g. "Budapest"; '' on long-distance trips. */
  city: string
  /** Line number or name, e.g. 4, S70, Tokaj. */
  line: string
  company: string
  /** Service number, e.g. 1235; never grouped on. */
  number: string
  /** The picked stop name as saved; `fromStop`/`toStop` link it to a stop group, whose current name is shown. */
  /** The stop names; filled from fromStop/toStop on load and not stored where those are set. */
  from: string
  to: string
  fromStop?: StopRef | null
  toStop?: StopRef | null
  /** Values of extra fields (Kocsi, Ülés színe…) by field id; empty ones are left out. */
  extras?: Record<string, string>
  distanceKm: number | null
  /** The distance was typed. Otherwise (false) it comes from the line's km posts, filled in on load and not stored; absent on trips from 0.31.1 and earlier. */
  kmManual?: boolean
  /** The saved line (Vonalaim) the trip is on; its category, city, company and number follow the line's edits. */
  lineId?: string | null
  /** TripBase times and duration are the scheduled ones; these the actual ones, '' when not given. */
  actualDeparture: string
  actualArrival: string
  actualDurationMin: number | null
  /** Actual minus scheduled arrival in minutes; negative when early. */
  delayMin: number | null
}

export type Trip = CarTrip | TransitTrip

export interface VehicleType extends SyncRecord {
  pool: VehiclePool
  manufacturer: string
  model: string
  /** Buses and trolleybuses only: a built-in key from BUS_BODY_TYPES or a custom name as typed. */
  bodyType: string
}

export interface VehicleUnit extends SyncRecord {
  vehicleTypeId: string
  licence: string
}

export interface Person extends SyncRecord {
  name: string
}

export const FLIGHT_CLASSES = ['economy', 'premium', 'business', 'first'] as const
export type FlightClass = (typeof FLIGHT_CLASSES)[number]
/** Class names stay in English in both languages. */
export const FLIGHT_CLASS_LABEL: Record<FlightClass, string> = { economy: 'Economy', premium: 'Economy+', business: 'Business', first: 'First' }
export const SEAT_TYPES = ['window', 'middle', 'aisle'] as const
export type SeatType = (typeof SEAT_TYPES)[number]

/** The local clock times of a flight, each at its own airport. */
export const FLIGHT_TIMES = ['schedDep', 'schedArr', 'pushback', 'takeoff', 'landing', 'blocksOn'] as const
export type FlightTime = (typeof FLIGHT_TIMES)[number]
export const DEP_SIDE: FlightTime[] = ['schedDep', 'pushback', 'takeoff']
export const FLIGHT_DURATIONS = ['sched', 'actual', 'flight'] as const
export type FlightDuration = (typeof FLIGHT_DURATIONS)[number]
export const DURATION_FIELD = { sched: 'schedDurationMin', actual: 'actualDurationMin', flight: 'flightTimeMin' } as const

export interface Flight extends SyncRecord {
  /** Local date of the scheduled departure, YYYY-MM-DD. */
  date: string
  /** Airport codes (IATA, or the code of a custom airport). */
  from: string
  to: string
  /** Snapshot of the airports' country and IANA time zone at save time. */
  fromCountry: string
  toCountry: string
  fromTz: string
  toTz: string
  airline: string
  flightNumber: string
  /** HH:MM local time at the departure (schedDep, pushback, takeoff) or arrival airport; '' when unknown. */
  times: Record<FlightTime, string>
  /** Scheduled arrival day relative to `date` when set by hand; null = automatic. */
  arrDayOffset: number | null
  /** Times that fall in the repeated hour of a clock change and mean the later occurrence. */
  laterFold: FlightTime[]
  /** Calculated UTC instants (ms) of `times`, stored so stats never depend on the device's time zone data. */
  utc: Record<FlightTime, number | null>
  schedDurationMin: number | null
  /** Push-back to blocks-on (block time). */
  actualDurationMin: number | null
  /** Take-off to landing. */
  flightTimeMin: number | null
  depDelayMin: number | null
  arrDelayMin: number | null
  distanceKm: number | null
  travelClass: FlightClass | ''
  seatType: SeatType | ''
  seat: string
  vehicleUnitId: string | null
  companionIds: string[]
  notes: string
}

/** An airport missing from the built-in list, added by the user. */
export interface CustomAirport extends SyncRecord {
  code: string
  name: string
  city: string
  country: string
  tz: string
  lat: number | null
  lon: number | null
}

export type StopNameKind = 'other' | 'legacy'
export const STOP_NAME_KINDS: StopNameKind[] = ['other', 'legacy']

export interface StopName {
  id: string
  name: string
  kind: StopNameKind
}

/** A stop or station (Megállók) under all its names: the main one is used in statistics, legacy ones are old names. */
export interface StopGroup extends SyncRecord {
  /** '' for stations of long-distance trips from 0.28 and earlier. */
  city: string
  /** The group's own name, not one of its stops; unique within its city and used in statistics. */
  title: string
  names: StopName[]
  /** On a tombstone: the group its names moved into. */
  mergedInto?: string
}

/** A city stop as picked on a trip or line: a group and one of its names. */
export interface StopRef {
  group: string
  name: string
}

/** A line of the user's own (Vonalaim): a simple linear route with its stops in order. */
export interface SavedLine extends SyncRecord {
  categoryId: string
  city: string
  company: string
  /** Line number or name */
  line: string
  stops: string[]
  /** Per stop, which directions it is served in; absent means both. Termini are always both. */
  dirs?: StopDir[]
  /** Indexes of stops the number doesn't stop at: in the middle it passes them, at the ends its route is shorter. */
  skip?: number[]
  /** Palette index of the number's colour; absent means by position. */
  color?: number
  /** Further numbers on the line (4-6, 123A, 7E, a Y branch). The record's own fields are the first number. */
  more?: LineRoute[]
  /** Each stop's kilometre post, null where unknown; trips take their distance from it. */
  kms?: (number | null)[]
  /** Ends where the number leaves on a branch of its own that has no stops yet, so it ends at the junction stop. */
  stubs?: ('top' | 'bottom')[]
  /** The stop group of each stop, keyed by the stop text in lower case (the same on every number). */
  stopRefs?: Record<string, StopRef>
}

/** One number of a saved line. Stops with the same name are the same stop on every number. */
export type LineRoute = Pick<SavedLine, 'line' | 'stops' | 'dirs' | 'skip' | 'color' | 'kms' | 'stubs'>

/** 'down': from the first stop towards the last; 'up': back towards the first. */
export type StopDir = 'both' | 'down' | 'up'

/** A statistic of the user's own (Kocsi, Ülés színe…): free text logged on the transit trips it is attached to. */
export interface ExtraField extends SyncRecord {
  name: string
  /** Shown on every transit trip; otherwise where a vehicle type, category or saved line below matches. */
  all: boolean
  vehicleTypeIds: string[]
  categoryIds: string[]
  lineIds: string[]
}

export interface Dataset {
  trips: Trip[]
  vehicleTypes: VehicleType[]
  vehicleUnits: VehicleUnit[]
  people: Person[]
  flights: Flight[]
  airports: CustomAirport[]
  lines: SavedLine[]
  places: Place[]
  stops: StopGroup[]
  categories: Category[]
  fields: ExtraField[]
}
