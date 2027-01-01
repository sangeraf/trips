import type { Category } from '../db/types'
import { avgMin, type Agg } from '../lib/stats'
import { formatDuration } from '../lib/duration'
import i18n from 'i18next'
import { useMemo } from 'react'
import { initReactI18next, useTranslation } from 'react-i18next'
import { BUS_BODY_TYPES, SEAT_COLORS, type Mode, type Trip } from '../db/types'
import { clean, normalize } from '../lib/text'
import { COUNTRY_CODES } from '../data/continents'
import { useSettings } from '../store/settings'
import en from './en'
import hu from './hu'

const resources = { en: { translation: en }, hu: { translation: hu } }

void i18n.use(initReactI18next).init({
  resources,
  lng: useSettings.getState().lang,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
})

const applyLang = (lang: string) => {
  if (i18n.language !== lang) void i18n.changeLanguage(lang)
  if (typeof document !== 'undefined') document.documentElement.lang = lang
}
applyLang(useSettings.getState().lang)
useSettings.subscribe((s) => applyLang(s.lang))

export default i18n

/** Built-in body types are stored as keys so they show translated; custom ones are kept as typed. */
export function bodyTypeLabel(stored: string): string {
  return BUS_BODY_TYPES.includes(stored) ? i18n.t(`bodyType.${stored}`) : stored
}

export function bodyTypeFromText(text: string): string {
  const n = normalize(text)
  const builtIn = BUS_BODY_TYPES.find(
    (k) => n === k || n === normalize(en.bodyType[k as keyof typeof en.bodyType]) || n === normalize(hu.bodyType[k as keyof typeof hu.bodyType]),
  )
  return builtIn ?? clean(text)
}

/** HÉV seat colours: built-in keys show translated, custom values as typed. */
export function seatColorLabel(stored: string, tr: (key: string) => string = (k) => i18n.t(k)): string {
  return SEAT_COLORS.includes(stored) ? tr(`seatColor.${stored}`) : stored
}

export function seatColorFromText(text: string): string {
  const n = normalize(text)
  const builtIn = SEAT_COLORS.find(
    (k) => n === k || n === normalize(en.seatColor[k as keyof typeof en.seatColor]) || n === normalize(hu.seatColor[k as keyof typeof hu.seatColor]),
  )
  return builtIn ?? clean(text)
}

/** Numeric HÉV carriages read as "2. kocsi" / "Carriage 2"; custom values as typed. */
/** A car trip's car type, or a transit trip's category. */
export function subtypeLabel(mode: Mode, sub: string, cats: Map<string, Category>): string {
  return mode === 'car' ? i18n.t(`carType.${sub}`) : categoryLabel(cats.get(sub))
}

/** A category's own name, else the built-in one's in the app's language. */
export function categoryLabel(c: Pick<Category, 'id' | 'name'> | undefined, tr: (key: string) => string = (k) => i18n.t(k)): string {
  if (!c) return tr('category.unknown')
  return c.name || tr(`category.${c.id}`)
}

/** A line as shown in rankings: "Villamos 4 · Budapest", "IC 560 · MÁV". */
export function lineLabel(t: Trip, cats: Map<string, Category>, tr: (key: string) => string = (k) => i18n.t(k)): string {
  if (t.mode !== 'transit') return ''
  const where = [t.city, t.company].filter(Boolean).join(', ')
  return `${categoryLabel(cats.get(t.categoryId), tr)} ${t.line}${where ? ` · ${where}` : ''}`
}

export function carriageLabel(stored: string, tr: (key: string, o: { n: string }) => string = (k, o) => i18n.t(k, o)): string {
  return /^\d+$/.test(stored) ? tr('carriageN', { n: stored }) : stored
}

/** "2", "2. kocsi", "Carriage 2" → "2"; anything else is kept as typed. */
export function carriageFromText(text: string): string {
  const m = normalize(text).match(/^(?:carriage|kocsi)?\s*(\d+)\.?\s*(?:kocsi)?$/)
  return m ? String(Number(m[1])) : clean(text)
}

export function useFormat() {
  const { t, i18n: inst } = useTranslation()
  const locale = inst.language === 'hu' ? 'hu-HU' : 'en-GB'
  return useMemo(
    () => ({
      hours(min: number) {
        const h = Math.floor(min / 60)
        const m = Math.round(min % 60)
        const hu = inst.language === 'hu'
        if (!h) return hu ? `${m} p` : `${m} min`
        return hu ? `${h} ó ${m} p` : `${h} h ${m} min`
      },
      /** "Ø 21.7 min" under an hour, "Ø 1:05" from an hour up. */
      avg: (min: number) => {
        if (min >= 60) return `Ø ${formatDuration(Math.round(min))}`
        const n = min.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        return inst.language === 'hu' ? `Ø ${n} p` : `Ø ${n} min`
      },
      /** Signed delay, e.g. "+12 min", "−3 min", "±0 min". */
      delay: (min: number) => {
        const n = Math.abs(min).toLocaleString(locale, { maximumFractionDigits: 1 })
        return `${min > 0 ? '+' : min < 0 ? '−' : '±'}${n} ${inst.language === 'hu' ? 'p' : 'min'}`
      },
      /** "3× · 1 h 5 min · Ø 21.7 min", plus distance when asked and known; lines break only after a "·". */
      agg(a: Agg, withKm = false) {
        const avg = avgMin(a)
        return [`${a.count}×`, this.hours(a.minutes), avg == null ? '' : this.avg(avg), withKm && a.km > 0 ? this.km(a.km) : '']
          .filter(Boolean)
          .map((part) => part.replace(/ /g, '\u00a0'))
          .join('\u00a0· ')
      },
      /** Only the value a list is ranked by; A–Z lists show the count. */
      rank(a: Agg, by: string) {
        if (by === 'time' || by === 'carTime' || by === 'flightTime') return this.hours(a.minutes)
        if (by === 'distance') return this.km(a.km)
        const avg = avgMin(a)
        if (by === 'avgAsc' || by === 'avgDesc') return avg == null ? '—' : this.avg(avg)
        return `${a.count}×`
      },
      km: (n: number) => `${n.toLocaleString(locale, { maximumFractionDigits: 1 })} km`,
      date: (iso: string) =>
        new Date(`${iso}T12:00:00`).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' }),
      month: (ym: string) => new Date(`${ym}-15T12:00:00`).toLocaleDateString(locale, { month: 'short' }),
      /** Short weekday name, 0 = Monday. */
      weekday: (i: number) => new Date(2024, 0, 1 + i, 12).toLocaleDateString(locale, { weekday: 'short' }),
      /** Localized country name from an ISO code, e.g. "HU" → "Magyarország". */
      country: (code: string) => {
        try {
          return (code && new Intl.DisplayNames([locale], { type: 'region' }).of(code.toUpperCase())) || code
        } catch {
          return code
        }
      },
      /** Three significant digits, e.g. 0,000302 or 12,3. */
      sig3: (n: number) => n.toLocaleString(locale, { minimumSignificantDigits: 3, maximumSignificantDigits: 3 }),
      dateTime: (ms: number) => new Date(ms).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }),
      t,
    }),
    [locale, inst.language, t],
  )
}

/** Every country, by name in the current language. */
export function useCountries() {
  const f = useFormat()
  return useMemo(
    () => COUNTRY_CODES.map((code) => ({ code, name: f.country(code) })).sort((a, b) => a.name.localeCompare(b.name)),
    [f],
  )
}

/** The ISO code of a typed country name, else the text itself. */
export function countryFromText(text: string, countries: { code: string; name: string }[]): string {
  const n = normalize(text)
  return countries.find((c) => normalize(c.name) === n)?.code ?? text
}
