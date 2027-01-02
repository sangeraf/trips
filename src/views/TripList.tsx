import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../components/Input'
import { Card, Empty, inputCls, MissingBadge } from '../components/ui'
import { CAR_TYPES, type Category, type Dataset, type Mode, type Trip } from '../db/types'
import { bodyTypeLabel, categoryLabel, subtypeLabel, useFormat } from '../i18n'
import { liveFields } from '../lib/extras'
import { categoryColor, categoryMap, matchesCategory, type CategoryFilterValue } from '../lib/categories'
import { CategoryFilter } from '../components/CategoryFilter'
import { calcDelay, formatDuration } from '../lib/duration'
import { elapsedMin, newestFirst, subtypeOf } from '../lib/stats'
import { clip, normalize } from '../lib/text'
import { useSettings } from '../store/settings'
import { useTripEnds } from '../lib/useTripEnds'
import { addressText } from '../lib/address'
import { tripMissing } from '../lib/missing'
import { resolveStop, stopMap } from '../lib/stops'

const sameText = (a: string, b: string) => !!a.trim() && normalize(a) === normalize(b)

const CAR_COLOR: Record<string, string> = { taxi: 'bg-amber-500', personal: 'bg-slate-600' }

export function TripBadge({ trip, cats }: { trip: Trip; cats: Map<string, Category> }) {
  const { t } = useTranslation()
  const cat = trip.mode === 'transit' ? cats.get(trip.categoryId) : undefined
  const label = trip.mode === 'car' ? t(`carType.${trip.carType}`) : categoryLabel(cat, t)
  const tag = trip.mode === 'transit' ? trip.line : ''
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-xs font-bold text-white ${trip.mode === 'car' ? CAR_COLOR[trip.carType] : categoryColor(cat)}`}>
      {label}
      {tag && <span className="rounded bg-white/25 px-1">{tag}</span>}
    </span>
  )
}

/** Lists the trips of `modes`; with several, a picker narrows it to one. */
/** With `stopGroup`, only the trips starting or ending at that stop group, or with `stopName` at that one name of it. */
export function TripList({ ds, modes, onOpen, stopGroup, stopName }: { ds: Dataset; modes: Mode[]; onOpen: (t: Trip) => void; stopGroup?: string; stopName?: string }) {
  const { t } = useTranslation()
  const f = useFormat()
  const [mode, setMode] = useState<Mode | ''>(modes.length === 1 ? modes[0] : '')
  const [sub, setSub] = useState('')
  const [catFilter, setCatFilter] = useState<CategoryFilterValue>({ level: '', category: '' })
  const cats = useMemo(() => categoryMap(ds.categories), [ds.categories])
  const [q, setQ] = useState('')
  const defaultCity = useSettings((x) => x.defaultCity)

  const people = useMemo(() => new Map(ds.people.map((p) => [p.id, p.name])), [ds.people])
  const tripEnds = useTripEnds(ds)
  const placeMap = useMemo(() => new Map(ds.places.map((p) => [p.id, p])), [ds.places])
  const units = useMemo(() => new Map(ds.vehicleUnits.map((u) => [u.id, u])), [ds.vehicleUnits])
  const types = useMemo(() => new Map(ds.vehicleTypes.map((v) => [v.id, v])), [ds.vehicleTypes])

  const stops = useMemo(() => stopMap(ds.stops), [ds.stops])
  const fields = useMemo(() => liveFields(ds.fields), [ds.fields])
  const list = useMemo(() => {
    const nq = normalize(q)
    const atStop = (tr: Trip) => !stopGroup || (tr.mode === 'transit' && [tr.fromStop, tr.toStop].some((ref) => {
          const r = resolveStop(stops, ref)
          return r?.group.id === stopGroup && (!stopName || r.name?.id === stopName)
        }))
    return newestFirst(ds.trips.filter((tr) => !tr.deleted && atStop(tr)))
      .filter((tr) => modes.includes(tr.mode) && (!mode || tr.mode === mode) && (tr.mode === 'car' ? !sub || subtypeOf(tr) === sub : matchesCategory(catFilter, cats, tr.categoryId)))
      .filter((tr) => {
        if (!nq) return true
        const unit = tr.vehicleUnitId ? units.get(tr.vehicleUnitId) : undefined
        const type = unit ? types.get(unit.vehicleTypeId) : undefined
        const hay = [
          ...Object.values(tr).filter((v) => typeof v === 'string'),
          ...(tr.mode === 'car' ? [...tripEnds(tr), addressText(tr.start), addressText(tr.end)] : []),
          unit?.licence,
          type?.manufacturer,
          type?.model,
          ...tr.companionIds.map((id) => people.get(id)),
          ...(tr.mode === 'transit' ? Object.values(tr.extras ?? {}) : []),
          tr.mode === 'transit' ? categoryLabel(cats.get(tr.categoryId), t) : '',
        ].join(' ')
        return normalize(hay).includes(nq)
      })
  }, [ds.trips, modes, mode, sub, catFilter, cats, q, units, types, people, t, tripEnds, stopGroup, stopName, stops])

  const groups = useMemo(() => {
    const m = new Map<string, Trip[]>()
    for (const tr of list) m.set(tr.date, [...(m.get(tr.date) ?? []), tr])
    return [...m.entries()]
  }, [list])

  const subs = mode === 'car' ? CAR_TYPES : []
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {modes.length > 1 && (
          <select
            className={`${inputCls} !w-auto`}
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as Mode | '')
              setSub('')
            }}
          >
            <option value="">{t('common.allModes')}</option>
            {modes.map((m) => (
              <option key={m} value={m}>
                {t(`mode.${m}`)}
              </option>
            ))}
          </select>
        )}
        {subs.length > 0 && (
          <select className={`${inputCls} !w-auto`} value={sub} onChange={(e) => setSub(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {subs.map((s) => (
              <option key={s} value={s}>
                {subtypeLabel(mode as Mode, s, cats)}
              </option>
            ))}
          </select>
        )}
        {mode === 'transit' && <CategoryFilter value={catFilter} onChange={setCatFilter} categories={ds.categories} trips={ds.trips} />}
        <Input wrapCls="min-w-0 flex-1" placeholder={t('common.search')} value={q} onChange={setQ} />
      </div>
      {!list.length && <Empty>{t(ds.trips.some((x) => !x.deleted && modes.includes(x.mode)) ? 'list.noMatch' : 'list.empty')}</Empty>}
      {groups.map(([date, items]) => (
        <div key={date} className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-500">{f.date(date)}</h3>
          {items.map((tr) => {
            const [a, b] = tripEnds(tr)
            const unit = tr.vehicleUnitId ? units.get(tr.vehicleUnitId) : undefined
            const type = unit ? types.get(unit.vehicleTypeId) : undefined
            const driverId = tr.mode === 'car' && tr.carType === 'personal' ? tr.driverId : null
            const driver = driverId ? people.get(driverId) : undefined
            const companions = tr.companionIds.filter((id) => id !== driverId).map((id) => people.get(id)).filter(Boolean)
            // Actual times and duration are shown when both are known; with only one, the scheduled ones.
            const actual = tr.mode === 'transit' && !!tr.actualDeparture && !!tr.actualArrival
            const halfActual = tr.mode === 'transit' && !actual && !!(tr.actualDeparture || tr.actualArrival)
            const times = (actual ? [tr.actualDeparture, tr.actualArrival] : [tr.departureTime, tr.arrivalTime]).filter(Boolean).join('–')
            const minutes = halfActual ? tr.durationMin : elapsedMin(tr)
            const city = tr.mode !== 'transit' || sameText(tr.city, defaultCity) ? '' : tr.city
            const depDelay = tr.mode === 'transit' ? calcDelay(tr.departureTime, tr.actualDeparture) : null
            const details = [
              times,
              minutes != null && formatDuration(minutes),
              tr.mode === 'transit' &&
                (tr.delayMin != null
                  ? `${t('field.delay')}: ${f.delay(tr.delayMin)}`
                  : depDelay != null && `${t('flight.depDelay')}: ${f.delay(depDelay)}`),
              tr.distanceKm ? f.km(tr.distanceKm) : '',
              tr.mode === 'transit' ? [city, tr.company, tr.number].filter(Boolean).join(' ') : '',
              tr.mode === 'car' && tr.carType === 'taxi' && tr.company,
              [type?.manufacturer, type?.model, type?.bodyType && bodyTypeLabel(type.bodyType), unit?.licence && `(${unit.licence})`]
                .filter(Boolean)
                .join(' '),
              ...(tr.mode === 'transit' ? fields.map((x) => tr.extras?.[x.id] && `${x.name}: ${tr.extras[x.id]}`) : []),
              driver && `${t('form.driver')}: ${driver}`,
              companions.length > 0 && `${t('field.companions')}: ${companions.join(', ')}`,
            ]
            const notes = clip(tr.notes)
            const missing = tripMissing(tr, placeMap, cats)
            return (
              <Card key={tr.id} className="relative" onClick={() => onOpen(tr)}>
                {missing && <MissingBadge label={t('list.missing')} />}
                <div className={`flex items-start gap-2 ${missing ? 'pr-6' : ''}`}>
                  <TripBadge trip={tr} cats={cats} />
                  <span className="min-w-0 break-words font-medium">{a || b ? `${a || '?'} → ${b || '?'}` : '—'}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-slate-500">
                  {details.filter(Boolean).map((x, i) => (
                    <span key={i}>{x}</span>
                  ))}
                  {notes && (
                    <span className="min-w-0 break-words italic">{notes}</span>
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      ))}
    </div>
  )
}
