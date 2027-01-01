import type { Address, CarTrip, Place } from '../db/types'
import { clean, normalize } from './text'

export const ADDRESS_FIELDS = ['country', 'zip', 'city', 'street'] as const
export type AddressField = (typeof ADDRESS_FIELDS)[number]

export const emptyAddress = (): Address => ({ country: '', zip: '', city: '', street: '' })

export const addressOf = (a: Address): Address => ({ country: a.country, zip: a.zip, city: a.city, street: a.street })

export const cleanAddress = (a: Address): Address => ({
  country: /^[a-z]{2}$/i.test(a.country.trim()) ? a.country.trim().toUpperCase() : clean(a.country),
  zip: clean(a.zip),
  city: clean(a.city),
  street: clean(a.street),
})

/** Enough to look up: a ZIP, city or street. */
export const hasAddress = (a: Address) => !!(a.zip.trim() || a.city.trim() || a.street.trim())

const addressKey = (a: Address) => ADDRESS_FIELDS.map((k) => normalize(a[k])).join('|')

/** "1117 Budapest, Bartók Béla út 12"; the country is added when it isn't `home`. */
export function addressText(a: Address, countryName: (code: string) => string = (c) => c, home = ''): string {
  const parts = [[a.zip, a.city].map((s) => s.trim()).filter(Boolean).join(' '), a.street.trim()]
  if (a.country && a.country.toUpperCase() !== home.toUpperCase()) parts.push(countryName(a.country))
  return parts.filter(Boolean).join(', ')
}

/** Short form for lists: street, then the city unless it is `homeCity`, then the country unless it is `homeCountry`. */
export function addressShort(a: Address, countryName: (code: string) => string, homeCity: string, homeCountry: string): string {
  const city = a.city.trim() && normalize(a.city) !== normalize(homeCity) ? a.city.trim() : ''
  const country = a.country && a.country.toUpperCase() !== homeCountry.toUpperCase() ? countryName(a.country) : ''
  return [a.street.trim(), city, country].filter(Boolean).join(', ') || a.city.trim() || a.zip.trim()
}

/** One end of a car trip: its linked place while that exists, then the deleted place's last address, else its own address. */
export function carEnd(t: Pick<CarTrip, 'start' | 'end' | 'startPlaceId' | 'endPlaceId'>, side: 'start' | 'end', places: Map<string, Place>) {
  const id = side === 'start' ? t.startPlaceId : t.endPlaceId
  const place = id ? places.get(id) : undefined
  if (!place) return { place: undefined, address: t[side] }
  return { place: place.deleted ? undefined : place, address: addressOf(place) }
}

export interface UsedAddress {
  address: Address
  count: number
}

/** Addresses of earlier car trips and saved places, most used first. */
export function usedAddresses(ends: Address[]): UsedAddress[] {
  const m = new Map<string, UsedAddress>()
  for (const a of ends) {
    if (!hasAddress(a)) continue
    const k = addressKey(a)
    const cur = m.get(k)
    if (cur) cur.count++
    else m.set(k, { address: addressOf(a), count: 1 })
  }
  return [...m.values()].sort((x, y) => y.count - x.count)
}

const fits = (value: string, typed: string) => {
  const q = normalize(typed)
  if (!q) return true
  const v = normalize(value)
  return v.startsWith(q) || v.split(' ').some((w) => w.startsWith(q))
}

/** The order the fields are filled in; each one suggests only what fits every field before it. */
export const FILL_ORDER: AddressField[] = ['country', 'city', 'zip', 'street']

/** Used addresses fitting `typed` in `field` and in every field before it. */
export function matchAddresses(list: UsedAddress[], typed: Address, field: AddressField = 'street'): UsedAddress[] {
  const keys = FILL_ORDER.slice(0, FILL_ORDER.indexOf(field) + 1)
  return list.filter((u) =>
    keys.every((k) => (k === 'country' ? !typed.country.trim() || normalize(u.address.country) === normalize(typed.country) : fits(u.address[k], typed[k]))),
  )
}

/** The distinct values of one field among the matching addresses, most used first. */
export function fieldValues(list: UsedAddress[], typed: Address, field: AddressField, limit = 8): { value: string; count: number }[] {
  const m = new Map<string, { value: string; count: number }>()
  for (const u of matchAddresses(list, typed, field)) {
    const v = u.address[field].trim()
    if (!v) continue
    const cur = m.get(normalize(v))
    if (cur) cur.count += u.count
    else m.set(normalize(v), { value: v, count: u.count })
  }
  return [...m.values()].sort((a, b) => b.count - a.count).slice(0, limit)
}

/** Saved places whose name matches. */
export function matchPlaces(places: Place[], typed: string): Place[] {
  if (!normalize(typed)) return []
  return places.filter((p) => !p.deleted && fits(p.name, typed))
}

/** Street and city, for statistics keys and exports. */
export const addressPlain = (a: Address) => [a.street.trim(), a.city.trim()].filter(Boolean).join(', ') || a.zip.trim()
