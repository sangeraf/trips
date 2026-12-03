import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BarList, StatTiles, type RankBy } from '../components/BarList'
import { ColumnChart, type Bar } from '../components/ColumnChart'
import { PieChart } from '../components/PieChart'
import { Card, Field, inputCls, Section, Segmented } from '../components/ui'
import { hasBodyType, type Dataset, type Mode } from '../db/types'
import { bodyTypeLabel, carriageLabel, lineLabel, seatColorLabel, subtypeLabel, useFormat } from '../i18n'
import { avgMin, byMonth, byWeekday, delayStats, ON_TIME_MIN, filterTrips, groupBy, lineKey, one, placeKeys, rankValue, routeKey, STATS_RANKS, subtypeOf, summarize, type Agg } from '../lib/stats'
import { presetRange, type Preset } from '../lib/range'
import { normalize } from '../lib/text'

export function StatsView({ ds }: { ds: Dataset }) {
  const { t } = useTranslation()
  const f = useFormat()
  const [preset, setPreset] = useState<Preset>('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const [mode, setMode] = useState<Mode | ''>('')
  const [rank, setRank] = useState<RankBy>('count')
  const { from, to } = preset === 'custom' ? custom : presetRange(preset)
  const byDistance = rank === 'distance'

  const chooseMode = (m: Mode | '') => {
    setMode(m)
    if (m === 'city' && rank === 'distance') setRank('count')
  }

  const s = useMemo(() => {
    const all = filterTrips(ds.trips, { from, to, mode })
    const trips = byDistance ? all.filter((x) => x.mode !== 'city') : all
    const city = trips.filter((x) => x.mode === 'city')
    const car = trips.filter((x) => x.mode === 'car')
    const long = trips.filter((x) => x.mode === 'long')
    const unitType = new Map(ds.vehicleUnits.map((u) => [u.id, u.vehicleTypeId]))
    const types = new Map(ds.vehicleTypes.map((v) => [v.id, v]))
    const lines = (list: typeof trips) =>
      groupBy(list, (x) => {
        const k = lineKey(x)
        return k ? one(k[0].key, lineLabel(x, t)) : null
      })
    return {
      total: summarize(trips),
      months: byMonth(trips),
      weekdays: byWeekday(trips),
      modes: groupBy(trips, (x) => one(x.mode, t(`mode.${x.mode}`))),
      subtypes: groupBy(trips, (x) => one(`${x.mode}|${subtypeOf(x)}`, subtypeLabel(x.mode, subtypeOf(x)))),
      routes: groupBy(trips, routeKey),
      places: groupBy(trips, placeKeys),
      taxiCompanies: groupBy(car, (x) =>
        x.mode === 'car' && x.carType === 'taxi' && x.company ? one(x.company.toLowerCase(), x.company) : null,
      ),
      cities: groupBy(city, (x) => (x.mode === 'city' && x.city ? one(x.city.toLowerCase(), x.city) : null)),
      cityLines: lines(city),
      bodyTypes: groupBy(city, (x) => {
        if (x.mode !== 'city' || !hasBodyType(x.transitType) || !x.vehicleUnitId) return null
        const vt = types.get(unitType.get(x.vehicleUnitId) ?? '')
        return vt?.bodyType
          ? one(`${x.transitType}|${normalize(vt.bodyType)}`, `${t(`cityTypeShort.${x.transitType}`)} · ${bodyTypeLabel(vt.bodyType)}`)
          : null
      }),
      carriages: groupBy(city, (x) =>
        x.mode === 'city' && x.transitType === 'commuter' && x.carriage ? one(normalize(x.carriage), carriageLabel(x.carriage)) : null,
      ),
      seatColors: groupBy(city, (x) =>
        x.mode === 'city' && x.transitType === 'commuter' && x.seatColor ? one(normalize(x.seatColor), seatColorLabel(x.seatColor)) : null,
      ),
      longCompanies: groupBy(long, (x) => (x.mode === 'long' && x.company ? one(normalize(x.company), x.company) : null)),
      lineTypes: groupBy(long, (x) =>
        x.mode === 'long' && x.lineType
          ? one(`${x.longType}|${normalize(x.company)}|${normalize(x.lineType)}`, [x.company, x.lineType].filter(Boolean).join(' '))
          : null,
      ),
      longLines: lines(long),
      delays: delayStats(long, (x) => lineLabel(x, t)),
    }
  }, [ds.trips, ds.vehicleUnits, ds.vehicleTypes, from, to, mode, byDistance, t])

  const monthValue = (m: Agg) =>
    rank === 'count'
      ? String(m.count)
      : rank === 'time'
        ? f.hours(m.minutes)
        : rank === 'distance'
          ? f.km(m.km)
          : avgMin(m) == null
            ? '—'
            : f.avg(avgMin(m)!)
  const pieSlices = (items: Agg[]) => items.map((a) => ({ label: a.label, value: a.count }))
  const multiYear = new Set(s.months.map((m) => m.key.slice(0, 4))).size > 1
  const chart = (bars: Bar[]) => <ColumnChart bars={bars} value={(a) => rankValue(a, rank)} format={monthValue} />
  const ranked = (title: string, items: Agg[], opts: { showKm?: boolean; limit?: number; hideEmpty?: boolean } = {}) =>
    opts.hideEmpty && !items.length ? null : (
      <Section title={title}>
        <BarList by={rank} items={items} showKm={opts.showKm} limit={opts.limit} />
      </Section>
    )

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Segmented
          value={preset}
          onChange={setPreset}
          options={(['all', 'year', 'month', 'd30', 'custom'] as Preset[]).map((p) => ({ value: p, label: t(`stats.preset.${p}`) }))}
        />
        {preset === 'custom' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('stats.from')}>
              <input type="date" className={inputCls} value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            </Field>
            <Field label={t('stats.to')}>
              <input type="date" className={inputCls} value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            </Field>
          </div>
        )}
        <Segmented
          value={mode}
          onChange={chooseMode}
          options={[
            { value: '' as const, label: t('common.allModes') },
            { value: 'city' as const, label: t('mode.city') },
            { value: 'car' as const, label: t('mode.car') },
            { value: 'long' as const, label: t('mode.long') },
          ]}
        />
        <Segmented
          value={rank}
          onChange={setRank}
          options={STATS_RANKS.filter((r) => !(mode === 'city' && r === 'distance')).map((r) => ({
            value: r,
            label: t(`stats.rankBy.${r}`),
          }))}
        />
      </div>

      <StatTiles
        tiles={[
          { label: t('stats.trips'), value: String(s.total.count) },
          { label: t('stats.time'), value: f.hours(s.total.minutes) },
          { label: t('stats.avg'), value: avgMin(s.total) == null ? '—' : f.avg(avgMin(s.total)!) },
          ...(mode === 'city' ? [] : [{ label: t('stats.distance'), value: f.km(s.total.km) }]),
        ]}
      />

      <Section title={t('stats.perMonth')}>
        {s.months.length ? (
          chart(
            s.months.map((m, i) => ({
              agg: m,
              label: f.month(m.key),
              sub: multiYear ? (i === 0 || s.months[i - 1].key.slice(0, 4) !== m.key.slice(0, 4) ? m.key.slice(0, 4) : '') : undefined,
            })),
          )
        ) : (
          <p className="text-sm text-slate-500">{t('stats.none')}</p>
        )}
      </Section>
      <Section title={t('stats.perWeekday')}>
        {s.total.count ? (
          chart(s.weekdays.map((d, i) => ({ agg: d, label: f.weekday(i) })))
        ) : (
          <p className="text-sm text-slate-500">{t('stats.none')}</p>
        )}
      </Section>

      {!mode && ranked(t('stats.byMode'), s.modes, { showKm: true })}

      {mode === 'car' && (
        <>
          {ranked(t('stats.bySubtype'), s.subtypes, { showKm: true })}
          {ranked(t('stats.taxiCompanies'), s.taxiCompanies, { showKm: true, hideEmpty: true })}
          {ranked(t('stats.topRoutes'), s.routes, { showKm: true })}
        </>
      )}

      {mode === 'city' && (
        <>
          {ranked(t('stats.topCities'), s.cities)}
          {ranked(t('stats.bySubtype'), s.subtypes)}
          {ranked(t('stats.topLines'), s.cityLines)}
          {ranked(t('stats.topRoutes'), s.routes)}
        </>
      )}

      {mode === 'long' && (
        <>
          {ranked(t('stats.bySubtype'), s.subtypes, { showKm: true })}
          {ranked(t('stats.companies'), s.longCompanies, { showKm: true })}
          {ranked(t('stats.lineTypes'), s.lineTypes, { showKm: true })}
          {ranked(t('stats.topLines'), s.longLines, { showKm: true })}
          {ranked(t('stats.topRoutes'), s.routes, { showKm: true })}
        </>
      )}

      {mode && (
        <Section title={t('stats.topPlaces')}>
          <BarList items={s.places} countOnly />
        </Section>
      )}

      {mode === 'city' && (
        <>
          {s.bodyTypes.length > 0 && (
            <Section title={t('stats.bodyTypes')}>
              <PieChart slices={pieSlices(s.bodyTypes)} />
            </Section>
          )}
          {(s.carriages.length > 0 || s.seatColors.length > 0) && (
            <div className="grid grid-cols-2 gap-2">
              <PieChart title={t('stats.carriages')} slices={pieSlices(s.carriages)} />
              <PieChart title={t('stats.seatColors')} slices={pieSlices(s.seatColors)} />
            </div>
          )}
        </>
      )}

      {mode === 'long' && (
        <>
          <Section title={t('stats.delays')}>
            {s.delays.count > 0 ? (
              <StatTiles
                tiles={[
                  { label: t('stats.avgDelay'), value: f.delay(Math.round(s.delays.avg * 10) / 10) },
                  { label: t('stats.onTime', { n: ON_TIME_MIN }), value: `${Math.round((s.delays.onTime / s.delays.count) * 100)}%` },
                  { label: t('stats.maxDelay'), value: f.delay(s.delays.max) },
                ]}
              />
            ) : (
              <p className="text-sm text-slate-500">{t('stats.none')}</p>
            )}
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
              <p className="text-sm text-slate-500">{t('stats.none')}</p>
            )}
          </Section>
        </>
      )}
    </div>
  )
}
