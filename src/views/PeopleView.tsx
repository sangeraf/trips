import { categoryMap } from '../lib/categories'
import { stopMap } from '../lib/stops'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BarList, StatTiles, type RankBy } from '../components/BarList'
import { BusIcon, CarIcon, PlaneIcon } from '../components/Icons'
import { SortToggle } from '../components/SortToggle'
import { Input } from '../components/Input'
import { btnCls, btnDangerCls, btnGhostCls, Card, Empty, Field, Section, Segmented } from '../components/ui'
import { deleteRecord, findPersonCollision, renamePerson } from '../db/repo'
import type { Dataset } from '../db/types'
import { useFormat, lineLabel } from '../i18n'
import { useBackStep } from '../lib/back'
import { airlineKey, flightRouteKey, groupBy, groupFlights, lineKey, one, PEOPLE_SORTS, peopleStats, RANKS, routeKey, sortPeople, type PeopleSortBy, type PersonStats } from '../lib/stats'


function useModeLine() {
  const { t } = useTranslation()
  return (s: PersonStats) =>
    (
      [
        [t('mode.transit'), s.perMode.transit],
        [t('people.driven'), s.driven],
      ] as const
    )
      .filter(([, n]) => n > 0)
      .map(([label, n]) => `${label}: ${n}`)
      .join(' · ')
}

export function PeopleView({ ds }: { ds: Dataset }) {
  const { t } = useTranslation()
  const modeLine = useModeLine()
  const f = useFormat()
  const [openId, setOpenId] = useState<string | null>(null)
  const [sort, setSort] = useState<PeopleSortBy>('count')
  const stats = useMemo(() => peopleStats(ds.trips, ds.people, ds.flights), [ds.trips, ds.people, ds.flights])
  const open = stats.find((s) => s.person.id === openId)
  useBackStep(!!openId, () => setOpenId(null))

  if (open) return <PersonDetail s={open} ds={ds} onBack={() => setOpenId(null)} />
  if (!stats.length) return <Empty>{t('people.empty')}</Empty>
  return (
    <div className="space-y-2">
      <SortToggle value={sort} onChange={setSort} options={PEOPLE_SORTS} />
      {sortPeople(stats, sort).map((s) => (
        <Card key={s.key} onClick={() => setOpenId(s.person.id)}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="break-words text-lg font-semibold">{s.person.name}</div>
              {(s.count > 0 || s.driven > 0) && <div className="mt-0.5 text-xs text-slate-500">{modeLine(s)}</div>}
            </div>
            <div className="grid shrink-0 grid-cols-[auto_auto] items-center gap-x-2 gap-y-1 text-sm tabular-nums text-slate-600 dark:text-slate-300">
              {s.count > 0 && (
                <>
                  <span className="text-teal-700 dark:text-teal-400" title={t('people.trips')}>
                    <BusIcon />
                    <span className="sr-only">{t('people.trips')}</span>
                  </span>
                  <span className="text-right">{f.rank(s, sort)}</span>
                </>
              )}
              {s.cars.count > 0 && (
                <>
                  <span className="text-amber-600 dark:text-amber-400" title={t('people.cars')}>
                    <CarIcon />
                    <span className="sr-only">{t('people.cars')}</span>
                  </span>
                  <span className="text-right">{f.rank(s.cars, sort)}</span>
                </>
              )}
              {s.flights.count > 0 && (
                <>
                  <span className="text-sky-700 dark:text-sky-400" title={t('people.flights')}>
                    <PlaneIcon />
                    <span className="sr-only">{t('people.flights')}</span>
                  </span>
                  <span className="text-right">{f.rank(s.flights, sort)}</span>
                </>
              )}
            </div>
          </div>
        </Card>
      ))}
    </div>
  )
}

function PersonDetail({ s, ds, onBack }: { s: PersonStats; ds: Dataset; onBack: () => void }) {
  const { t } = useTranslation()
  const modeLine = useModeLine()
  const f = useFormat()
  const [first, last] = [[s.first, s.last, s.cars.first, s.cars.last].filter(Boolean).sort()].map((d) => [d[0], d.at(-1)])[0]
  const [name, setName] = useState(s.person.name)
  const [seen, setSeen] = useState(s.person.updatedAt)
  if (seen !== s.person.updatedAt) {
    setSeen(s.person.updatedAt)
    setName(s.person.name)
  }
  const [rank, setRank] = useState<RankBy>('count')
  const stopGroups = useMemo(() => stopMap(ds.stops), [ds.stops])
  const cats = useMemo(() => categoryMap(ds.categories), [ds.categories])
  const top = useMemo(() => {
    const trips = ds.trips.filter((x) => !x.deleted && x.mode !== 'car' && x.companionIds.includes(s.person.id))
    return {
      lines: groupBy(trips, (x) => {
        const k = lineKey(x)
        return k ? one(k[0].key, lineLabel(x, cats, t)) : null
      }),
      routes: groupBy(trips, (t) => routeKey(t, stopGroups)),
    }
  }, [ds.trips, s.person.id, t, stopGroups, cats])
  const cars = useMemo(() => {
    const list = ds.trips.filter(
      (x) => !x.deleted && x.mode === 'car' && (x.companionIds.includes(s.person.id) || (x.carType === 'personal' && x.driverId === s.person.id)),
    )
    const units = new Map(ds.vehicleUnits.map((u) => [u.id, u]))
    const types = new Map(ds.vehicleTypes.map((v) => [v.id, v]))
    return {
      routes: groupBy(list, (t) => routeKey(t, stopGroups)),
      vehicles: groupBy(list, (x) => {
        const unit = x.vehicleUnitId ? units.get(x.vehicleUnitId) : undefined
        const type = unit ? types.get(unit.vehicleTypeId) : undefined
        const label = [type?.manufacturer, type?.model, unit?.licence && `(${unit.licence})`].filter(Boolean).join(' ')
        return unit && label ? one(unit.id, label) : null
      }),
    }
  }, [ds.trips, ds.vehicleUnits, ds.vehicleTypes, s.person.id, stopGroups])
  const flights = useMemo(() => {
    const list = ds.flights.filter((x) => !x.deleted && x.companionIds.includes(s.person.id))
    return { routes: groupFlights(list, flightRouteKey), airlines: groupFlights(list, airlineKey) }
  }, [ds.flights, s.person.id])
  const save = async () => {
    const target = findPersonCollision(ds.people, s.person.id, name)
    if (target && !confirm(t('people.confirmMerge', { name: target.name }))) return
    await renamePerson(s.person.id, name)
    if (target) onBack()
  }
  return (
    <div className="space-y-4">
      <button className="text-teal-700 dark:text-teal-400" onClick={onBack}>
        ← {t('nav.people')}
      </button>
      <h1 className="text-xl font-semibold">{s.person.name}</h1>
      <StatTiles
        paired
        tiles={[
          ...(s.count > 0 || (!s.cars.count && !s.flights.count)
            ? [
                { label: t('stats.trips'), value: String(s.count) },
                { label: t('people.tripTime'), value: f.hours(s.minutes) },
              ]
            : []),
          ...(s.cars.count > 0
            ? [
                { label: t('people.cars'), value: String(s.cars.count) },
                { label: t('people.carTime'), value: f.hours(s.cars.minutes) },
              ]
            : []),
          ...(s.flights.count > 0
            ? [
                { label: t('fstats.flights'), value: String(s.flights.count) },
                { label: t('people.flightTime'), value: f.hours(s.flights.minutes) },
              ]
            : []),
        ]}
      />
      {(s.count > 0 || s.driven > 0) && (
        <Section title={t('stats.byMode')}>
          <Card className="text-sm">
            {modeLine(s)}
            {first && <div className="mt-1 text-slate-500">{f.date(first)} – {f.date(last!)}</div>}
          </Card>
        </Section>
      )}
      {(top.lines.length > 0 || top.routes.length > 0 || s.cars.count > 0 || s.flights.count > 0) && (
        <Segmented
          value={rank}
          onChange={setRank}
          options={RANKS.map((r) => ({ value: r, label: t(`stats.rankBy.${r}`) }))}
        />
      )}
      {top.lines.length > 0 && (
        <Section title={t('stats.topLines')}>
          <BarList by={rank} items={top.lines} />
        </Section>
      )}
      {top.routes.length > 0 && (
        <Section title={t('stats.topRoutes')}>
          <BarList by={rank} items={top.routes} showKm />
        </Section>
      )}
      {s.cars.count > 0 && (
        <>
          <Section title={`${t('vehicles.routes')} · ${t('people.cars')}`}>
            <BarList by={rank} items={cars.routes} showKm />
          </Section>
          {cars.vehicles.length > 0 && (
            <Section title={`${t('nav.vehicles')} · ${t('people.cars')}`}>
              <BarList by={rank} items={cars.vehicles} showKm />
            </Section>
          )}
        </>
      )}
      {s.flights.count > 0 && (
        <>
          <Section title={`${t('vehicles.routes')} · ${t('people.flights')}`}>
            <BarList by={rank} items={flights.routes} showKm />
          </Section>
          <Section title={`${t('vehicles.airlines')} · ${t('people.flights')}`}>
            <BarList by={rank} items={flights.airlines} showKm />
          </Section>
        </>
      )}
      <Section title={t('common.edit')}>
        <Field label={t('people.name')}>
          <Input autoCapitalize="sentences" value={name} onChange={setName} />
        </Field>
        <div className="flex gap-2">
          <button className={btnCls} disabled={!name.trim() || name === s.person.name} onClick={save}>
            {t('common.save')}
          </button>
          <button className={btnGhostCls} onClick={onBack}>
            {t('common.cancel')}
          </button>
          {s.count === 0 && s.cars.count === 0 && s.driven === 0 && s.flights.count === 0 && (
            <button
              className={`${btnDangerCls} ml-auto`}
              onClick={async () => {
                await deleteRecord('people', s.person.id)
                onBack()
              }}
            >
              {t('common.delete')}
            </button>
          )}
        </div>
      </Section>
    </div>
  )
}
