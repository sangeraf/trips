import { useEffect, useMemo, useState } from 'react'
import type { CustomAirport } from '../db/types'
import { AirportIndex, loadAirports, type Airport } from './airports'

/** The airport index once the built-in list has loaded, with the user's own airports first. */
export function useAirportIndex(custom: CustomAirport[]): AirportIndex | null {
  const [list, setList] = useState<Airport[] | null>(null)
  useEffect(() => {
    let live = true
    void loadAirports().then((a) => live && setList(a))
    return () => {
      live = false
    }
  }, [])
  return useMemo(() => (list ? new AirportIndex(list, custom) : null), [list, custom])
}
