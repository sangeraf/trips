import type { CustomAirport } from '../db/types'
import { normalize } from './text'

export interface Airport {
  code: string
  icao: string
  name: string
  city: string
  country: string
  lat: number | null
  lon: number | null
  tz: string
  custom?: boolean
}

type Row = [string, string, string, string, string, number, number, string]

let builtIn: Airport[] | null = null
let loading: Promise<Airport[]> | null = null

/** The built-in airport list is a separate chunk, loaded on first use and cached offline. */
export function loadAirports(): Promise<Airport[]> {
  loading ??= import('../data/airports.json').then((m) => {
    builtIn = (m.default as unknown as Row[]).map(([code, icao, name, city, country, lat, lon, tz]) => ({ code, icao, name, city, country, lat, lon, tz }))
    return builtIn
  })
  return loading
}

export const builtInAirports = () => builtIn

export class AirportIndex {
  private byCode = new Map<string, Airport>()
  private list: { a: Airport; hay: string }[] = []

  constructor(airports: Airport[], custom: CustomAirport[]) {
    const all = [
      ...custom.filter((c) => !c.deleted && c.code).map((c): Airport => ({ ...c, code: c.code.toUpperCase(), icao: '', custom: true })),
      ...airports,
    ]
    for (const a of all) {
      if (this.byCode.has(a.code)) continue
      this.byCode.set(a.code, a)
      this.list.push({ a, hay: normalize(`${a.code} ${a.icao} ${a.city} ${a.name}`) })
    }
    for (const a of all) if (a.icao && !this.byCode.has(a.icao)) this.byCode.set(a.icao, a)
  }

  get(code: string): Airport | undefined {
    return this.byCode.get(code.trim().toUpperCase())
  }

  /** Exact code first, then city / name word matches; `used` (code → count) ranks familiar airports higher. */
  search(query: string, used: Map<string, number>, limit = 8): Airport[] {
    const q = normalize(query)
    if (!q) return [...used.entries()].sort((x, y) => y[1] - x[1]).map(([c]) => this.get(c)).filter((a): a is Airport => !!a).slice(0, limit)
    const scored: { a: Airport; s: number }[] = []
    for (const { a, hay } of this.list) {
      let s = 0
      if (normalize(a.code) === q || normalize(a.icao) === q) s = 100
      else if (normalize(a.code).startsWith(q)) s = 50
      else if (hay.split(' ').some((w) => w.startsWith(q))) s = 20
      else if (hay.includes(q)) s = 5
      if (!s) continue
      scored.push({ a, s: s + Math.min(used.get(a.code) ?? 0, 20) })
    }
    return scored.sort((x, y) => y.s - x.s || x.a.code.localeCompare(y.a.code)).slice(0, limit).map((x) => x.a)
  }
}
