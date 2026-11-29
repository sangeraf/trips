import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BarList } from '../components/BarList'
import { ColumnChart } from '../components/ColumnChart'
import { PieChart } from '../components/PieChart'
import { Card, CardRow, Field, inputCls, Section, Segmented } from '../components/ui'
import { FLIGHT_CLASS_LABEL, type Dataset, type Flight } from '../db/types'
import { useFormat } from '../i18n'
import { formatDuration } from '../lib/duration'
import {
  DELAY_BUCKETS,
  EARTH_KM,
  FLIGHT_ON_TIME_MIN,
  flightStats,
  LONGEST_BY,
  longestFlights,
  MOON_KM,
  SUN_KM,
  type DelayGroup,
  type LongestBy,
} from '../lib/flightStats'
import { rankValue, type Agg, type RankBy } from '../lib/stats'
import { normalize } from '../lib/text'

const FLIGHT_RANKS = ['count', 'time', 'distance'] as const satisfies readonly RankBy[]
type FlightRank = (typeof FLIGHT_RANKS)[number]

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <Card className="flex h-full flex-col justify-center text-center">
      <div className="text-lg font-semibold">{value}</div>
      <div className="text-xs text-slate-500 [hyphens:auto] [overflow-wrap:anywhere]">{label}</div>
    </Card>
  )
}

function Small({ rows }: { rows: string[] }) {
  return (
    <Card className="flex h-full flex-col justify-center space-y-0.5 text-xs text-slate-500">
      {rows.map((r) => (
        <div key={r}>{r}</div>
      ))}
    </Card>
  )
}

const Pair = ({ children, narrow, merged }: { children: ReactNode; narrow?: boolean; merged?: boolean }) => {
  const cols = narrow ? 'grid-cols-[5.5rem_minmax(0,1fr)]' : 'grid-cols-2'
  return merged ? <CardRow className={cols}>{children}</CardRow> : <div className={`grid gap-2 ${cols}`}>{children}</div>
}

export function FlightStats({ ds, onOpen }: { ds: Dataset; onOpen: (f: Flight) => void }) {
  const { t } = useTranslation()
  const f = useFormat()
  const [period, setPeriod] = useState('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const [dist, setDist] = useState<FlightRank>('count')
  const [tops, setTops] = useState<FlightRank>('count')
  const [longBy, setLongBy] = useState<LongestBy>('actual')
  const years = useMemo(
    () => [...new Set(ds.flights.filter((x) => !x.deleted && /^\d{4}/.test(x.date)).map((x) => x.date.slice(0, 4)))].sort().reverse(),
    [ds.flights],
  )
  const { from, to } = period === 'custom' ? custom : period === 'all' ? { from: '', to: '' } : { from: `${period}-01-01`, to: `${period}-12-31` }

  const flights = useMemo(
    () => ds.flights.filter((x) => !x.deleted && (!from || x.date >= from) && (!to || x.date <= to)),
    [ds.flights, from, to],
  )
  const s = useMemo(() => {
    const units = new Map(ds.vehicleUnits.map((u) => [u.id, u.vehicleTypeId]))
    const types = new Map(ds.vehicleTypes.map((v) => [v.id, v]))
    return flightStats(flights, (x) => {
      const vt = x.vehicleUnitId ? types.get(units.get(x.vehicleUnitId) ?? '') : undefined
      const label = vt ? `${vt.manufacturer} ${vt.model}`.trim() : ''
      return label ? { key: normalize(label), label, manufacturer: vt?.manufacturer ?? '' } : null
    })
  }, [flights, ds.vehicleUnits, ds.vehicleTypes])
  const longest = useMemo(() => longestFlights(flights, longBy), [flights, longBy])

  const rankFormat = (rank: FlightRank) => (a: Agg) => (rank === 'count' ? String(a.count) : rank === 'time' ? f.hours(a.minutes) : f.km(a.km))
  const rankToggle = (value: FlightRank, onChange: (v: FlightRank) => void) => (
    <Segmented value={value} onChange={onChange} options={FLIGHT_RANKS.map((r) => ({ value: r, label: t(`stats.rankBy.${r}`) }))} />
  )
  const asUnits = (min: number) => [
    `${f.sig3(min / 1440)} ${t('fstats.days')}`,
    `${f.sig3(min / 10080)} ${t('fstats.weeks')}`,
    `${f.sig3(min / 43200)} ${t('fstats.months')}`,
    `${f.sig3(min / 525600)} ${t('fstats.years')}`,
  ]
  const multiYear = s.years.length > 1
  const none = <p className="text-sm text-slate-500">{t('stats.none')}</p>
  const delayList = (title: string, list: DelayGroup[]) => (
    <Section title={title}>
      {list.length ? (
        <div className="space-y-1">
          {list.slice(0, 10).map((g) => (
            <Card key={g.key} className="flex items-baseline justify-between gap-2 text-sm">
              <span className="min-w-0 break-words">{g.label}</span>
              <span className="shrink-0 text-slate-500">
                {g.count}× · Ø {f.delay(Math.round(g.avg * 10) / 10)}
              </span>
            </Card>
          ))}
        </div>
      ) : (
        none
      )}
    </Section>
  )

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <select className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)} aria-label={t('stats.period')}>
          <option value="all">{t('stats.preset.all')}</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
          <option value="custom">{t('stats.preset.custom')}</option>
        </select>
        {period === 'custom' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('stats.from')}>
              <input type="date" className={inputCls} value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            </Field>
            <Field label={t('stats.to')}>
              <input type="date" className={inputCls} value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            </Field>
          </div>
        )}
      </div>

      <Section title={t('fstats.totals')}>
        <div className="space-y-2">
          <Pair merged>
            <Tile value={String(s.total.count)} label={t('fstats.flights')} />
            <PieChart
              slices={[
                { label: t('fstats.domestic'), value: s.domestic },
                { label: t('fstats.international'), value: s.international },
              ]}
            />
          </Pair>
          {(
            [
              ['flight.schedDuration', s.schedMin],
              ['flight.actualDuration', s.actualMin],
              ['flight.flightTime', s.flightMin],
            ] as const
          ).map(([label, min]) => (
            <Pair key={label} merged>
              <Tile value={formatDuration(min)} label={t(label)} />
              <Small rows={asUnits(min)} />
            </Pair>
          ))}
          <Pair merged>
            <Tile value={f.km(s.total.km)} label={t('fstats.distance')} />
            <Small
              rows={[
                `${f.sig3(s.total.km / EARTH_KM)} ${t('fstats.earth')}`,
                `${f.sig3(s.total.km / MOON_KM)} ${t('fstats.moon')}`,
                `${f.sig3(s.total.km / SUN_KM)} ${t('fstats.sun')}`,
              ]}
            />
          </Pair>
          <Pair merged>
            <PieChart title={t('fstats.classes')} slices={s.classes.map((c) => ({ label: FLIGHT_CLASS_LABEL[c.key], value: c.count }))} />
            <PieChart title={t('fstats.seatTypes')} slices={s.seatTypes.map((c) => ({ label: t(`seatType.${c.key}`), value: c.count }))} />
          </Pair>
        </div>
      </Section>

      <Section title={t('fstats.distribution')}>
        <div className="space-y-3">
          {rankToggle(dist, setDist)}
          {!s.total.count ? (
            none
          ) : (
            <>
              <h3 className="text-xs font-semibold text-slate-500">{t('fstats.perYear')}</h3>
              <ColumnChart bars={s.years.map((y) => ({ agg: y, label: y.key }))} value={(a) => rankValue(a, dist)} format={rankFormat(dist)} />
              <h3 className="text-xs font-semibold text-slate-500">{t('stats.perMonth')}</h3>
              <ColumnChart
                bars={s.months.map((m, i) => ({
                  agg: m,
                  label: f.month(m.key),
                  sub: multiYear ? (i === 0 || s.months[i - 1].key.slice(0, 4) !== m.key.slice(0, 4) ? m.key.slice(0, 4) : '') : undefined,
                }))}
                value={(a) => rankValue(a, dist)}
                format={rankFormat(dist)}
              />
              <h3 className="text-xs font-semibold text-slate-500">{t('stats.perWeekday')}</h3>
              <ColumnChart bars={s.weekdays.map((d, i) => ({ agg: d, label: f.weekday(i) }))} value={(a) => rankValue(a, dist)} format={rankFormat(dist)} />
            </>
          )}
        </div>
      </Section>

      <Section title={t('fstats.destinations')}>
        <div className="space-y-2">
          <Pair merged>
            <Tile value={String(s.continents.length)} label={t('fstats.continents')} />
            <PieChart slices={s.continents.map((c) => ({ label: t(`continent.${c.key}`), value: c.count }))} />
          </Pair>
          <Pair narrow merged>
            <Tile value={String(s.countries.length)} label={t('fstats.countries')} />
            <BarList items={s.countries.map((c) => ({ ...c, label: f.country(c.key) }))} countOnly />
          </Pair>
          <Pair narrow merged>
            <Tile value={String(s.airports.length)} label={t('fstats.airports')} />
            <BarList items={s.airports} countOnly />
          </Pair>
        </div>
      </Section>

      <Section title={t('fstats.tops')}>
        <div className="space-y-2">
          {rankToggle(tops, setTops)}
          <Pair narrow merged>
            <Tile value={String(s.airlines.length)} label={t('fstats.airlines')} />
            <BarList items={s.airlines} by={tops} showKm />
          </Pair>
          <Pair narrow merged>
            <Tile value={String(s.manufacturers.length)} label={t('fstats.manufacturers')} />
            <BarList items={s.manufacturers} by={tops} showKm />
          </Pair>
          <Pair narrow merged>
            <Tile value={String(s.aircraft.length)} label={t('fstats.aircraft')} />
            <BarList items={s.aircraft} by={tops} showKm />
          </Pair>
          <Pair narrow merged>
            <Tile value={String(s.routes.length)} label={t('fstats.routes')} />
            <BarList items={s.routes} by={tops} showKm />
          </Pair>
        </div>
      </Section>

      <Section title={t('fstats.longest')}>
        <div className="space-y-2">
          <Segmented
            value={longBy}
            onChange={setLongBy}
            options={LONGEST_BY.map((b) => ({
              value: b,
              label: t(b === 'actual' ? 'flight.actualDuration' : b === 'flightTime' ? 'flight.flightTime' : 'fstats.distance'),
            }))}
          />
          {longest.length ? (
            <div className="space-y-1">
              {longest.map(({ route, flight, value }) => (
                <Card key={route} onClick={() => onOpen(flight)} className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="min-w-0 break-words">
                    <strong>{route}</strong>{' '}
                    <span className="text-slate-500">
                      · {[flight.flightNumber, f.date(flight.date)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="shrink-0 font-medium">{longBy === 'distance' ? f.km(value) : formatDuration(value)}</span>
                </Card>
              ))}
            </div>
          ) : (
            none
          )}
        </div>
      </Section>

      <Section title={t('fstats.delays')}>
        <div className="space-y-2">
          <Pair>
            <Tile value={s.delays.depAvg == null ? '—' : f.delay(Math.round(s.delays.depAvg * 10) / 10)} label={t('fstats.avgDep')} />
            <Tile value={s.delays.arrAvg == null ? '—' : f.delay(Math.round(s.delays.arrAvg * 10) / 10)} label={t('fstats.avgArr')} />
          </Pair>
          <Pair>
            <Tile
              value={s.delays.arrCount ? `${Math.round(((s.delays.early + s.delays.onTime) / s.delays.arrCount) * 100)}%` : '—'}
              label={t('fstats.onTime', { n: FLIGHT_ON_TIME_MIN })}
            />
            <PieChart
              slices={[
                { label: t('fstats.early'), value: s.delays.early },
                { label: t('fstats.onTimeShort'), value: s.delays.onTime },
                { label: t('fstats.late'), value: s.delays.late },
              ]}
            />
          </Pair>
          <h3 className="text-xs font-semibold text-slate-500">{t('fstats.buckets')}</h3>
          {s.delays.arrCount ? (
            <ColumnChart
              bars={s.delays.buckets.map((b, i) => ({
                agg: b,
                label: b.key === 'early' ? t('fstats.early') : i === DELAY_BUCKETS.length - 1 ? `${b.key}+` : `${b.key}–${DELAY_BUCKETS[i + 1]}`,
              }))}
              value={(a) => a.count}
              format={(a) => String(a.count)}
            />
          ) : (
            none
          )}
          <Tile value={s.delays.padding == null ? '—' : f.delay(Math.round(s.delays.padding * 10) / 10)} label={t('fstats.padding')} />
        </div>
      </Section>

      <Section title={t('fstats.biggest')}>
        {s.delays.biggest.length ? (
          <div className="space-y-1">
            {s.delays.biggest.map((x) => (
              <Card key={x.id} onClick={() => onOpen(x)} className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 break-words">
                  <strong>
                    {x.from} → {x.to}
                  </strong>{' '}
                  <span className="text-slate-500">· {[x.flightNumber, f.date(x.date)].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="shrink-0 font-medium text-red-600">{f.delay(x.arrDelayMin!)}</span>
              </Card>
            ))}
          </div>
        ) : (
          none
        )}
      </Section>
      {delayList(t('fstats.byAirline'), s.delays.byAirline)}
      {delayList(t('fstats.byAirport'), s.delays.byAirport)}
      {delayList(t('fstats.byRoute'), s.delays.byRoute)}
    </div>
  )
}
