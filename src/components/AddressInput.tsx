import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Address, Place } from '../db/types'
import { countryFromText, useCountries, useFormat } from '../i18n'
import { addressOf, addressText, fieldValues, matchAddresses, matchPlaces, type AddressField, type UsedAddress } from '../lib/address'
import type { Option } from '../lib/suggest'
import type { FieldDefault } from '../lib/useFieldButton'
import { useSettings } from '../store/settings'
import { Autocomplete } from './Autocomplete'
import { Field } from './ui'

type Hit = { address?: Address; place?: Place }

interface Props {
  label: ReactNode
  /** The own address, or a linked place's. */
  value: Address
  /** `value` with the defaults in use filled in; what the earlier fields are matched against. */
  shown?: Address
  place?: Place
  /** `place` is set when a saved place was picked; typing passes null, unlinking. */
  onChange: (a: Address, place: Place | null) => void
  /** Earlier addresses of car trips and saved places, for the ZIP and address fields. */
  used: UsedAddress[]
  /** Earlier addresses of car trips only, for the city field. */
  cities: UsedAddress[]
  /** Saved places offered by name in the address field. */
  places?: Place[]
  country?: FieldDefault | null
  city?: FieldDefault | null
}

/** Country, city, ZIP and address, filled in that order; each suggests only what fits the fields before it. */
export function AddressInput({ label, value, shown = value, place, onChange, used, cities, places, country, city }: Props) {
  const { t } = useTranslation()
  const f = useFormat()
  const countries = useCountries()
  const home = useSettings((s) => s.defaultCountry)
  const countryOptions = useMemo(() => countries.map((c) => ({ value: c.name, count: 0, hint: '' })), [countries])
  const countryText = /^[A-Z]{2}$/.test(value.country) ? f.country(value.country) : value.country

  const setField = (k: AddressField, v: string) => onChange({ ...value, [k]: k === 'country' ? countryFromText(v, countries) : v }, null)
  const values = (k: 'city' | 'zip') => (q: string): Option<Hit>[] => fieldValues(k === 'city' ? cities : used, { ...shown, [k]: q }, k)
  const streets = (q: string): Option<Hit>[] => {
    const named = places ? matchPlaces(places, q).map((p) => ({ value: p.name, label: addressText(p, f.country, home), count: 0, hint: '📍', data: { place: p } })) : []
    const earlier = matchAddresses(used, { ...shown, street: q })
      .slice(0, 8)
      .map((u) => ({ value: u.address.street, label: addressText(u.address, f.country, home), count: u.count, data: { address: u.address } }))
    return [...named, ...earlier]
  }
  const pick = (o: Option<Hit>) => {
    if (o.data?.place) onChange(addressOf(o.data.place), o.data.place)
    else if (o.data?.address) onChange(addressOf(o.data.address), null)
  }

  return (
    <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <legend className="px-1 text-sm font-semibold text-slate-600 dark:text-slate-300">
        {label}
        {place && <span className="ml-1 font-normal text-teal-700 dark:text-teal-400">· 📍 {place.name}</span>}
      </legend>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('field.country')}>
          <Autocomplete value={countryText} onChange={(v) => setField('country', v)} options={countryOptions} dflt={country} autoCapitalize="sentences" />
        </Field>
        <Field label={t('field.city')}>
          <Autocomplete<Hit> value={value.city} onChange={(v) => setField('city', v)} options={[]} search={values('city')} dflt={city} autoCapitalize="sentences" />
        </Field>
      </div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,5fr)] gap-2">
        <Field label={t('field.zip')}>
          <Autocomplete<Hit> value={value.zip} onChange={(v) => setField('zip', v)} options={[]} search={values('zip')} />
        </Field>
        <Field label={t('field.street')}>
          <Autocomplete<Hit> value={value.street} onChange={(v) => setField('street', v)} options={[]} search={streets} onPick={pick} autoCapitalize="sentences" />
        </Field>
      </div>
    </fieldset>
  )
}
