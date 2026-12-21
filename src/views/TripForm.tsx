import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Autocomplete } from '../components/Autocomplete'
import { Input, Textarea } from '../components/Input'
import { PeopleSelect } from '../components/PeopleSelect'
import { TimeInput } from '../components/TimeInput'
import { btnCls, btnDangerCls, btnGhostCls, Field, inputCls, Segmented } from '../components/ui'
import { alive, deleteTrip, saveTrip, type TripDraft } from '../db/repo'
import { CAR_TYPES, HEV_CARRIAGES, LONG_TYPES, SEAT_COLORS, hasBodyType, CITY_TYPES, plateKind, vehicleSubtype, type Dataset } from '../db/types'
import { bodyTypeFromText, bodyTypeLabel, carriageFromText, seatColorFromText, seatColorLabel, useFormat } from '../i18n'
import { calcDelay, calcDuration, formatDuration, parseDuration, parseTime } from '../lib/duration'
import type { FieldDefault } from '../lib/useFieldButton'
import { findLine, lineDistance, lineRoutes, routeIndex, routeStops, sameText, tripLineIdentity, withLineStops } from '../lib/lines'
import { peopleStats } from '../lib/stats'
import { cityOptions, companyOptions, lineOptions, longOptions, placeOptions } from '../lib/suggest'
import { useNoAutofocus } from '../lib/useNoAutofocus'
import { mergeOptions, unitUsage, vehicleOptions } from '../lib/vehicleOptions'
import { useSettings } from '../store/settings'

interface Props {
  initial: TripDraft
  ds: Dataset
  onClose: () => void
  onCopy: (d: TripDraft) => void
}

export function TripForm({ initial, ds, onClose, onCopy }: Props) {
  const { t } = useTranslation()
  const f = useFormat()
  const [d, setD] = useState<TripDraft>(initial)
  const [durationText, setDurationText] = useState(initial.durationManual ? formatDuration(initial.durationMin) : '')
  const [actualText, setActualText] = useState(initial.actualDurationManual ? formatDuration(initial.actualDurationMin) : '')
  const [bodyText, setBodyText] = useState(bodyTypeLabel(initial.bodyType))
  const [seatText, setSeatText] = useState(seatColorLabel(initial.seatColor))
  const [carriageText, setCarriageText] = useState(initial.carriage)
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof TripDraft>(k: K, v: TripDraft[K]) => setD((s) => ({ ...s, [k]: v }))
  const defaultCity = useSettings((s) => s.defaultCity.trim())
  // The default city shows greyed and is used unless another city is typed. A saved trip shows it only if its city is the default.
  const cityHint = d.mode === 'city' || (d.mode === 'car' && d.carType === 'taxi') ? defaultCity : ''
  const [cityOff, setCityOff] = useState(() => (initial.id ? !sameText(initial.city.trim(), defaultCity) : !!initial.city.trim()))
  const dc = cityHint && !cityOff ? { ...d, city: cityHint } : d

  useNoAutofocus()

  const trips = ds.trips
  const computed = calcDuration(d.departureTime, d.arrivalTime)
  const computedActual = calcDuration(d.actualDeparture, d.actualArrival)
  const delay = calcDelay(d.arrivalTime, d.actualArrival)
  const subtype = vehicleSubtype(d)
  const long = useMemo(
    () => ({
      companies: longOptions(trips, 'company', d.longType),
      lineTypes: longOptions(trips, 'lineType', d.longType, d.company),
      lineNames: longOptions(trips, 'lineName', d.longType, d.company),
      numbers: longOptions(trips, 'number', d.longType, d.company),
    }),
    [trips, d.longType, d.company],
  )

  const places = useMemo(() => placeOptions(trips, dc.mode, dc.city), [trips, dc.mode, dc.city])
  const lineId = tripLineIdentity(dc)
  const savedLine = findLine(ds.lines, lineId)
  const lineNo = lineId?.line ?? ''
  const lineStops = useMemo(() => (savedLine ? routeStops(lineRoutes(savedLine)[Math.max(0, routeIndex(savedLine, lineNo))]) : undefined), [savedLine, lineNo])
  const stops = useMemo(() => (lineStops ? withLineStops(places, lineStops) : places), [places, lineStops])
  // A long-distance line with kilometre posts gives the distance; it is filled in whenever the stops change.
  const lineKm = d.mode === 'long' && savedLine ? lineDistance(savedLine, d.from, d.to) : null
  const [kmSeen, setKmSeen] = useState(lineKm)
  const [kmTyped, setKmTyped] = useState(false)
  if (kmSeen !== lineKm) {
    setKmSeen(lineKm)
    setKmTyped(false)
    if (lineKm != null) set('distanceKm', lineKm)
    // An unknown post clears the previous automatic value, but not one typed by hand.
    else if (kmSeen != null && d.distanceKm === kmSeen) set('distanceKm', null)
  }
  const stopLimit = lineStops ? Math.max(8, lineStops.length + 3) : undefined
  const cities = useMemo(() => cityOptions(trips, d.mode), [trips, d.mode])
  const lines = useMemo(() => lineOptions(trips, dc.city, d.transitType), [trips, dc.city, d.transitType])
  const companies = useMemo(() => companyOptions(trips, dc.city), [trips, dc.city])
  const stats = useMemo(() => peopleStats(trips, ds.people), [trips, ds.people])
  const drivers = useMemo(() => stats.map((p) => ({ value: p.person.name, count: p.driven })).sort((a, b) => b.count - a.count), [stats])
  const companions = useMemo(
    () => stats.map((p) => ({ value: p.person.name, count: p.perMode[d.mode] })).sort((a, b) => b.count - a.count),
    [stats, d.mode],
  )

  const vehicle = useMemo(
    () => vehicleOptions(unitUsage(trips), ds.vehicleTypes, ds.vehicleUnits, d.mode, subtype, d.manufacturer, d.model),
    [trips, ds.vehicleTypes, ds.vehicleUnits, d.mode, subtype, d.manufacturer, d.model],
  )

  const onDuration = (text: string) => {
    setDurationText(text)
    const parsed = parseDuration(text)
    setD((s) => ({ ...s, durationManual: text.trim() !== '', durationMin: text.trim() ? parsed : null }))
  }

  const onActualDuration = (text: string) => {
    setActualText(text)
    const parsed = parseDuration(text)
    setD((s) => ({ ...s, actualDurationManual: text.trim() !== '', actualDurationMin: text.trim() ? parsed : null }))
  }
  const actualInvalid = d.mode === 'long' && d.actualDurationMin === null && actualText.trim() !== ''
  const schedInvalid = d.durationMin === null && durationText.trim() !== ''
  const durationInvalid = schedInvalid || actualInvalid
  const calcDefault = (min: number | null, manual: boolean, key: 'durationManual' | 'actualDurationManual'): FieldDefault | null =>
    min === null ? null : { text: formatDuration(min), on: !manual, setOn: (on) => setD((s) => ({ ...s, [key]: !on })) }
  const timeInvalid = [d.departureTime, d.arrivalTime, ...(d.mode === 'long' ? [d.actualDeparture, d.actualArrival] : [])].some(
    (v) => v !== '' && parseTime(v) === null,
  )
  const hev = useMemo(() => {
    const used = trips.filter((x) => alive(x) && x.mode === 'city' && x.transitType === 'commuter')
    return {
      carriages: mergeOptions([
        ...HEV_CARRIAGES.map((v) => ({ value: v, count: 0 })),
        ...used.map((x) => ({ value: (x.mode === 'city' && x.carriage) || '', count: 1 })),
      ]),
      seatColors: mergeOptions([
        ...SEAT_COLORS.map((k) => ({ value: seatColorLabel(k), count: 0 })),
        ...used.map((x) => ({ value: x.mode === 'city' && x.seatColor ? seatColorLabel(x.seatColor) : '', count: 1 })),
      ]),
    }
  }, [trips])

  const submit = async () => {
    if (durationInvalid || timeInvalid) return
    setSaving(true)
    try {
      await saveTrip(dc)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (d.id && confirm(t('form.confirmDelete'))) {
      await deleteTrip(d.id)
      onClose()
    }
  }

  const isTaxi = d.mode === 'car' && d.carType === 'taxi'
  const isPersonal = d.mode === 'car' && d.carType === 'personal'

  return (
    <form
      className="space-y-4 pb-24"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <h1 className="text-xl font-semibold">
        {t(d.id ? 'form.editTitle' : 'form.newTitle', { mode: t(`mode.${d.mode}`) })}
      </h1>

      <Field label={t('field.date')}>
        <input type="date" max="9999-12-31" required className={inputCls} value={d.date} onChange={(e) => set('date', e.target.value)} />
      </Field>

      {d.mode === 'long' ? (
        <Field label={t('field.longType')} group>
          <Segmented
            value={d.longType}
            options={LONG_TYPES.map((v) => ({ value: v, label: t(`longType.${v}`) }))}
            onChange={(v) => set('longType', v)}
          />
        </Field>
      ) : d.mode === 'car' ? (
        <Field label={t('field.carType')} group>
          <Segmented
            value={d.carType}
            options={CAR_TYPES.map((v) => ({ value: v, label: t(`carType.${v}`) }))}
            onChange={(v) => set('carType', v)}
          />
        </Field>
      ) : (
        <Field label={t('field.transitType')} group>
          <Segmented
            value={d.transitType}
            options={CITY_TYPES.map((v) => ({ value: v, label: t(`cityType.${v}`) }))}
            onChange={(v) => set('transitType', v)}
          />
        </Field>
      )}

      {(d.mode === 'city' || isTaxi) && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('field.city')}>
            <Autocomplete
              value={cityHint && !cityOff ? '' : d.city}
              onChange={(v) => set('city', v)}
              options={cities}
              dflt={cityHint ? { text: cityHint, on: !cityOff, setOn: (on) => setCityOff(!on) } : null}
              autoCapitalize="sentences"
            />
          </Field>
          {d.mode === 'city' ? (
            <Field label={t('field.line')}>
              <Autocomplete value={d.line} onChange={(v) => set('line', v)} options={lines} />
            </Field>
          ) : (
            <Field label={t('field.company')}>
              <Autocomplete value={d.company} onChange={(v) => set('company', v)} options={companies} />
            </Field>
          )}
        </div>
      )}

      {d.mode === 'long' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('field.company')}>
              <Autocomplete value={d.company} onChange={(v) => set('company', v)} options={long.companies} autoCapitalize="sentences" />
            </Field>
            <Field label={t('field.lineType')}>
              <Autocomplete value={d.lineType} onChange={(v) => set('lineType', v)} options={long.lineTypes} autoCapitalize="sentences" />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('field.lineName')}>
              <Autocomplete value={d.lineName} onChange={(v) => set('lineName', v)} options={long.lineNames} autoCapitalize="sentences" />
            </Field>
            <Field label={t(`field.number${d.longType}`)}>
              <Autocomplete value={d.number} onChange={(v) => set('number', v)} options={long.numbers} />
            </Field>
          </div>
        </>
      )}

      {isPersonal && (
        <Field label={t('form.driver')}>
          <Autocomplete value={d.driver} onChange={(v) => set('driver', v)} options={drivers} autoCapitalize="sentences" />
        </Field>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label={t(d.mode === 'car' ? 'field.startPlace' : 'field.from')}>
          <Autocomplete
            value={d.mode === 'car' ? d.startPlace : d.from}
            onChange={(v) => set(d.mode === 'car' ? 'startPlace' : 'from', v)}
            options={stops}
            limit={stopLimit}
            autoCapitalize="sentences"
          />
        </Field>
        <Field label={t(d.mode === 'car' ? 'field.endPlace' : 'field.to')}>
          <Autocomplete
            value={d.mode === 'car' ? d.endPlace : d.to}
            onChange={(v) => set(d.mode === 'car' ? 'endPlace' : 'to', v)}
            options={stops}
            limit={stopLimit}
            autoCapitalize="sentences"
          />
        </Field>
      </div>

      {d.mode === 'long' && <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300">{t('field.scheduled')}</h3>}
      <div className="grid grid-cols-3 gap-3">
        <Field label={t('field.departure')}>
          <TimeInput value={d.departureTime} onChange={(v) => set('departureTime', v)} />
        </Field>
        <Field label={t('field.arrival')}>
          <TimeInput value={d.arrivalTime} onChange={(v) => set('arrivalTime', v)} />
        </Field>
        <Field label={t('field.duration')}>
          <Input
            className={schedInvalid ? '!border-red-500' : ''}
            inputMode="numeric"
            placeholder={t('form.durationHint')}
            value={durationText}
            onChange={onDuration}
            dflt={calcDefault(computed, d.durationManual, 'durationManual')}
          />
        </Field>
      </div>

      {d.mode === 'long' && (
        <>
          <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300">{t('field.actual')}</h3>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('field.departure')}>
              <TimeInput value={d.actualDeparture} onChange={(v) => set('actualDeparture', v)} />
            </Field>
            <Field label={t('field.arrival')}>
              <TimeInput value={d.actualArrival} onChange={(v) => set('actualArrival', v)} />
            </Field>
            <Field label={t('field.duration')}>
              <Input
                className={actualInvalid ? '!border-red-500' : ''}
                inputMode="numeric"
                placeholder={t('form.durationHint')}
                value={actualText}
                onChange={onActualDuration}
                dflt={d.mode === 'long' ? calcDefault(computedActual, d.actualDurationManual, 'actualDurationManual') : null}
              />
            </Field>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t('field.delay')}:{' '}
            <strong className={delay != null && delay > 0 ? 'text-red-600' : ''}>{delay == null ? '—' : f.delay(delay)}</strong>
          </p>
        </>
      )}

      {d.mode !== 'city' && (
        <Field label={t('field.distance')}>
          <Input
            type="number"
            min="0"
            step="0.1"
            inputMode="decimal"
            value={d.distanceKm == null ? '' : String(d.distanceKm)}
            onChange={(v) => set('distanceKm', v === '' ? null : Number(v))}
            dflt={
              lineKm == null
                ? null
                : {
                    text: f.km(lineKm),
                    on: !kmTyped && d.distanceKm === lineKm,
                    setOn: (on) => {
                      setKmTyped(!on)
                      if (on) set('distanceKm', lineKm)
                    },
                  }
            }
          />
        </Field>
      )}

      <fieldset className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
        <legend className="px-1 text-sm font-semibold text-slate-600 dark:text-slate-300">{t('field.vehicle')}</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('field.manufacturer')}>
            <Autocomplete value={d.manufacturer} onChange={(v) => set('manufacturer', v)} options={vehicle.manufacturers} />
          </Field>
          <Field label={t('field.model')}>
            <Autocomplete value={d.model} onChange={(v) => set('model', v)} options={vehicle.models} />
          </Field>
        </div>
        <div className={hasBodyType(subtype) ? 'grid grid-cols-2 gap-3' : ''}>
          {hasBodyType(subtype) && (
            <Field label={t('field.bodyType')}>
              <Autocomplete
                value={bodyText}
                onChange={(v) => {
                  setBodyText(v)
                  set('bodyType', bodyTypeFromText(v))
                }}
                options={vehicle.bodyTypes}
              />
            </Field>
          )}
          <Field label={t(`field.${plateKind(d.mode, subtype)}`)}>
            <Autocomplete
              value={d.licence}
              onChange={(v) => set('licence', v)}
              options={vehicle.licences}
              autoCapitalize="characters"
              onPick={(o) => {
                if (!o.data) return
                setD((s) => ({ ...s, licence: o.value, ...o.data }))
                setBodyText(bodyTypeLabel(o.data.bodyType))
              }}
            />
          </Field>
        </div>
      </fieldset>

      {d.mode === 'city' && d.transitType === 'commuter' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('field.carriage')}>
            <Autocomplete
              value={carriageText}
              onChange={(v) => {
                setCarriageText(v)
                set('carriage', carriageFromText(v))
              }}
              options={hev.carriages}
            />
          </Field>
          <Field label={t('field.seatColor')}>
            <Autocomplete
              value={seatText}
              onChange={(v) => {
                setSeatText(v)
                set('seatColor', seatColorFromText(v))
              }}
              options={hev.seatColors}
            />
          </Field>
          </div>
      )}

      <Field label={t('field.companions')} group>
        <PeopleSelect
          value={d.companions}
          onChange={(v) => set('companions', v)}
          options={companions}
          locked={isPersonal ? d.driver : undefined}
        />
      </Field>

      <Field label={t('field.notes')}>
        <Textarea autoCapitalize="sentences" rows={3} value={d.notes} onChange={(v) => set('notes', v)} />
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
              <button type="button" className={btnGhostCls} onClick={() => onCopy(dc)}>
                {t('form.copy')}
              </button>
            </>
          )}
          <button type="submit" className={`${btnCls} ml-auto`} disabled={saving || durationInvalid || timeInvalid}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </form>
  )
}
