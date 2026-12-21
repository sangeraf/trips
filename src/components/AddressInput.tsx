import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Address, Place } from '../db/types'
import { countryFromText, useCountries, useFormat } from '../i18n'
import { addressOf, addressText, matchAddresses, matchPlaces, type AddressField, type UsedAddress } from '../lib/address'
import type { Option } from '../lib/suggest'
import type { FieldDefault } from '../lib/useFieldButton'
import { useSettings } from '../store/settings'
import { Autocomplete } from './Autocomplete'
import { Field } from './ui'

type Hit = { address?: Address; place?: Place }

interface Props {
  label: ReactNode
  /** The shown address: a linked place's, else the own one (its country without the default). */
  value: Address
  place?: Place
  /** `place` is set when a saved place was picked; typing passes null, unlinking. */
  onChange: (a: Address, place: Place | null) => void
  used: UsedAddress[]
  /** Saved places offered by name in the address field. */
  places?: Place[]
  country?: FieldDefault | null
}

/** Country, ZIP, city and street, each suggesting earlier addresses that match everything typed so far. */
export function AddressInput({ label, value, place, onChange, used, places, country }: Props) {
  const { t } = useTranslation()
  const f = useFormat()
  const countries = useCountries()
  const home = useSettings((s) => s.defaultCountry)
  const countryOptions = useMemo(() => countries.map((c) => ({ value: c.name, count: 0, hint: '' })), [countries])
  const countryText = /^[A-Z]{2}$/.test(value.country) ? f.country(value.country) : value.country

  const setField = (k: AddressField, v: string) => onChange({ ...value, [k]: k === 'country' ? countryFromText(v, countries) : v }, null)
  const search =
    (k: AddressField) =>
    (q: string): Option<Hit>[] => {
      const named =
        k === 'street' && places
          ? matchPlaces(places, q).map((p) => ({ value: p.name, label: addressText(p, f.country, home), count: 0, hint: '📍', data: { place: p } }))
          : []
      const earlier = matchAddresses(used, { ...value, [k]: q }).map((u) => ({
        value: addressText(u.address, f.country, home),
        count: u.count,
        data: { address: u.address },
      }))
      return [...named, ...earlier]
    }
  const pick = (o: Option<Hit>) => {
    if (o.data?.place) onChange(addressOf(o.data.place), o.data.place)
    else if (o.data?.address) onChange(addressOf(o.data.address), null)
  }
  const auto = (k: AddressField) => (
    <Autocomplete<Hit> value={value[k]} onChange={(v) => setField(k, v)} options={[]} search={search(k)} onPick={pick} autoCapitalize="sentences" />
  )

  return (
    <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <legend className="px-1 text-sm font-semibold text-slate-600 dark:text-slate-300">
        {label}
        {place && <span className="ml-1 font-normal text-teal-700 dark:text-teal-400">· 📍 {place.name}</span>}
      </legend>
      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
        <Field label={t('field.country')}>
          <Autocomplete value={countryText} onChange={(v) => setField('country', v)} options={countryOptions} dflt={country} autoCapitalize="sentences" />
        </Field>
        <Field label={t('field.zip')}>{auto('zip')}</Field>
      </div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
        <Field label={t('field.city')}>{auto('city')}</Field>
        <Field label={t('field.street')}>{auto('street')}</Field>
      </div>
    </fieldset>
  )
}
