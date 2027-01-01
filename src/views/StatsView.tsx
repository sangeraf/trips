import { stopMap } from '../lib/stops'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BarList, StatTiles, type RankBy } from '../components/BarList'
import { ColumnChart } from '../components/ColumnChart'
import { PeriodPicker } from '../components/PeriodPicker'
import { PieChart } from '../components/PieChart'
import { Pair, Tile } from '../components/StatBlocks'
import { Card, Section, Segmented } from '../components/ui'
import { CAR_TYPES, hasBodyType, LEVELS, type Dataset, type Level, type Mode } from '../db/types'
import { bodyTypeLabel, categoryLabel, lineLabel, subtypeLabel, useFormat } from '../i18n'
import { categoryMap, matchesCategory, sortedCategories } from '../lib/categories'
import { liveFields } from '../lib/extras'
import { avgMin, byMonth, byWeekday, delayStats, ON_TIME_MIN, filterTrips, extraStats, groupBy, lineKey, one, placeKeys, rankValue, routeKey, STATS_RANKS, subtypeOf, summarize, type Agg } from '../lib/stats'
import { normalize } from '../lib/text'
import { usePeriod } from '../lib/usePeriod'

const DIST_RANKS = ['count', 'time', 'distance'] as const satisfies readonly RankBy[]
type DistRank = (typeof DIST_RANKS)[number]
const pairs = <T,>(xs: T[]): T[][] => xs.reduce<T[][]>((out, x, i) => (i % 2 ? (out[out.length - 1].push(x), out) : [...out, [x]]), [])
const OTHER_RANKS = ['count', 'time'] as const satisfies readonly RankBy[]

/** Statistics of the trips of `modes`; with several, a picker narrows them to one. */
export function StatsView({ ds, modes }: { ds: Dataset; modes: Mode[] }) {
  const { t } = useTranslation()
  const f = useFormat()
  const period = usePeriod(useMemo(() => ds.trips.filter((x) => !x.deleted && modes.includes(x.mode)).map((x) => x.date), [ds.trips, modes]))
  const { from, to } = period
  const [mode, setMode] = useState<Mode | ''>(modes.length === 1 ? modes[0] : '')
  /** A car type, or a transit category. */
  const [sub, setSub] = useState('')
  const [level, setLevel] = useState<Level | ''>('')
  const [dist, setDist] = useState<DistRank>('count')
  const [rank, setRank] = useState<RankBy>('count')
  const [otherBy, setOtherBy] = useState<(typeof OTHER_RANKS)[number]>('count')
  const cats = useMemo(() => categoryMap(ds.categories), [ds.categories])
  const transit = mode === 'transit'

  const chooseMode = (m: Mode | '') => {
    if (m !== mode) {
      setSub('')
      setLevel('')
    }
    setMode(m)
  }
  const chooseLevel = (l: Level | '') => {
    setLevel(l)
    setSub('')
  }
  const levelCats = useMemo(
    () => sortedCategories(ds.categories, ds.trips, (c) => categoryLabel(c, t)).filter((c) => c.level === level),
    [ds.categories, ds.trips, level, t],
  )

  const stopGroups = useMemo(() => stopMap(ds.stops), [ds.stops])
  const fields = useMemo(() => liveFields(ds.fields), [ds.fields])
  const s = useMemo(() => {
    const trips = filterTrips(ds.trips, { from, to, mode }).filter(
      (x) => modes.includes(x.mode) && (x.mode === 'car' ? !sub || x.carType === sub : matchesCategory({ level, category: sub }, cats, x.categoryId)),
    )
    const city = trips.filter((x) => x.mode === 'transit')
    const unitType = new Map(ds.vehicleUnits.map((u) => [u.id, u.vehicleTypeId]))
    const types = new Map(ds.vehicleTypes.map((v) => [v.id, v]))
    return {
      total: summarize(trips),
      months: byMonth(trips),
      weekdays: byWeekday(trips),
      types: !mode
        ? groupBy(trips, (x) => one(x.mode, t(`mode.${x.mode}`)))
        : transit && !level
          ? groupBy(trips, (x) => (x.mode === 'transit' ? one(cats.get(x.categoryId)?.level ?? '?', t(`level.${cats.get(x.categoryId)?.level ?? 'city'}`)) : null))
          : groupBy(trips, (x) => one(`${x.mode}|${subtypeOf(x)}`, subtypeLabel(x.mode, subtypeOf(x), cats))),
      cities: groupBy(city, (x) => (x.mode === 'transit' && x.city ? one(x.city.toLowerCase(), x.city) : null)),
      places: groupBy(trips, (t) => placeKeys(t, stopGroups)),
      companies: groupBy(trips, (x) =>
        x.mode === 'car' && x.carType === 'taxi' && x.company
          ? one(`car|${normalize(x.company)}`, x.company)
          : x.mode === 'transit' && x.company
            ? one(`transit|${normalize(x.company)}`, x.company)
            : null,
      ),
      lines: groupBy(trips, (x) => {
        const k = lineKey(x)
        return k ? one(k[0].key, lineLabel(x, cats, t)) : null
      }),
      routes: groupBy(trips, (t) => routeKey(t, stopGroups)),
      bodyTypes: groupBy(city, (x) => {
        if (x.mode !== 'transit' || !x.vehicleUnitId) return null
        const vt = types.get(unitType.get(x.vehicleUnitId) ?? '')
        return vt?.bodyType && hasBodyType(vt.pool)
          ? one(`${vt.pool}|${normalize(vt.bodyType)}`, `${t(`pool.${vt.pool}`)} · ${bodyTypeLabel(vt.bodyType)}`)
          : null
      }),
      extras: extraStats(city, fields.map((x) => x.id)),
      delays: delayStats(
        trips.filter((x) => x.mode === 'transit'),
        (x) => lineLabel(x, cats, t),
      ),
    }
  }, [ds.trips, ds.vehicleUnits, ds.vehicleTypes, fields, modes, from, to, mode, transit, sub, level, cats, t, stopGroups])
  const hasKm = s.total.km > 0
  if (!hasKm && dist === 'distance') setDist('count')
  if (!hasKm && rank === 'distance') setRank('count')

  const none = <p className="text-sm text-slate-500">{t('stats.none')}</p>
  const distFormat = (v: number) => (dist === 'count' ? String(v) : dist === 'time' ? f.hours(v) : f.km(v))
  const distValue = (a: Agg) => rankValue(a, dist)
  const multiYear = new Set(s.months.map((m) => m.key.slice(0, 4))).size > 1
  const other = (items: Agg[]) => items.map((a) => ({ label: a.label, value: rankValue(a, otherBy) }))
  const fieldName = (id: string) => fields.find((x) => x.id === id)?.name ?? ''
  const otherFormat = (v: number) => (otherBy === 'count' ? String(v) : f.hours(v))
  const heading = (text: string) => <h3 className="text-xs font-semibold text-slate-500">{text}</h3>
  const row = (count: number, label: string, items: Agg[], opts: { countOnly?: boolean } = {}) => (
    <Pair narrow merged>
      <Tile value={String(count)} label={label} />
      <BarList items={rank === 'distance' && !opts.countOnly ? items.filter((a) => a.km > 0) : items} by={rank} showKm={hasKm} countOnly={opts.countOnly} />
    </Pair>
  )

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <PeriodPicker period={period} />
        {modes.length > 1 && (
          <Segmented
            value={mode}
            onChange={chooseMode}
            options={[{ value: '' as const, label: t('common.allModes') }, ...modes.map((m) => ({ value: m, label: t(`mode.${m}`) }))]}
          />
        )}
        {mode === 'car' && (
          <Segmented
            value={sub}
            onChange={setSub}
            options={[{ value: '', label: t('common.allTypes') }, ...CAR_TYPES.map((k) => ({ value: k, label: subtypeLabel(mode, k, cats) }))]}
          />
        )}
        {transit && (
          <Segmented
            value={level}
            onChange={chooseLevel}
            options={[{ value: '' as const, label: t('common.allTypes') }, ...LEVELS.map((l) => ({ value: l, label: t(`level.${l}`) }))]}
          />
        )}
        {transit && level && levelCats.length > 1 && (
          <Segmented
            value={sub}
            onChange={setSub}
            options={[{ value: '', label: t('common.allTypes') }, ...levelCats.map((c) => ({ value: c.id, label: categoryLabel(c, t) }))]}
          />
        )}
      </div>

      <StatTiles
        tiles={[
          { label: t('stats.trips'), value: String(s.total.count) },
          { label: t('stats.time'), value: f.hours(s.total.minutes) },
          { label: t('stats.avg'), value: avgMin(s.total) == null ? '—' : f.avg(avgMin(s.total)!) },
          ...(hasKm ? [{ label: t('stats.distance'), value: f.km(s.total.km) }] : []),
        ]}
      />

      <Section title={t('fstats.distribution')}>
        <div className="space-y-3">
          <Segmented
            value={dist}
            onChange={setDist}
            options={DIST_RANKS.filter((r) => hasKm || r !== 'distance').map((r) => ({ value: r, label: t(`stats.rankBy.${r}`) }))}
          />
          {!s.total.count ? (
            none
          ) : (
            <>
              {heading(t('stats.perMonth'))}
              <ColumnChart
                bars={s.months.map((m, i) => ({
                  agg: m,
                  label: f.month(m.key),
                  sub: multiYear ? (i === 0 || s.months[i - 1].key.slice(0, 4) !== m.key.slice(0, 4) ? m.key.slice(0, 4) : '') : undefined,
                }))}
                value={distValue}
                format={(a) => distFormat(distValue(a))}
              />
              {heading(t('stats.perWeekday'))}
              <ColumnChart
                bars={s.weekdays.map((d, i) => ({ agg: d, label: f.weekday(i) }))}
                value={distValue}
                format={(a) => distFormat(distValue(a))}
              />
              {!sub && (
                <>
                  {heading(t(mode ? 'stats.bySubtype' : 'stats.byMode'))}
                  <PieChart full slices={s.types.map((a) => ({ label: a.label, value: distValue(a) }))} format={distFormat} />
                </>
              )}
            </>
          )}
        </div>
      </Section>

      {mode && (
        <>
          <Section title={t('stats.places')}>
            <div className="space-y-2">
              {transit && row(s.cities.length, t('stats.topCities'), s.cities, { countOnly: true })}
              {row(s.places.length, t(transit ? 'stats.stops' : 'stats.placeCount'), s.places, { countOnly: true })}
            </div>
          </Section>

          <Section title={t('fstats.tops')}>
            <div className="space-y-2">
              <Segmented
                value={rank}
                onChange={setRank}
                options={STATS_RANKS.filter((r) => hasKm || r !== 'distance').map((r) => ({ value: r, label: t(`stats.rankBy.${r}`) }))}
              />
              {s.companies.length > 0 && sub !== 'personal' && row(s.companies.length, t('stats.companies'), s.companies)}
              {mode !== 'car' && row(s.lines.length, t('stats.lines'), s.lines)}
              {row(s.routes.length, t('stats.routes'), s.routes)}
            </div>
          </Section>

          {transit && (s.bodyTypes.length > 0 || s.extras.length > 0) && (
            <Section title={t('stats.other')}>
              <div className="space-y-2">
                <Segmented
                  value={otherBy}
                  onChange={setOtherBy}
                  options={OTHER_RANKS.map((r) => ({ value: r, label: t(`stats.rankBy.${r}`) }))}
                />
                {s.bodyTypes.length > 0 && <PieChart full title={t('stats.bodyTypes')} slices={other(s.bodyTypes)} format={otherFormat} />}
                {pairs(s.extras).map((pair) =>
                  pair.length === 2 ? (
                    <Pair merged key={pair[0].id}>
                      {pair.map((x) => (
                        <PieChart key={x.id} title={fieldName(x.id)} slices={other(x.items)} format={otherFormat} />
                      ))}
                    </Pair>
                  ) : (
                    <PieChart full key={pair[0].id} title={fieldName(pair[0].id)} slices={other(pair[0].items)} format={otherFormat} />
                  ),
                )}
              </div>
            </Section>
          )}

          {transit && s.delays.count > 0 && (
            <>
              <Section title={t('stats.delays')}>
                <StatTiles
                  tiles={[
                    { label: t('stats.avgDelay'), value: f.delay(Math.round(s.delays.avg * 10) / 10) },
                    { label: t('stats.onTime', { n: ON_TIME_MIN }), value: `${Math.round((s.delays.onTime / s.delays.count) * 100)}%` },
                    { label: t('stats.maxDelay'), value: f.delay(s.delays.max) },
                  ]}
                />
              </Section>
              <Section title={t('stats.delayByLine')}>
                {s.delays.byLine.length > 0 ? (
                  <div className="space-y-1">
                    {s.delays.byLine.slice(0, 5).map((l) => (
                      <Card key={l.key} className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="min-w-0 break-words">{l.label}</span>
                        <span className="shrink-0 text-slate-500">
                          {l.count}× · Ø {f.delay(Math.round(l.avg * 10) / 10)}
                        </span>
                      </Card>
                    ))}
                  </div>
                ) : (
                  none
                )}
              </Section>
            </>
          )}
        </>
      )}
    </div>
  )
}
