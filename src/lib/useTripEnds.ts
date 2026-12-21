import { useMemo } from 'react'
import type { Dataset, Trip } from '../db/types'
import { useFormat } from '../i18n'
import { useSettings } from '../store/settings'
import { addressShort, carEnd } from './address'

/** Start and end labels of a trip: a car trip shows its saved places' names, else short addresses. */
export function useTripEnds(ds: Pick<Dataset, 'places'>) {
  const f = useFormat()
  const defaultCity = useSettings((s) => s.defaultCity)
  const defaultCountry = useSettings((s) => s.defaultCountry)
  const places = useMemo(() => new Map(ds.places.map((p) => [p.id, p])), [ds.places])
  return useMemo(
    () =>
      (tr: Trip): [string, string] => {
        if (tr.mode !== 'car') return [tr.from, tr.to]
        const label = (side: 'start' | 'end') => {
          const e = carEnd(tr, side, places)
          return e.place ? e.place.name : addressShort(e.address, f.country, defaultCity, defaultCountry)
        }
        return [label('start'), label('end')]
      },
    [places, f, defaultCity, defaultCountry],
  )
}
