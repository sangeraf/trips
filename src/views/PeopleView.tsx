import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BarList, StatTiles, type RankBy } from '../components/BarList'
import { BusIcon, PlaneIcon } from '../components/Icons'
import { SortToggle } from '../components/SortToggle'
import { btnCls, btnDangerCls, btnGhostCls, Card, Empty, Field, inputCls, Section, Segmented } from '../components/ui'
import { deleteRecord, findPersonCollision, renamePerson } from '../db/repo'
import type { Dataset } from '../db/types'
import { useFormat, lineLabel } from '../i18n'
import { airlineKey, flightRouteKey, groupBy, groupFlights, lineKey, one, PEOPLE_SORTS, peopleStats, routeKey, sortPeople, type PeopleSortBy, type PersonStats } from '../lib/stats'

const PERSON_RANKS = ['count', 'time'] as const satisfies readonly RankBy[]

export function PeopleView({ ds }: { ds: Dataset }) {
  const { t } = useTranslation()
  const f = useFormat()
  const [openId, setOpenId] = useState<string | null>(null)
  const [sort, setSort] = useState<PeopleSortBy>('count')
  const stats = useMemo(() => peopleStats(ds.trips, ds.people, ds.flights), [ds.trips, ds.people, ds.flights])
  const open = stats.find((s) => s.person.id === openId)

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
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
                <span>
                  {t('mode.city')}: {s.perMode.city}
                </span>
                <span>
                  {t('mode.car')}: {s.perMode.car}
                </span>
                {s.perMode.long > 0 && (
                  <span>
                    {t('mode.long')}: {s.perMode.long}
                  </span>
                )}
                {s.driven > 0 && <span>{t('people.drove', { count: s.driven })}</span>}
              </div>
            </div>
            <div className="grid shrink-0 grid-cols-[auto_auto_auto] items-center gap-x-2 gap-y-1 text-sm tabular-nums text-slate-600 dark:text-slate-300">
              <span className="text-teal-700 dark:text-teal-400" title={t('people.trips')}>
                <BusIcon />
                <span className="sr-only">{t('people.trips')}</span>
              </span>
              <span className="text-right">{s.count}×</span>
              <span className="text-right">{f.hours(s.minutes)}</span>
              <span className="text-sky-700 dark:text-sky-400" title={t('people.flights')}>
                <PlaneIcon />
                <span className="sr-only">{t('people.flights')}</span>
              </span>
              <span className="text-right">{s.flights.count}×</span>
              <span className="text-right">{f.hours(s.flights.minutes)}</span>
            </div>
          </div>
        </Card>
      ))}
    </div>
  )
}

function PersonDetail({ s, ds, onBack }: { s: PersonStats; ds: Dataset; onBack: () => void }) {
  const { t } = useTranslation()
  const f = useFormat()
  const [name, setName] = useState(s.person.name)
  const [rank, setRank] = useState<RankBy>('count')
  const top = useMemo(() => {
    const trips = ds.trips.filter((x) => !x.deleted && x.companionIds.includes(s.person.id))
    return {
      lines: groupBy(trips, (x) => {
        const k = lineKey(x)
        return k ? one(k[0].key, lineLabel(x, t)) : null
      }),
      routes: groupBy(trips, routeKey),
    }
  }, [ds.trips, s.person.id, t])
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
        tiles={[
          { label: t('stats.trips'), value: String(s.count) },
          { label: t('people.tripTime'), value: f.hours(s.minutes) },
          { label: t('fstats.flights'), value: String(s.flights.count) },
          { label: t('people.flightTime'), value: f.hours(s.flights.minutes) },
        ]}
      />
      <Section title={t('stats.byMode')}>
        <Card className="text-sm">
          {t('mode.city')}: {s.perMode.city} · {t('mode.car')}: {s.perMode.car} · {t('mode.long')}: {s.perMode.long} · {t('people.driven')}:{' '}
          {s.driven}
          {s.first && <div className="mt-1 text-slate-500">{f.date(s.first)} – {f.date(s.last)}</div>}
        </Card>
      </Section>
      {(top.lines.length > 0 || top.routes.length > 0 || s.flights.count > 0) && (
        <Segmented
          value={rank}
          onChange={setRank}
          options={PERSON_RANKS.map((r) => ({ value: r, label: t(`stats.rankBy.${r}`) }))}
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
      {s.flights.count > 0 && (
        <>
          <Section title={`${t('fstats.routes')} · ${t('people.flights')}`}>
            <BarList by={rank} items={flights.routes} showKm />
          </Section>
          <Section title={`${t('fstats.airlines')} · ${t('people.flights')}`}>
            <BarList by={rank} items={flights.airlines} showKm />
          </Section>
        </>
      )}
      <Section title={t('common.edit')}>
        <Field label={t('people.name')}>
          <input className={inputCls} autoCapitalize="sentences" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <button className={btnCls} disabled={!name.trim() || name === s.person.name} onClick={save}>
            {t('common.save')}
          </button>
          <button className={btnGhostCls} onClick={onBack}>
            {t('common.cancel')}
          </button>
          {s.count === 0 && s.flights.count === 0 && (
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
