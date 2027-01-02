import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AddressInput } from '../components/AddressInput'
import { Autocomplete } from '../components/Autocomplete'
import { Input, Textarea } from '../components/Input'
import { StopPicker } from '../components/StopPicker'
import { PeopleSelect } from '../components/PeopleSelect'
import { TimeInput } from '../components/TimeInput'
import { btnCls, btnDangerCls, btnGhostCls, Field, inputCls, Segmented } from '../components/ui'
import { alive, deleteTrip, saveTrip, type StopPick, type TripDraft } from '../db/repo'
import { CAR_TYPES, LEVELS, hasBodyType, plateKind, type Address, type Dataset, type Level, type Place, type SavedLine, type VehiclePool } from '../db/types'
import { categoryMap, sortedCategories } from '../lib/categories'
import { extraOptions, fieldApplies, liveFields, typedVehicleTypes } from '../lib/extras'
import { bodyTypeFromText, bodyTypeLabel, categoryLabel, useFormat } from '../i18n'
import { calcDelay, calcDuration, formatDuration, parseDuration, parseTime } from '../lib/duration'
import type { FieldDefault } from '../lib/useFieldButton'
import { lineDistance, lineRoutes, routeIndex, routeStops, sameText, tripLine, tripLineIdentity, withLineStops } from '../lib/lines'
import { peopleStats } from '../lib/stats'
import { companyOptions, HIERARCHY, hierOptions, placeOptions, type HierField, type Option as Suggestion } from '../lib/suggest'
import { addressOf, carEnd, usedAddresses } from '../lib/address'
import { stopUses } from '../lib/stops'
import { useNoAutofocus } from '../lib/useNoAutofocus'
import { unitUsage, vehicleOptions } from '../lib/vehicleOptions'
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
  // A trip whose saved place was deleted opens with that place's last address as its own.
  const [init] = useState<TripDraft>(() => {
    const places = new Map(ds.places.map((p) => [p.id, p]))
    return { ...initial, start: carEnd(initial, 'start', places).address, end: carEnd(initial, 'end', places).address }
  })
  const [d, setD] = useState<TripDraft>(init)
  const [durationText, setDurationText] = useState(initial.durationManual ? formatDuration(initial.durationMin) : '')
  const [actualText, setActualText] = useState(initial.actualDurationManual ? formatDuration(initial.actualDurationMin) : '')
  const [bodyText, setBodyText] = useState(bodyTypeLabel(initial.bodyType))
  // Extra fields that had a value stay editable, also where they no longer apply.
  const [keptFields] = useState(() => new Set(Object.keys(initial.extras).filter((k) => initial.extras[k])))
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof TripDraft>(k: K, v: TripDraft[K]) => setD((s) => ({ ...s, [k]: v }))
  const defaultCity = useSettings((s) => s.defaultCity.trim())
  // The default city shows greyed and is used unless another city is typed. A saved trip shows it only if its city is the default.
  const longLevel = d.mode === 'transit' && ds.categories.find((c) => c.id === d.categoryId)?.level === 'long'
  const cityHint = d.mode === 'transit' && !longLevel ? defaultCity : ''
  const [cityOff, setCityOff] = useState(() => (initial.id ? !sameText(initial.city.trim(), defaultCity) : !!initial.city.trim()))
  const cityDc = cityHint && !cityOff ? { ...d, city: cityHint } : d

  // Car trip ends: a linked saved place, else the own address whose country may be the default one.
  const defaultCountry = useSettings((s) => s.defaultCountry)
  const placeMap = useMemo(() => new Map(ds.places.map((p) => [p.id, p])), [ds.places])
  const livePlaces = useMemo(() => ds.places.filter((p) => !p.deleted).sort((a, b) => a.name.localeCompare(b.name)), [ds.places])
  const carEnds = useMemo(() => ds.trips.flatMap((x) => (alive(x) && x.mode === 'car' ? [x.start, x.end] : [])), [ds.trips])
  const carCities = useMemo(() => usedAddresses(carEnds), [carEnds])
  const used = useMemo(() => usedAddresses([...carEnds, ...livePlaces]), [carEnds, livePlaces])
  const firstCountryOn = (a: Address) => a.country === defaultCountry || (!initial.id && !a.country)
  const [countryOn, setCountryOn] = useState(() => ({ start: firstCountryOn(init.start), end: firstCountryOn(init.end) }))
  // The default city works on both ends like on a city trip.
  const firstCityOn = (a: Address) => !!defaultCity && (sameText(a.city.trim(), defaultCity) || (!initial.id && !a.city.trim()))
  const [endCityOn, setEndCityOn] = useState(() => ({ start: firstCityOn(init.start), end: firstCityOn(init.end) }))
  const linked = (side: 'start' | 'end') => {
    const p = placeMap.get((side === 'start' ? d.startPlaceId : d.endPlaceId) ?? '')
    return p && !p.deleted ? p : undefined
  }
  const endAddress = (side: 'start' | 'end'): Address => {
    const p = linked(side)
    if (p) return addressOf(p)
    return {
      ...d[side],
      ...(countryOn[side] ? { country: defaultCountry } : {}),
      ...(endCityOn[side] && defaultCity ? { city: defaultCity } : {}),
    }
  }
  const setEnd = (side: 'start' | 'end') => (a: Address, place: Place | null) => {
    setD((s) => ({ ...s, [side]: a, [side === 'start' ? 'startPlaceId' : 'endPlaceId']: place?.id ?? null }))
    if (place || (a.country && a.country !== defaultCountry)) setCountryOn((c) => ({ ...c, [side]: false }))
    if (place || (a.city.trim() && !sameText(a.city.trim(), defaultCity))) setEndCityOn((c) => ({ ...c, [side]: false }))
  }
  const ends = { start: endAddress('start'), end: endAddress('end') }
  const dc: TripDraft =
    d.mode === 'car' ? { ...cityDc, ...ends, startPlaceId: linked('start')?.id ?? null, endPlaceId: linked('end')?.id ?? null } : cityDc

  useNoAutofocus()

  const trips = ds.trips
  const computed = calcDuration(d.departureTime, d.arrivalTime)
  const computedActual = calcDuration(d.actualDeparture, d.actualArrival)
  const delay = calcDelay(d.arrivalTime, d.actualArrival)
  const cats = useMemo(() => categoryMap(ds.categories), [ds.categories])
  const category = d.mode === 'transit' ? cats.get(d.categoryId) : undefined
  // The level is picked first, then one of its categories; the rest of the form shows once there is a category.
  const [level, setLevel] = useState<Level | null>(() => (initial.mode === 'transit' ? (categoryMap(ds.categories).get(initial.categoryId)?.level ?? null) : null))
  const ready = d.mode === 'car' || !!category
  const categories = useMemo(() => sortedCategories(ds.categories, trips, (c) => categoryLabel(c, t)), [ds.categories, trips, t])
  const pool: VehiclePool = d.mode === 'car' ? 'car' : (category?.pool ?? 'bus')
  // Actual times and the distance are opened with a button, or shown when they have a value.
  const [actualOpen, setActualOpen] = useState(() => !!(initial.actualDeparture || initial.actualArrival || (initial.actualDurationManual && initial.actualDurationMin != null)))
  const hier = useMemo(() => {
    const scope = { categoryId: d.categoryId, city: cityDc.city, company: d.company, line: d.line, number: d.number }
    return Object.fromEntries(HIERARCHY.map((k) => [k, hierOptions(trips, ds.lines, k, scope)])) as Record<HierField, ReturnType<typeof hierOptions>>
  }, [trips, ds.lines, d.categoryId, cityDc.city, d.company, d.line, d.number])
  const newItem = (options: { value: string }[]) => (q: string) =>
    q.trim() && !options.some((o) => sameText(o.value, q)) ? { label: t('form.newValue', { v: q.trim() }), onPick: () => {} } : null

  const places = useMemo(() => placeOptions(trips, cityDc.mode, cityDc.city), [trips, cityDc.mode, cityDc.city])
  const lineId = tripLineIdentity(dc)
  const liveLines = useMemo(() => ds.lines.filter((l) => !l.deleted), [ds.lines])
  const savedLine = tripLine(liveLines, dc)
  const lineNo = lineId?.line ?? ''
  const lineStops = useMemo(() => (savedLine ? routeStops(lineRoutes(savedLine)[Math.max(0, routeIndex(savedLine, lineNo))]) : undefined), [savedLine, lineNo])
  const stops = useMemo(() => (lineStops ? withLineStops(places, lineStops) : places), [places, lineStops])
  // Automatic distance: from the line's kilometre posts between the two stops.
  const lineKm = d.mode === 'transit' && savedLine ? lineDistance(savedLine, d.from, d.to) : null
  const out = dc
  // Saved lines of the category (and the city and company typed) head the line list; picking one links the trip to it.
  const savedLineOptions = useMemo(() => {
    if (d.mode !== 'transit') return []
    const fits = (a: string, b: string) => !b.trim() || sameText(a.trim(), b.trim())
    return liveLines
      .filter((l) => l.categoryId === d.categoryId && fits(l.city, cityDc.city) && fits(l.company, d.company))
      .flatMap((l) => lineRoutes(l).map((r) => ({ value: r.line, label: [l.company, l.city].filter(Boolean).join(' · ') || undefined, count: 0, boost: 3, data: l })))
  }, [liveLines, d.mode, d.categoryId, cityDc.city, d.company])
  const lineOptions = useMemo(
    (): Suggestion<SavedLine | undefined>[] => [...savedLineOptions, ...hier.line.filter((o) => !savedLineOptions.some((s) => sameText(s.value, o.value))).map((o) => ({ ...o, data: undefined }))],
    [savedLineOptions, hier.line],
  )
  const setLineField = (k: 'city' | 'company' | 'line', v: string) => setD((s) => ({ ...s, [k]: v, lineId: null }))
  const pickLine = (l: SavedLine, line: string) => {
    setD((s) => ({ ...s, lineId: l.id, line, city: l.city, company: l.company }))
    setCityOff(!cityHint || !sameText(l.city.trim(), cityHint))
  }
  const vehicleTypeIds = useMemo(
    () =>
      typedVehicleTypes(ds.vehicleTypes, pool, d.manufacturer, d.model, d.bodyType, d.licence),
    [ds.vehicleTypes, pool, d.manufacturer, d.model, d.bodyType, d.licence],
  )
  const shownFields =
    d.mode === 'transit' ? liveFields(ds.fields).filter((x) => keptFields.has(x.id) || fieldApplies(x, { ...cityDc, vehicleTypeIds }, ds.lines)) : []

  const uses = useMemo(() => stopUses(trips), [trips])
  const pickFrom = useCallback((p: StopPick) => set('fromGroup', p), [])
  const pickTo = useCallback((p: StopPick) => set('toGroup', p), [])
  const preferStop = useCallback((name: string) => savedLine?.stopRefs?.[name.trim().toLowerCase()]?.group, [savedLine])
  const stopLimit = lineStops ? Math.max(8, lineStops.length + 3) : undefined
  const companies = useMemo(() => companyOptions(trips), [trips])
  const stats = useMemo(() => peopleStats(trips, ds.people), [trips, ds.people])
  const drivers = useMemo(() => stats.map((p) => ({ value: p.person.name, count: p.driven })).sort((a, b) => b.count - a.count), [stats])
  const companions = useMemo(
    () => stats.map((p) => ({ value: p.person.name, count: p.perMode[d.mode] })).sort((a, b) => b.count - a.count),
    [stats, d.mode],
  )

  const vehicle = useMemo(
    () => vehicleOptions(unitUsage(trips), ds.vehicleTypes, ds.vehicleUnits, pool, d.manufacturer, d.model),
    [trips, ds.vehicleTypes, ds.vehicleUnits, pool, d.manufacturer, d.model],
  )

  const onDuration = (text: string) => {
    setDurationText(text)
    const parsed = parseDuration(text)
    setD((s) => ({ ...s, durationManual: true, durationMin: text.trim() ? parsed : null }))
  }

  const onActualDuration = (text: string) => {
    setActualText(text)
    const parsed = parseDuration(text)
    setD((s) => ({ ...s, actualDurationManual: true, actualDurationMin: text.trim() ? parsed : null }))
  }
  const actualInvalid = d.mode === 'transit' && d.actualDurationMin === null && actualText.trim() !== ''
  const schedInvalid = d.durationMin === null && durationText.trim() !== ''
  const durationInvalid = schedInvalid || actualInvalid
  const unlinkedStop = d.mode === 'transit' && ((d.from.trim() && !d.fromGroup.id) || (d.to.trim() && !d.toGroup.id))
  const calcDefault = (min: number | null, manual: boolean, key: 'durationManual' | 'actualDurationManual'): FieldDefault | null =>
    min === null ? null : { text: formatDuration(min), on: !manual, setOn: (on) => setD((s) => ({ ...s, [key]: !on })), plain: !!d.id }
  const timeInvalid = [d.departureTime, d.arrivalTime, ...(d.mode === 'transit' ? [d.actualDeparture, d.actualArrival] : [])].some(
    (v) => v !== '' && parseTime(v) === null,
  )
  const extraOpts = useMemo(() => new Map(liveFields(ds.fields).map((x) => [x.id, extraOptions(trips, x.id)])), [ds.fields, trips])

  const submit = async () => {
    if (durationInvalid || timeInvalid) return
    setSaving(true)
    try {
      // Values typed into a field that is hidden again are not saved.
      await saveTrip({ ...out, extras: Object.fromEntries(shownFields.map((x) => [x.id, d.extras[x.id] ?? ''])) })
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

      {d.mode === 'car' ? (
        <Field label={t('field.carType')} group>
          <Segmented
            value={d.carType}
            options={CAR_TYPES.map((v) => ({ value: v, label: t(`carType.${v}`) }))}
            onChange={(v) => set('carType', v)}
          />
        </Field>
      ) : (
        <>
          <Field label={t('field.level')} group>
            <Segmented
              value={level ?? ('' as Level)}
              options={LEVELS.map((v) => ({ value: v, label: t(`level.${v}`) }))}
              onChange={(v) => {
                setLevel(v)
                if (category?.level !== v) setD((s) => ({ ...s, categoryId: '', lineId: null }))
              }}
            />
          </Field>
          {level && (
            <Field label={t('field.category')} group>
              <Segmented
                value={d.categoryId}
                options={categories.filter((c) => c.level === level).map((c) => ({ value: c.id, label: categoryLabel(c, t) }))}
                onChange={(v) => setD((s) => ({ ...s, categoryId: v, lineId: s.categoryId === v ? s.lineId : null }))}
              />
            </Field>
          )}
        </>
      )}

      {ready && (
        <>

      {isTaxi && (
        <Field label={t('field.company')}>
          <Autocomplete value={d.company} onChange={(v) => set('company', v)} options={companies} />
        </Field>
      )}

      {d.mode === 'transit' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('field.area')}>
            <Autocomplete
              value={cityHint && !cityOff ? '' : d.city}
              onChange={(v) => setLineField('city', v)}
              options={hier.city}
              extra={newItem(hier.city)}
              dflt={
                cityHint
                  ? {
                      text: cityHint,
                      on: !cityOff,
                      setOn: (on) => {
                        setCityOff(!on)
                        set('lineId', null)
                      },
                      plain: !!d.id,
                    }
                  : null
              }
              autoCapitalize="sentences"
            />
          </Field>
          <Field label={t('field.company')}>
            <Autocomplete value={d.company} onChange={(v) => setLineField('company', v)} options={hier.company} extra={newItem(hier.company)} autoCapitalize="sentences" />
          </Field>
          <Field label={t('field.line')}>
            <Autocomplete<SavedLine | undefined>
              value={d.line}
              onChange={(v) => setLineField('line', v)}
              onPick={(o) => o.data && pickLine(o.data, o.value)}
              options={lineOptions}
              extra={newItem(lineOptions)}
              autoCapitalize="sentences"
            />
            {d.lineId && savedLine && <p className="mt-1 text-xs text-teal-700 dark:text-teal-400">{t('form.linkedLine')}</p>}
          </Field>
          <Field label={t('field.number')}>
            <Autocomplete value={d.number} onChange={(v) => set('number', v)} options={hier.number} extra={newItem(hier.number)} />
          </Field>
        </div>
      )}

      {isPersonal && (
        <Field label={t('form.driver')}>
          <Autocomplete value={d.driver} onChange={(v) => set('driver', v)} options={drivers} autoCapitalize="sentences" />
        </Field>
      )}

      {d.mode === 'car' ? (
        (['start', 'end'] as const).map((side) => (
          <AddressInput
            key={side}
            label={t(side === 'start' ? 'field.startPlace' : 'field.endPlace')}
            value={linked(side) ? ends[side] : d[side]}
            shown={ends[side]}
            place={linked(side)}
            onChange={setEnd(side)}
            used={used}
            cities={carCities}
            places={livePlaces}
            city={
              linked(side) || !defaultCity
                ? null
                : {
                    text: defaultCity,
                    on: endCityOn[side],
                    setOn: (on) => setEndCityOn((c) => ({ ...c, [side]: on })),
                    plain: !!d.id,
                  }
            }
            country={
              linked(side)
                ? null
                : {
                    text: f.country(defaultCountry),
                    on: countryOn[side],
                    setOn: (on) => setCountryOn((c) => ({ ...c, [side]: on })),
                    plain: !!d.id,
                  }
            }
          />
        ))
      ) : (
      <div className="grid grid-cols-2 gap-3">
        {(['from', 'to'] as const).map((side) => (
          <Field key={side} label={t(`field.${side}`)} group={d.mode === 'transit'}>
            {d.mode === 'transit' ? (
              <StopPicker
                city={cityDc.city}
                value={d[side]}
                onChange={(v) => set(side, v)}
                pick={d[side === 'from' ? 'fromGroup' : 'toGroup']}
                onPick={side === 'from' ? pickFrom : pickTo}
                options={stops}
                groups={ds.stops}
                uses={uses}
                prefer={preferStop}
                limit={stopLimit}
              />
            ) : (
              <Autocomplete value={d[side]} onChange={(v) => set(side, v)} options={stops} limit={stopLimit} autoCapitalize="sentences" />
            )}
          </Field>
        ))}
      </div>
      )}

      {actualOpen && <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300">{t('field.scheduled')}</h3>}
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

      {d.mode === 'transit' && actualOpen && (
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
                dflt={d.mode === 'transit' ? calcDefault(computedActual, d.actualDurationManual, 'actualDurationManual') : null}
              />
            </Field>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t('field.delay')}:{' '}
            <strong className={delay != null && delay > 0 ? 'text-red-600' : ''}>{delay == null ? '—' : f.delay(delay)}</strong>
          </p>
        </>
      )}

      {d.mode === 'transit' && !actualOpen && (
        <button type="button" className={btnGhostCls} onClick={() => setActualOpen(true)}>
          {t('form.addActual')}
        </button>
      )}

      <Field label={t('field.distance')} group={d.mode === 'transit'}>
        {d.mode === 'transit' && (
          <Segmented
            value={d.kmManual ? 'manual' : 'auto'}
            options={[
              { value: 'auto', label: t('form.kmAuto') },
              { value: 'manual', label: t('form.kmManual') },
            ]}
            onChange={(v) => setD((s) => ({ ...s, kmManual: v === 'manual', distanceKm: v === 'manual' && !s.kmManual ? lineKm : s.distanceKm }))}
          />
        )}
        {d.mode === 'transit' && !d.kmManual ? (
          <p className="mt-2 px-1 text-sm text-slate-600 dark:text-slate-300">{lineKm == null ? '—' : f.km(lineKm)}</p>
        ) : (
          <div className={d.mode === 'transit' ? 'mt-2' : ''}>
            <Input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              value={d.distanceKm == null ? '' : String(d.distanceKm)}
              onChange={(v) => set('distanceKm', v === '' ? null : Number(v))}
            />
          </div>
        )}
      </Field>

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
        <div className={hasBodyType(pool) ? 'grid grid-cols-2 gap-3' : ''}>
          {hasBodyType(pool) && (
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
          <Field label={t(`field.${plateKind(pool)}`)}>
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

      {shownFields.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {shownFields.map((x) => (
            <Field key={x.id} label={x.name}>
              <Autocomplete
                value={d.extras[x.id] ?? ''}
                onChange={(v) => setD((s) => ({ ...s, extras: { ...s.extras, [x.id]: v } }))}
                options={extraOpts.get(x.id) ?? []}
              />
            </Field>
          ))}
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
        </>
      )}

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
              <button type="button" className={btnGhostCls} onClick={() => onCopy(out)}>
                {t('form.copy')}
              </button>
            </>
          )}
          <button type="submit" className={`${btnCls} ml-auto`} disabled={saving || !ready || durationInvalid || timeInvalid || !!unlinkedStop}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </form>
  )
}
