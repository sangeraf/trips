import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { FLIGHT_CLASS_LABEL, type CustomAirport, type Dataset, type SavedLine, type LineRoute, type Flight, type Place,
  type StopGroup, type Trip, type Category } from '../db/types'
import { formatDuration } from './duration'
import { addressText } from './address'
import { checkFormat, FORMAT } from './sync'

export function exportJson(ds: Dataset): string {
  return JSON.stringify({ app: 'trips', format: FORMAT, exportedAt: new Date().toISOString(), ...ds }, null, 1)
}

export function parseBackup(text: string): Dataset {
  const j = JSON.parse(text) as Partial<Dataset> & { format?: unknown }
  checkFormat(j)
  if (!Array.isArray(j.trips)) throw new Error('Not a trips backup file')
  const valid = (t: Partial<Trip>) =>
    typeof t.id === 'string' &&
    (t.mode === 'car' || t.mode === 'transit' || (t.mode as string) === 'city' || (t.mode as string) === 'long') &&
    typeof t.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(t.date) &&
    Array.isArray(t.companionIds) &&
    typeof t.updatedAt === 'number'
  const validFlight = (f: Partial<Flight>) =>
    typeof f.id === 'string' &&
    typeof f.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(f.date) &&
    !!f.times &&
    !!f.utc &&
    Array.isArray(f.companionIds) &&
    typeof f.updatedAt === 'number'
  const validAirport = (a: Partial<CustomAirport>) => typeof a.id === 'string' && typeof a.code === 'string' && typeof a.updatedAt === 'number'
  const validRoute = (l: Partial<LineRoute>) =>
    typeof l.line === 'string' &&
    Array.isArray(l.stops) &&
    l.stops.every((s) => typeof s === 'string') &&
    (l.dirs === undefined || (Array.isArray(l.dirs) && l.dirs.every((d) => d === 'both' || d === 'down' || d === 'up'))) &&
    (l.skip === undefined || (Array.isArray(l.skip) && l.skip.every((i) => Number.isInteger(i)))) &&
    (l.color === undefined || Number.isInteger(l.color))
  const validPlace = (p: Partial<Place>) => typeof p.id === 'string' && typeof p.name === 'string' && typeof p.updatedAt === 'number'
  const validStop = (g: Partial<StopGroup>) =>
    typeof g.id === 'string' && typeof g.city === 'string' && Array.isArray(g.names) && g.names.every((n) => typeof n?.id === 'string' && typeof n.name === 'string') && typeof g.updatedAt === 'number'
  const validCategory = (c: Partial<Category>) =>
    typeof c.id === 'string' && typeof c.name === 'string' && typeof c.pool === 'string' && typeof c.level === 'string' && typeof c.updatedAt === 'number'
  const validLine = (l: Partial<SavedLine>) =>
    typeof l.id === 'string' &&
    (typeof l.categoryId === 'string' || (l as { mode?: string }).mode === 'city' || (l as { mode?: string }).mode === 'long') &&
    validRoute(l) &&
    (l.more === undefined || (Array.isArray(l.more) && l.more.every(validRoute))) &&
    typeof l.updatedAt === 'number'
  return {
    trips: j.trips.filter(valid),
    vehicleTypes: j.vehicleTypes ?? [],
    vehicleUnits: j.vehicleUnits ?? [],
    people: j.people ?? [],
    flights: (Array.isArray(j.flights) ? j.flights : []).filter(validFlight),
    airports: (Array.isArray(j.airports) ? j.airports : []).filter(validAirport),
    lines: (Array.isArray(j.lines) ? j.lines : []).filter(validLine),
    places: (Array.isArray(j.places) ? j.places : []).filter(validPlace),
    stops: (Array.isArray(j.stops) ? j.stops : []).filter(validStop),
    categories: (Array.isArray(j.categories) ? j.categories : []).filter(validCategory),
  }
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v)
  // Keeps spreadsheet apps from evaluating text as a formula.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** One row per trip with vehicles and people resolved to names. */
export function exportCsv(ds: Dataset): string {
  const people = new Map(ds.people.map((p) => [p.id, p.name]))
  const units = new Map(ds.vehicleUnits.map((u) => [u.id, u]))
  const types = new Map(ds.vehicleTypes.map((t) => [t.id, t]))
  const header = [
    'date', 'mode', 'subtype', 'city', 'line', 'company', 'driver', 'from', 'to', 'departure', 'arrival',
    'duration', 'distance_km', 'manufacturer', 'model', 'body_type', 'licence', 'carriage', 'seat_color', 'line_type', 'number', 'actual_departure', 'actual_arrival', 'actual_duration', 'delay_min',
    'companions', 'notes',
  ]
  const rows = ds.trips
    .filter((t) => !t.deleted)
    .sort((a, b) => a.date.localeCompare(b.date) || a.departureTime.localeCompare(b.departureTime))
    .map((t) => {
      const unit = t.vehicleUnitId ? units.get(t.vehicleUnitId) : undefined
      const type = unit ? types.get(unit.vehicleTypeId) : undefined
      const car = t.mode === 'car'
      const city = t.mode === 'city'
      const long = t.mode === 'long'
      return [
        t.date,
        t.mode,
        car ? t.carType : city ? t.transitType : t.longType,
        car ? t.start.city : long ? '' : t.city,
        city ? t.line : long ? t.lineName : '',
        city ? '' : t.company,
        car && t.driverId ? people.get(t.driverId) : '',
        car ? addressText(t.start) : t.from,
        car ? addressText(t.end) : t.to,
        t.departureTime,
        t.arrivalTime,
        formatDuration(t.durationMin),
        city ? '' : t.distanceKm,
        type?.manufacturer,
        type?.model,
        type?.bodyType,
        unit?.licence,
        city ? t.carriage : '',
        city ? t.seatColor : '',
        long ? t.lineType : '',
        long ? t.number : '',
        long ? t.actualDeparture : '',
        long ? t.actualArrival : '',
        long ? formatDuration(t.actualDurationMin) : '',
        long ? t.delayMin : '',
        t.companionIds.map((id) => people.get(id)).join(', '),
        t.notes,
      ].map(csvCell).join(',')
    })
  return [header.join(','), ...rows].join('\n') + '\n'
}

/** One row per flight; times are local at their airport, durations and delays in minutes as h:mm / signed minutes. */
export function exportFlightsCsv(ds: Dataset): string {
  const people = new Map(ds.people.map((p) => [p.id, p.name]))
  const units = new Map(ds.vehicleUnits.map((u) => [u.id, u]))
  const types = new Map(ds.vehicleTypes.map((t) => [t.id, t]))
  const header = [
    'date', 'from', 'to', 'from_country', 'to_country', 'airline', 'flight_number',
    'scheduled_departure', 'scheduled_arrival', 'pushback', 'takeoff', 'landing', 'blocks_on',
    'scheduled_duration', 'actual_duration', 'flight_time', 'departure_delay_min', 'arrival_delay_min', 'distance_km',
    'manufacturer', 'model', 'registration', 'class', 'seat_type', 'seat', 'companions', 'notes',
  ]
  const rows = ds.flights
    .filter((f) => !f.deleted)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.utc.schedDep ?? 0) - (b.utc.schedDep ?? 0))
    .map((f) => {
      const unit = f.vehicleUnitId ? units.get(f.vehicleUnitId) : undefined
      const type = unit ? types.get(unit.vehicleTypeId) : undefined
      return [
        f.date, f.from, f.to, f.fromCountry, f.toCountry, f.airline, f.flightNumber,
        f.times.schedDep, f.times.schedArr, f.times.pushback, f.times.takeoff, f.times.landing, f.times.blocksOn,
        formatDuration(f.schedDurationMin), formatDuration(f.actualDurationMin), formatDuration(f.flightTimeMin),
        f.depDelayMin, f.arrDelayMin, f.distanceKm,
        type?.manufacturer, type?.model, unit?.licence,
        f.travelClass ? FLIGHT_CLASS_LABEL[f.travelClass] : '', f.seatType, f.seat,
        f.companionIds.map((id) => people.get(id)).join(', '), f.notes,
      ].map(csvCell).join(',')
    })
  return [header.join(','), ...rows].join('\n') + '\n'
}

/** Downloads in the browser; on Android writes to the cache and opens the share sheet. */
export async function saveFile(name: string, text: string, mime: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 })
    await Share.share({ title: name, url: uri })
    return
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
