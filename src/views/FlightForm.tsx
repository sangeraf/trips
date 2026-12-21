import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AirportInput } from '../components/AirportInput'
import { Autocomplete } from '../components/Autocomplete'
import { PeopleSelect } from '../components/PeopleSelect'
import { TimeInput } from '../components/TimeInput'
import { btnCls, btnDangerCls, btnGhostCls, Field, inputCls, Segmented } from '../components/ui'
import { COUNTRY_CODES } from '../data/continents'
import { deleteFlight, saveCustomAirport, saveFlight, type FlightDraft } from '../db/repo'
import { DEP_SIDE, DURATION_FIELD, FLIGHT_CLASSES, FLIGHT_CLASS_LABEL, SEAT_TYPES, type Dataset, type FlightDuration, type FlightTime } from '../db/types'
import { useFormat } from '../i18n'
import type { Airport } from '../lib/airports'
import { formatDuration, parseDuration, parseTime } from '../lib/duration'
import { deriveFlight, greatCircleKm, resolveTimes } from '../lib/flights'
import { peopleStats } from '../lib/stats'
import { countValues } from '../lib/suggest'
import { normalize } from '../lib/text'
import { addDays, formatOffset, isValidTz, localToUtc, tzOffsetMin } from '../lib/tz'
import { useAirportIndex } from '../lib/useAirportIndex'
import { useNoAutofocus } from '../lib/useNoAutofocus'
import { unitUsage, vehicleOptions } from '../lib/vehicleOptions'

interface Props {
  initial: FlightDraft
  ds: Dataset
  onClose: () => void
  onCopy: (d: FlightDraft) => void
}

type Side = 'from' | 'to'

const TIME_ZONES: string[] = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone')
  } catch {
    return []
  }
})()

function NewAirport({
  code,
  builtIn,
  onSaved,
  onCancel,
}: {
  code: string
  /** True when the built-in list already has this code, which a custom airport must not shadow. */
  builtIn: (code: string) => boolean
  onSaved: (a: Airport) => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const f = useFormat()
  const [a, setA] = useState({ code, name: '', city: '', country: '', tz: '', lat: '', lon: '' })
  const countries = useMemo(() => COUNTRY_CODES.map((c) => ({ c, name: f.country(c) })).sort((x, y) => x.name.localeCompare(y.name)), [f])
  const num = (s: string) => {
    const n = Number(s.trim().replace(',', '.'))
    return s.trim() === '' || Number.isNaN(n) ? null : n
  }
  const taken = builtIn(a.code)
  const ok = a.code.trim() && !taken && a.name.trim() && a.country && isValidTz(a.tz)
  const save = async () => {
    const rec = await saveCustomAirport({ code: a.code, name: a.name, city: a.city, country: a.country, tz: a.tz, lat: num(a.lat), lon: num(a.lon) })
    onSaved({ ...rec, icao: '', custom: true })
  }
  return (
    <div className="space-y-2 rounded-xl border border-teal-600 p-3">
      <h3 className="text-sm font-semibold">{t('flight.newAirport')}</h3>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('flight.code')}>
          <input
            className={`${inputCls} ${taken ? '!border-red-500' : ''}`}
            autoCapitalize="characters"
            value={a.code}
            onChange={(e) => setA({ ...a, code: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field label={t('flight.city')}>
          <input className={inputCls} autoCapitalize="sentences" value={a.city} onChange={(e) => setA({ ...a, city: e.target.value })} />
        </Field>
      </div>
      <Field label={t('flight.airportName')}>
        <input className={inputCls} autoCapitalize="sentences" value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('flight.country')}>
          <select className={inputCls} value={a.country} onChange={(e) => setA({ ...a, country: e.target.value })}>
            <option value="" />
            {countries.map(({ c, name }) => (
              <option key={c} value={c}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('flight.tz')}>
          <input
            className={`${inputCls} ${a.tz && !isValidTz(a.tz) ? '!border-red-500' : ''}`}
            list="time-zones"
            autoCapitalize="off"
            placeholder="Europe/Budapest"
            value={a.tz}
            onChange={(e) => setA({ ...a, tz: e.target.value.trim() })}
          />
          <datalist id="time-zones">
            {TIME_ZONES.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </Field>
        <Field label={t('flight.lat')}>
          <input className={inputCls} inputMode="decimal" value={a.lat} onChange={(e) => setA({ ...a, lat: e.target.value })} />
        </Field>
        <Field label={t('flight.lon')}>
          <input className={inputCls} inputMode="decimal" value={a.lon} onChange={(e) => setA({ ...a, lon: e.target.value })} />
        </Field>
      </div>
      <div className="flex gap-2">
        <button type="button" className={btnCls} disabled={!ok} onClick={() => void save()}>
          {t('common.save')}
        </button>
        <button type="button" className={btnGhostCls} onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  )
}

export function FlightForm({ initial, ds, onClose, onCopy }: Props) {
  const { t } = useTranslation()
  const f = useFormat()
  const [d, setD] = useState<FlightDraft>(initial)
  const [distText, setDistText] = useState(initial.distanceManual && initial.distanceKm != null ? String(initial.distanceKm) : '')
  const [adding, setAdding] = useState<{ side: Side; code: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof FlightDraft>(k: K, v: FlightDraft[K]) => setD((s) => ({ ...s, [k]: v }))
  const setTime = (k: FlightTime, v: string) => setD((s) => ({ ...s, times: { ...s.times, [k]: v } }))
  useNoAutofocus()

  const index = useAirportIndex(ds.airports)
  const flights = useMemo(() => ds.flights.filter((x) => !x.deleted), [ds.flights])
  const used = useMemo(() => {
    const m = new Map<string, number>()
    for (const x of flights) for (const c of [x.from, x.to]) if (c) m.set(c, (m.get(c) ?? 0) + 1)
    return m
  }, [flights])

  const setAirport = (side: Side, code: string, a: Airport | undefined) =>
    setD((s) => ({
      ...s,
      [side]: code,
      ...(index ? { [`${side}Country`]: a?.country ?? '', [`${side}Tz`]: a?.tz ?? '' } : {}),
    }))

  // Country and time zone follow the airport list once it has loaded; the stored ones are used until then.
  const full = useMemo(() => {
    const a = index?.get(d.from)
    const b = index?.get(d.to)
    return {
      ...d,
      // A typed ICAO code is stored as the airport's IATA code so both spellings count as one airport.
      from: a?.code ?? d.from,
      to: b?.code ?? d.to,
      fromCountry: a?.country ?? d.fromCountry,
      fromTz: a?.tz ?? d.fromTz,
      toCountry: b?.country ?? d.toCountry,
      toTz: b?.tz ?? d.toTz,
    }
  }, [d, index])
  const resolved = useMemo(() => resolveTimes(full), [full])
  const derived = deriveFlight(resolved)
  const computedKm = useMemo(() => {
    const a = index?.get(d.from)
    const b = index?.get(d.to)
    return a?.lat != null && a.lon != null && b?.lat != null && b.lon != null ? greatCircleKm(a.lat, a.lon, b.lat, b.lon) : null
  }, [index, d.from, d.to])

  const prefix = /^([A-Z0-9]{2})\s*\d/i.exec(d.flightNumber.trim())?.[1]?.toLowerCase() ?? ''
  const airlines = useMemo(
    () => countValues(flights.map((x) => ({ value: x.airline, boost: prefix && normalize(x.flightNumber).startsWith(prefix) ? 1 : 0 }))),
    [flights, prefix],
  )
  const numbers = useMemo(
    () => countValues(flights.map((x) => ({ value: x.flightNumber, boost: d.airline && normalize(x.airline) === normalize(d.airline) ? 1 : 0 }))),
    [flights, d.airline],
  )
  const vehicle = useMemo(
    () => vehicleOptions(unitUsage(flights), ds.vehicleTypes, ds.vehicleUnits, 'air', '', d.manufacturer, d.model),
    [flights, ds.vehicleTypes, ds.vehicleUnits, d.manufacturer, d.model],
  )
  const people = useMemo(
    () => peopleStats(ds.trips, ds.people, ds.flights).map((p) => ({ value: p.person.name, count: p.flights.count })).sort((a, b) => b.count - a.count),
    [ds.trips, ds.people, ds.flights],
  )

  const timeInvalid = Object.values(d.times).some((v) => v !== '' && parseTime(v) === null)
  const anyTime = Object.values(d.times).some(Boolean)
  const distInvalid = d.distanceManual && d.distanceKm === null
  const durInvalid = Object.values(d.durations).some((v) => v.trim() !== '' && parseDuration(v) === null)
  const invalid = timeInvalid || distInvalid || durInvalid

  const timeField = (k: FlightTime) => {
    const r = resolved[k]
    const tz = (DEP_SIDE.includes(k) ? full.fromTz : full.toTz) || ''
    const both = r?.ambiguous && tz ? localToUtc(addDays(d.date, r.dayOffset), d.times[k], tz) : []
    const later = !!r?.later
    return (
      <Field label={t(`flight.${k}`)}>
        <TimeInput value={d.times[k]} onChange={(v) => setTime(k, v)} />
        {r && (
          <span className="mt-1 block text-xs text-slate-500">
            {tz && formatOffset(tzOffsetMin(r.ms, tz))}
            {r.dayOffset !== 0 && (
              <strong className="ml-1 text-amber-700 dark:text-amber-400">
                {t('flight.day', { count: Math.abs(r.dayOffset), sign: r.dayOffset > 0 ? '+' : '−' })}
              </strong>
            )}
          </span>
        )}
        {r?.gap && <span className="mt-1 block text-xs text-red-600">{t('flight.gap')}</span>}
        {both.length === 2 && (
          <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">
            {t('flight.fold')}{' '}
            {[false, true].map((l, i) => (
              <button
                key={i}
                type="button"
                className={`mr-1 rounded px-1.5 py-0.5 ${later === l ? 'bg-amber-200 text-amber-900' : 'underline'}`}
                onClick={() => set('laterFold', l ? [...d.laterFold, k] : d.laterFold.filter((x) => x !== k))}
              >
                {t(l ? 'flight.later' : 'flight.earlier')} ({formatOffset(tzOffsetMin(both[i], tz))})
              </button>
            ))}
          </span>
        )}
      </Field>
    )
  }

  const readout = (label: string, value: string) => (
    <div className="flex justify-between gap-2 text-sm">
      <span className="text-slate-500">{label}</span>
      <strong>{value || '—'}</strong>
    </div>
  )
  const durationField = (k: FlightDuration, label: string) => {
    const text = d.durations[k]
    const calc = derived[DURATION_FIELD[k]]
    const bad = text.trim() !== '' && parseDuration(text) === null
    return (
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-slate-500">{label}</span>
        <span className="flex items-center gap-1">
          {text !== '' && calc != null && (
            <button
              type="button"
              className="text-teal-700 dark:text-teal-400"
              title={t('form.useCalculated', { value: formatDuration(calc) })}
              aria-label={t('form.useCalculated', { value: formatDuration(calc) })}
              onClick={() => set('durations', { ...d.durations, [k]: '' })}
            >
              ↺
            </button>
          )}
          <input
            className={`${inputCls} !w-20 !py-1 text-right font-semibold ${bad ? '!border-red-500' : ''}`}
            aria-label={label}
            placeholder={calc != null ? formatDuration(calc) : t('form.durationHint')}
            value={text}
            onChange={(e) => set('durations', { ...d.durations, [k]: e.target.value })}
          />
        </span>
      </div>
    )
  }
  const delay = (n: number | null) => (n == null ? '' : f.delay(n))

  const submit = async () => {
    if (invalid) return
    setSaving(true)
    try {
      await saveFlight(full, computedKm)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (d.id && confirm(t('flight.confirmDelete'))) {
      await deleteFlight(d.id)
      onClose()
    }
  }

  return (
    <form
      className="space-y-4 pb-24"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Field label={t('field.date')}>
        <input type="date" max="9999-12-31" required className={inputCls} value={d.date} onChange={(e) => set('date', e.target.value)} />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        {(['from', 'to'] as Side[]).map((side) => (
          <Field key={side} label={t(`flight.${side}`)}>
            <AirportInput
              value={d[side]}
              index={index}
              used={used}
              onChange={(code, a) => setAirport(side, code, a)}
              onAdd={(code) => setAdding({ side, code })}
            />
          </Field>
        ))}
      </div>
      {adding && (
        <NewAirport
          code={adding.code}
          builtIn={(c) => {
            const hit = index?.get(c)
            return !!hit && !hit.custom
          }}
          onCancel={() => setAdding(null)}
          onSaved={(a) => {
            setD((s) => ({ ...s, [adding.side]: a.code, [`${adding.side}Country`]: a.country, [`${adding.side}Tz`]: a.tz }))
            setAdding(null)
          }}
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('flight.airline')}>
          <Autocomplete value={d.airline} onChange={(v) => set('airline', v)} options={airlines} />
        </Field>
        <Field label={t('flight.number')}>
          <Autocomplete value={d.flightNumber} onChange={(v) => set('flightNumber', v)} options={numbers} autoCapitalize="characters" />
        </Field>
      </div>

      {anyTime && (!full.fromTz || !full.toTz) && <p className="text-sm text-amber-700 dark:text-amber-400">{t('flight.noTz')}</p>}

      <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300">{t('flight.scheduled')}</h3>
      <div className="grid grid-cols-2 gap-3">
        {timeField('schedDep')}
        <div className="space-y-2">
          {timeField('schedArr')}
          <Field label={t('flight.arrDay')}>
            <select
              className={inputCls}
              value={d.arrDayOffset ?? 'auto'}
              onChange={(e) => set('arrDayOffset', e.target.value === 'auto' ? null : Number(e.target.value))}
            >
              <option value="auto">{t('flight.auto')}</option>
              {[-1, 0, 1, 2].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? '0' : t('flight.day', { count: Math.abs(n), sign: n > 0 ? '+' : '−' })}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>

      <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300">{t('flight.actual')}</h3>
      <div className="grid grid-cols-2 gap-3">
        {timeField('pushback')}
        {timeField('takeoff')}
        {timeField('landing')}
        {timeField('blocksOn')}
      </div>

      <div className="space-y-1 rounded-xl bg-slate-100 p-3 dark:bg-slate-800">
        {durationField('sched', t('flight.schedDuration'))}
        {durationField('actual', t('flight.actualDuration'))}
        {durationField('flight', t('flight.flightTime'))}
        {readout(t('flight.taxiOut'), formatDuration(derived.taxiOutMin))}
        {readout(t('flight.taxiIn'), formatDuration(derived.taxiInMin))}
        {readout(t('flight.depDelay'), delay(derived.depDelayMin))}
        {readout(t('flight.arrDelay'), delay(derived.arrDelayMin))}
      </div>

      <Field label={t('field.distance')}>
        <input
          type="number"
          min="0"
          step="1"
          inputMode="decimal"
          className={`${inputCls} ${distInvalid ? '!border-red-500' : ''}`}
          placeholder={computedKm != null ? String(computedKm) : ''}
          value={d.distanceManual ? distText : (computedKm ?? '')}
          onChange={(e) => {
            const v = e.target.value
            setDistText(v)
            setD((s) => ({ ...s, distanceManual: v !== '', distanceKm: v === '' ? null : Number(v) }))
          }}
        />
      </Field>
      {d.distanceManual && computedKm != null && (
        <button
          type="button"
          className="text-sm text-teal-700 dark:text-teal-400"
          onClick={() => {
            setDistText('')
            setD((s) => ({ ...s, distanceManual: false, distanceKm: null }))
          }}
        >
          ↺ {t('form.useCalculated', { value: f.km(computedKm) })}
        </button>
      )}

      <fieldset className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
        <legend className="px-1 text-sm font-semibold text-slate-600 dark:text-slate-300">{t('flight.aircraft')}</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('field.manufacturer')}>
            <Autocomplete value={d.manufacturer} onChange={(v) => set('manufacturer', v)} options={vehicle.manufacturers} />
          </Field>
          <Field label={t('field.model')}>
            <Autocomplete value={d.model} onChange={(v) => set('model', v)} options={vehicle.models} />
          </Field>
        </div>
        <Field label={t('field.registration')}>
          <Autocomplete
            value={d.licence}
            onChange={(v) => set('licence', v)}
            options={vehicle.licences}
            autoCapitalize="characters"
            onPick={(o) => o.data && setD((s) => ({ ...s, licence: o.value, manufacturer: o.data!.manufacturer, model: o.data!.model }))}
          />
        </Field>
      </fieldset>

      <Field label={t('flight.travelClass')} group>
        <Segmented
          value={d.travelClass}
          onChange={(v) => set('travelClass', v)}
          options={[{ value: '' as const, label: t('flight.none') }, ...FLIGHT_CLASSES.map((c) => ({ value: c, label: FLIGHT_CLASS_LABEL[c] }))]}
        />
      </Field>
      <div className="grid grid-cols-[1fr_6rem] items-end gap-3">
        <Field label={t('flight.seatType')} group>
          <Segmented
            value={d.seatType}
            onChange={(v) => set('seatType', v)}
            options={[{ value: '' as const, label: t('flight.none') }, ...SEAT_TYPES.map((c) => ({ value: c, label: t(`seatType.${c}`) }))]}
          />
        </Field>
        <Field label={t('flight.seat')}>
          <input className={inputCls} autoCapitalize="characters" placeholder="11B" value={d.seat} onChange={(e) => set('seat', e.target.value)} />
        </Field>
      </div>

      <Field label={t('field.companions')} group>
        <PeopleSelect value={d.companions} onChange={(v) => set('companions', v)} options={people} />
      </Field>

      <Field label={t('field.notes')}>
        <textarea className={inputCls} autoCapitalize="sentences" rows={3} value={d.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-2xl flex-wrap gap-2">
          <button type="button" className={btnGhostCls} onClick={onClose}>
            {t('common.cancel')}
          </button>
          {d.id && (
            <>
              <button type="button" className={btnDangerCls} onClick={remove}>
                {t('common.delete')}
              </button>
              <button type="button" className={btnGhostCls} onClick={() => onCopy(d)}>
                {t('form.copy')}
              </button>
            </>
          )}
          <button type="submit" className={`${btnCls} ml-auto`} disabled={saving || invalid}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </form>
  )
}
