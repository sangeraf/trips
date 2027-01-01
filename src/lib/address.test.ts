import { describe, expect, it } from 'vitest'
import type { Place } from '../db/types'
import { addressShort, addressText, carEnd, fieldValues, matchAddresses, matchPlaces, usedAddresses } from './address'

const a = (zip: string, city: string, street: string, country = 'HU') => ({ country, zip, city, street })

describe('address suggestions', () => {
  const used = usedAddresses([a('1117', 'Budapest', 'Bartók Béla út 12'), a('1117', 'Budapest', 'Irinyi József utca 4'), a('6720', 'Szeged', 'Bartók tér 1'), a('1117', 'budapest', 'bartók béla út 12')])

  it('merges the same address and ranks by use', () => {
    expect(used).toHaveLength(3)
    expect(used[0]).toMatchObject({ count: 2, address: { street: 'Bartók Béla út 12' } })
  })

  it('matches everything typed so far', () => {
    expect(matchAddresses(used, a('1117', '', 'B')).map((u) => u.address.street)).toEqual(['Bartók Béla út 12'])
    expect(matchAddresses(used, a('', '', 'bart')).map((u) => u.address.city)).toEqual(['Budapest', 'Szeged'])
    expect(matchAddresses(used, a('', '', 'jozsef'))).toHaveLength(1)
  })

  it('suggests only what fits the fields before: country, city, ZIP, address', () => {
    const more = usedAddresses([...used.map((u) => u.address), a('1011', 'Budapest', 'Fő utca 1'), a('8000', 'Graz', 'Hauptplatz 1', 'AT')])
    expect(fieldValues(more, a('', '', ''), 'city').map((v) => v.value)).toEqual(['Budapest', 'Szeged'])
    expect(fieldValues(more, a('', '', '', 'AT'), 'city').map((v) => v.value)).toEqual(['Graz'])
    // A later field doesn't narrow an earlier one.
    expect(fieldValues(more, a('', 'Budapest', 'Fő'), 'zip').map((v) => v.value)).toEqual(['1117', '1011'])
    expect(fieldValues(more, a('', 'szeg', ''), 'zip').map((v) => v.value)).toEqual(['6720'])
    expect(matchAddresses(more, a('1011', 'Budapest', ''), 'street').map((u) => u.address.street)).toEqual(['Fő utca 1'])
  })

  it('finds saved places by name', () => {
    const places = [{ id: 'h', name: 'Home', ...a('1117', 'Budapest', 'X'), createdAt: 0, updatedAt: 0 }, { id: 'w', name: 'Work', ...a('', '', ''), createdAt: 0, updatedAt: 0, deleted: true }] as Place[]
    expect(matchPlaces(places, 'ho').map((p) => p.id)).toEqual(['h'])
    expect(matchPlaces(places, 'wo')).toEqual([])
    expect(matchPlaces(places, '')).toEqual([])
  })
})

describe('address labels', () => {
  it('leaves out the home country and city', () => {
    expect(addressText(a('1117', 'Budapest', 'Bartók Béla út 12'), (c) => c, 'HU')).toBe('1117 Budapest, Bartók Béla út 12')
    expect(addressText(a('', 'Wien', 'Ring 1', 'AT'), (c) => `<${c}>`, 'HU')).toBe('Wien, Ring 1, <AT>')
    expect(addressShort(a('1117', 'Budapest', 'Bartók Béla út 12'), (c) => c, 'budapest', 'HU')).toBe('Bartók Béla út 12')
    expect(addressShort(a('1117', 'Budapest', ''), (c) => c, 'Budapest', 'HU')).toBe('Budapest')
  })

  it('uses a linked place, and a deleted one\'s last address', () => {
    const home = { id: 'h', name: 'Home', ...a('1', 'New', 'New st'), createdAt: 0, updatedAt: 0 }
    const trip = { start: a('1', 'Old', 'Old st'), end: a('', '', ''), startPlaceId: 'h', endPlaceId: null }
    expect(carEnd(trip, 'start', new Map([['h', home]])).address.city).toBe('New')
    expect(carEnd(trip, 'start', new Map([['h', { ...home, deleted: true }]]))).toMatchObject({ place: undefined, address: { city: 'New' } })
    expect(carEnd(trip, 'start', new Map()).address.city).toBe('Old')
  })
})
