import type { Address } from '../db/types'
import { addressText } from './address'

const NOMINATIM = 'https://nominatim.openstreetmap.org/search'
const OSRM = 'https://router.project-osrm.org/route/v1/driving'

const coords = new Map<string, [number, number]>()
let lastLookup = 0

/** Nominatim allows one request per second. */
async function throttle() {
  const wait = lastLookup + 1100 - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastLookup = Date.now()
}

async function search(params: URLSearchParams): Promise<[number, number] | null> {
  await throttle()
  const res = await fetch(`${NOMINATIM}?${params}`, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`Nominatim ${res.status}`)
  const j = (await res.json()) as { lat: string; lon: string }[]
  return j.length ? [Number(j[0].lat), Number(j[0].lon)] : null
}

/** Latitude and longitude of an address, via OpenStreetMap's Nominatim. */
export async function geocode(a: Address): Promise<[number, number]> {
  const key = JSON.stringify(a)
  const hit = coords.get(key)
  if (hit) return hit
  const country = a.country.trim()
  const code = /^[a-z]{2}$/i.test(country)
  const base = { format: 'jsonv2', limit: '1', ...(code ? { countrycodes: country.toLowerCase() } : {}) }
  const structured = new URLSearchParams(base)
  if (country && !code) structured.set('country', country)
  if (a.street.trim()) structured.set('street', a.street.trim())
  if (a.city.trim()) structured.set('city', a.city.trim())
  if (a.zip.trim()) structured.set('postalcode', a.zip.trim())
  const found = (await search(structured)) ?? (await search(new URLSearchParams({ ...base, q: addressText(a) })))
  if (!found) throw new Error('Address not found')
  coords.set(key, found)
  return found
}

/** Driving distance between two addresses in km, one decimal, via Nominatim and the OSRM demo server. */
export async function drivingKm(a: Address, b: Address): Promise<number> {
  if (!navigator.onLine) throw new Error('offline')
  const p = await geocode(a)
  const q = await geocode(b)
  const res = await fetch(`${OSRM}/${p[1]},${p[0]};${q[1]},${q[0]}?overview=false`)
  if (!res.ok) throw new Error(`OSRM ${res.status}`)
  const j = (await res.json()) as { code: string; routes?: { distance: number }[] }
  if (j.code !== 'Ok' || !j.routes?.length) throw new Error(`OSRM ${j.code}`)
  return Math.round(j.routes[0].distance / 100) / 10
}
