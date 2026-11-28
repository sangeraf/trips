import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useFormat } from '../i18n'
import type { AirportIndex, Airport } from '../lib/airports'
import type { Option } from '../lib/suggest'
import { Autocomplete } from './Autocomplete'

/** Code field that searches airports by code, city or name; the chosen code is the value. */
export function AirportInput({
  value,
  onChange,
  index,
  used,
  onAdd,
}: {
  value: string
  onChange: (code: string, airport: Airport | undefined) => void
  index: AirportIndex | null
  used: Map<string, number>
  onAdd: (code: string) => void
}) {
  const { t } = useTranslation()
  const f = useFormat()
  const search = useMemo(
    () => (q: string): Option<Airport>[] =>
      (index?.search(q, used) ?? []).map((a) => ({
        value: a.code,
        label: [a.city, a.name].filter(Boolean).join(' · '),
        hint: a.country,
        count: used.get(a.code) ?? 0,
        data: a,
      })),
    [index, used],
  )
  const airport = index?.get(value)
  return (
    <div>
      <Autocomplete
        value={value}
        onChange={(v) => onChange(v.toUpperCase(), index?.get(v))}
        options={[]}
        search={search}
        autoCapitalize="characters"
        onPick={(o) => o.data && onChange(o.data.code, o.data)}
        extra={(q) =>
          index && /^[a-z0-9]{3,4}$/i.test(q.trim()) && !index.get(q)
            ? { label: t('flight.addAirport', { code: q.trim().toUpperCase() }), onPick: () => onAdd(q.trim().toUpperCase()) }
            : null
        }
      />
      <p className="mt-1 break-words text-xs text-slate-500">
        {!index
          ? t('flight.loading')
          : airport
            ? [airport.name, airport.city, f.country(airport.country)].filter(Boolean).join(' · ')
            : value.trim()
              ? t('flight.unknownAirport')
              : ''}
      </p>
    </div>
  )
}
