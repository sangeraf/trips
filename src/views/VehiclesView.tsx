import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BarList, StatTiles } from '../components/BarList'
import { SortToggle } from '../components/SortToggle'
import { btnCls, btnDangerCls, btnGhostCls, Card, Empty, Field, inputCls, Section, Segmented } from '../components/ui'
import { deleteRecord, findTypeCollision, findUnitCollision, updateVehicleType, updateVehicleUnit } from '../db/repo'
import { CITY_TYPES, LONG_TYPES, hasBodyType, plateKind, type Dataset, type Flight, type Mode, type Trip, type VehicleMode } from '../db/types'
import { bodyTypeFromText, bodyTypeLabel, carriageLabel, seatColorLabel, useFormat, subtypeLabel } from '../i18n'
import { useBackStep } from '../lib/back'
import { TripBadge } from './TripList'
import { avgMin, sortAgg, vehicleStats, type SortBy, type TypeStats, type UnitStats } from '../lib/stats'

type Openers = { onOpenTrip: (t: Trip) => void; onOpenFlight: (f: Flight) => void }

export function VehiclesView({ ds, onOpenTrip, onOpenFlight }: { ds: Dataset } & Openers) {
  const { t } = useTranslation()
  const f = useFormat()
  const [mode, setMode] = useState<VehicleMode>('city')
  const [openId, setOpenId] = useState<string | null>(null)
  const [typeSort, setTypeSort] = useState<SortBy>('count')
  const [unitSort, setUnitSort] = useState<SortBy>('count')
  const stats = useMemo(() => vehicleStats(ds), [ds])
  const open = stats.find((s) => s.type.id === openId)
  useBackStep(!!openId, () => setOpenId(null))
  if (open)
    return <TypeDetail s={open} all={stats} ds={ds} sort={unitSort} onSort={setUnitSort} onBack={() => setOpenId(null)} openers={{ onOpenTrip, onOpenFlight }} />

  const subtypes: string[] = mode === 'city' ? CITY_TYPES : mode === 'long' ? LONG_TYPES : ['']
  const ofMode = stats.filter((s) => s.type.mode === mode)
  return (
    <div className="space-y-4">
      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          { value: 'city' as const, label: t('mode.city') },
          { value: 'car' as const, label: t('mode.car') },
          { value: 'long' as const, label: t('mode.long') },
          { value: 'air' as const, label: t('mode.air') },
        ]}
      />
      {ofMode.length > 0 && <SortToggle value={typeSort} onChange={setTypeSort} />}
      {!ofMode.length && <Empty>{t('vehicles.empty')}</Empty>}
      {subtypes.map((sub) => {
        const list = sortAgg(
          ofMode.filter((s) => s.type.subtype === sub),
          typeSort,
        )
        if (!list.length) return null
        return (
          <Section key={sub} title={sub ? subtypeLabel(mode as Mode, sub) : t(`mode.${mode}`)}>
            {list.map((s) => (
              <Card key={s.key} onClick={() => setOpenId(s.type.id)}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">
                    {s.label || t('vehicles.unknownType')}
                    {s.type.bodyType && <span className="ml-2 text-sm font-normal text-slate-500">{bodyTypeLabel(s.type.bodyType)}</span>}
                  </span>
                  <span className="text-sm text-slate-500">{f.rank(s, typeSort)}</span>
                </div>
                <div className="mt-1 text-xs text-slate-500">{t(`vehicles.${plateKind(s.type.mode, s.type.subtype)}Count`, { count: s.units.filter((u) => u.unit.licence).length })}</div>
              </Card>
            ))}
          </Section>
        )
      })}
    </div>
  )
}

function TypeDetail({
  s,
  all,
  ds,
  sort,
  onSort,
  onBack,
  openers,
}: {
  s: TypeStats
  all: TypeStats[]
  ds: Dataset
  sort: SortBy
  onSort: (v: SortBy) => void
  onBack: () => void
  openers: Openers
}) {
  const { t } = useTranslation()
  const f = useFormat()
  const [manufacturer, setManufacturer] = useState(s.type.manufacturer)
  const [model, setModel] = useState(s.type.model)
  const [bodyText, setBodyText] = useState(bodyTypeLabel(s.type.bodyType))
  const [seen, setSeen] = useState(s.type.updatedAt)
  const [editing, setEditing] = useState(false)
  const reset = () => {
    setManufacturer(s.type.manufacturer)
    setModel(s.type.model)
    setBodyText(bodyTypeLabel(s.type.bodyType))
  }
  if (seen !== s.type.updatedAt) {
    setSeen(s.type.updatedAt)
    reset()
  }
  const cancel = () => {
    reset()
    setEditing(false)
  }
  useBackStep(editing, cancel)
  const isBus = hasBodyType(s.type.subtype)
  const bodyType = isBus ? bodyTypeFromText(bodyText) : ''
  const dirty = manufacturer !== s.type.manufacturer || model !== s.type.model || bodyType !== s.type.bodyType
  const kind = plateKind(s.type.mode, s.type.subtype)
  const save = async () => {
    const target = findTypeCollision(ds.vehicleTypes, s.type.id, manufacturer, model, bodyType)
    const name = [target?.manufacturer, target?.model, target?.bodyType && bodyTypeLabel(target.bodyType)].filter(Boolean).join(' ')
    if (target && !confirm(t('vehicles.confirmMerge', { name }))) return
    await updateVehicleType(s.type.id, manufacturer, model, bodyType)
    setEditing(false)
    if (target) onBack()
  }
  const siblings = all.filter((o) => o.type.mode === s.type.mode && o.type.subtype === s.type.subtype && o.type.id !== s.type.id)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <button className="text-teal-700 dark:text-teal-400" onClick={onBack}>
          ← {t('nav.vehicles')}
        </button>
        {!editing && (
          <button type="button" className={btnGhostCls} onClick={() => setEditing(true)}>
            {t('common.edit')}
          </button>
        )}
      </div>
      <h1 className="text-xl font-semibold">
        {s.label || t('vehicles.unknownType')}
        <span className="ml-2 text-sm font-normal text-slate-500">
          {[s.type.subtype ? subtypeLabel(s.type.mode as Mode, s.type.subtype) : t(`mode.${s.type.mode}`), s.type.bodyType && bodyTypeLabel(s.type.bodyType)]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </h1>
      <StatTiles
        tiles={[
          { label: t('stats.trips'), value: String(s.count) },
          { label: t('stats.time'), value: f.hours(s.minutes) },
          { label: t('stats.avg'), value: avgMin(s) == null ? '—' : f.avg(avgMin(s)!) },
          s.type.mode === 'car' || s.type.mode === 'air'
            ? { label: t('stats.distance'), value: f.km(s.km) }
            : { label: t('vehicles.lines'), value: String(s.lines.length) },
        ]}
      />
      {s.first && (
        <p className="text-sm text-slate-500">
          {t('vehicles.used')}: {f.date(s.first)} – {f.date(s.last)}
        </p>
      )}

      {editing && (
        <Section title={t('vehicles.editType')}>
          <p className="text-xs text-slate-500">{t('vehicles.editTypeHint')}</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('field.manufacturer')}>
              <input className={inputCls} autoCapitalize="sentences" value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} />
            </Field>
            <Field label={t('field.model')}>
              <input className={inputCls} autoCapitalize="sentences" value={model} onChange={(e) => setModel(e.target.value)} />
            </Field>
            {isBus && (
              <Field label={t('field.bodyType')}>
                <input className={inputCls} autoCapitalize="sentences" list="body-types" value={bodyText} onChange={(e) => setBodyText(e.target.value)} />
                <datalist id="body-types">
                  {[...new Set(all.filter((o) => o.type.bodyType).map((o) => bodyTypeLabel(o.type.bodyType)).concat([t('bodyType.standard'), t('bodyType.articulated')]))].map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </Field>
            )}
          </div>
          <div className="flex gap-2">
            <button className={btnCls} disabled={!dirty} onClick={save}>
              {t('common.save')}
            </button>
            <button className={btnGhostCls} onClick={cancel}>
              {t('common.cancel')}
            </button>
            {s.count === 0 && (
              <button
                className={`${btnDangerCls} ml-auto`}
                onClick={async () => {
                  await deleteRecord('vehicleTypes', s.type.id)
                  onBack()
                }}
              >
                {t('common.delete')}
              </button>
            )}
          </div>
        </Section>
      )}

      {(s.units.length > 0 || s.lines.length > 0) && <SortToggle value={sort} onChange={onSort} />}

      {s.type.mode !== 'car' && s.lines.length > 0 && (
        <Section title={t(s.type.mode === 'air' ? 'vehicles.routes' : 'stats.topLines')}>
          <BarList items={s.lines} by={sort === 'abc' ? 'count' : sort} />
        </Section>
      )}

      <Section title={t(`vehicles.${kind}s`)}>
        {sortAgg(s.units, sort).map((u) => (
          <UnitRow key={`${u.key}:${u.unit.updatedAt}`} u={u} ds={ds} siblings={siblings} kind={kind} sort={sort} openers={openers} />
        ))}
      </Section>
    </div>
  )
}

const RECENT_STEP = 10
type Recent = { trip: Trip; flight?: undefined } | { flight: Flight; trip?: undefined }

function UnitRow({
  u,
  ds,
  siblings,
  kind,
  sort,
  openers,
}: {
  u: UnitStats
  ds: Dataset
  siblings: TypeStats[]
  kind: 'licence' | 'reg' | 'registration'
  sort: SortBy
  openers: Openers
}) {
  const { t } = useTranslation()
  const f = useFormat()
  const [editing, setEditing] = useState(false)
  const [shown, setShown] = useState(0)
  const [licence, setLicence] = useState(u.unit.licence)
  const [typeId, setTypeId] = useState(u.unit.vehicleTypeId)

  const none = t(`vehicles.no${kind === 'reg' ? 'Reg' : kind === 'registration' ? 'Registration' : 'Licence'}`)
  const save = async () => {
    const target = findUnitCollision(ds.vehicleUnits, u.unit.id, typeId, licence)
    if (target && !confirm(t('vehicles.confirmMergeLicence', { name: target.licence || none }))) return
    await updateVehicleUnit(u.unit.id, { licence, vehicleTypeId: typeId })
    setEditing(false)
  }
  const cancel = () => {
    setLicence(u.unit.licence)
    setTypeId(u.unit.vehicleTypeId)
    setEditing(false)
  }
  useBackStep(editing, cancel)
  const recent = useMemo(() => {
    if (!shown) return []
    const mine = <T extends { vehicleUnitId: string | null; deleted?: boolean }>(list: T[]) => list.filter((x) => !x.deleted && x.vehicleUnitId === u.unit.id)
    const rec = (r: Recent) => (r.trip ?? r.flight)
    return [...mine(ds.trips).map((trip): Recent => ({ trip })), ...mine(ds.flights).map((flight): Recent => ({ flight }))].sort(
      (a, b) => rec(b).date.localeCompare(rec(a).date) || rec(b).createdAt - rec(a).createdAt,
    )
  }, [shown, ds.trips, ds.flights, u.unit.id])

  return (
    <Card>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={shown > 0}
          className="flex min-w-0 flex-1 items-baseline justify-between gap-2 text-left"
          onClick={() => setShown(shown ? 0 : RECENT_STEP)}
        >
          <span className="font-mono font-medium">{u.unit.licence || none}</span>
          <span className="text-sm text-slate-500">{f.rank(u, sort)}</span>
        </button>
        {!editing && (
          <button type="button" className="-my-1 shrink-0 rounded-md px-2 py-1 text-sm font-medium text-teal-700 dark:text-teal-400" onClick={() => setEditing(true)}>
            {t('common.edit')}
          </button>
        )}
      </div>
      {u.first && (
        <div className="text-xs text-slate-500">
          {f.date(u.first)} – {f.date(u.last)}
        </div>
      )}
      {[
        { title: t('field.seatColor'), items: u.seatColors, label: seatColorLabel },
        { title: t('field.carriage'), items: u.carriages, label: carriageLabel },
        { title: t('vehicles.airlines'), items: u.airlines, label: (x: string) => x },
        { title: t('vehicles.routes'), items: u.routes, label: (x: string) => x },
      ]
        .filter((g) => g.items.length > 0)
        .map((g) => (
          <div key={g.title} className="mt-1 text-sm">
            <span className="text-slate-500">{g.title}: </span>
            {g.items.map((a) => `${g.label(a.label)} ${f.rank(a, sort)}`).join(' / ')}
          </div>
        ))}
      {shown > 0 && (
        <div className="mt-2 space-y-1 border-t border-slate-200 pt-2 dark:border-slate-700">
          <h4 className="text-xs font-semibold text-slate-500">{t('vehicles.recent')}</h4>
          {!recent.length && <p className="text-sm text-slate-500">{t('vehicles.noRecent')}</p>}
          {recent.slice(0, shown).map((r) =>
            r.trip ? (
              <button
                key={r.trip.id}
                type="button"
                className="flex w-full items-start gap-2 rounded-md py-1 text-left text-sm active:bg-slate-100 dark:active:bg-slate-700"
                onClick={() => openers.onOpenTrip(r.trip)}
              >
                <span className="shrink-0 whitespace-nowrap text-slate-500">{f.date(r.trip.date)}</span>
                <TripBadge trip={r.trip} />
                <span className="min-w-0 break-words">{tripEnds(r.trip)}</span>
              </button>
            ) : (
              <button
                key={r.flight.id}
                type="button"
                className="flex w-full items-start gap-2 rounded-md py-1 text-left text-sm active:bg-slate-100 dark:active:bg-slate-700"
                onClick={() => openers.onOpenFlight(r.flight)}
              >
                <span className="shrink-0 whitespace-nowrap text-slate-500">{f.date(r.flight.date)}</span>
                <span className="min-w-0 break-words">
                  {[r.flight.flightNumber, `${r.flight.from || '?'} → ${r.flight.to || '?'}`].filter(Boolean).join(' · ')}
                </span>
              </button>
            ),
          )}
          {recent.length > shown && (
            <button type="button" className="text-sm font-medium text-teal-700 dark:text-teal-400" onClick={() => setShown(shown + RECENT_STEP)}>
              {t('vehicles.more')}
            </button>
          )}
        </div>
      )}
      {editing && (
        <div className="mt-3 space-y-2">
          <Field label={t(`field.${kind}`)}>
            <input className={inputCls} value={licence} onChange={(e) => setLicence(e.target.value)} />
          </Field>
          {siblings.length > 0 && (
            <Field label={t('vehicles.moveTo')}>
              <select className={inputCls} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                <option value={u.unit.vehicleTypeId}>{t('vehicles.keepType')}</option>
                {siblings.map((o) => (
                  <option key={o.type.id} value={o.type.id}>
                    {[o.label || t('vehicles.unknownType'), o.type.bodyType && bodyTypeLabel(o.type.bodyType)].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <div className="flex gap-2">
            <button className={btnCls} onClick={save}>
              {t('common.save')}
            </button>
            <button className={btnGhostCls} onClick={cancel}>
              {t('common.cancel')}
            </button>
            {u.count === 0 && (
              <button className={`${btnDangerCls} ml-auto`} onClick={() => deleteRecord('vehicleUnits', u.unit.id)}>
                {t('common.delete')}
              </button>
            )}
          </div>
        </div>
      )}
    </Card>
  )
}

function tripEnds(tr: Trip) {
  const [a, b] = tr.mode === 'car' ? [tr.startPlace, tr.endPlace] : [tr.from, tr.to]
  return a || b ? `${a || '?'} → ${b || '?'}` : '—'
}
