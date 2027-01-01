import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Autocomplete } from '../components/Autocomplete'
import { StopField } from '../components/StopField'
import { stopUses } from '../lib/stops'
import { BarList, StatTiles } from '../components/BarList'
import { PeriodPicker } from '../components/PeriodPicker'
import { Input } from '../components/Input'
import { btnCls, btnDangerCls, btnGhostCls, Card, Empty, Field, Section, Segmented } from '../components/ui'
import { deleteLine, emptyLine, noPick, saveLine, type LineDraft, type StopPick } from '../db/repo'
import { CITY_TYPES, LONG_TYPES, plateKind, poolOf, type Dataset, type LineRoute, type SavedLine, type StopDir, type Trip } from '../db/types'
import { bodyTypeLabel, subtypeLabel, useFormat } from '../i18n'
import { isJunction, isTwin, lineGraph, lineHas, lineLayout, lineLoad, drawnRoutes, lineRoutes, lineTrips, routeError, routeStops, sameText, served, type Branch, type GraphBlock, type Leg, type LineLoad, type Route } from '../lib/lines'
import { avgMin, filterTrips, groupBy, one, summarize, type RankBy } from '../lib/stats'
import { clean } from '../lib/text'
import { cityOptions, lineOptions, longOptions, placeOptions } from '../lib/suggest'
import { usePeriod } from '../lib/usePeriod'
import { useBackStep } from '../lib/back'
import { useSettings } from '../store/settings'

const SUBTYPES = [...CITY_TYPES.map((s) => ['city', s] as const), ...LONG_TYPES.map((s) => ['long', s] as const)]

const savedLineLabel = (l: SavedLine) => {
  const numbers = lineRoutes(l)
    .map((r) => r.line)
    .join(', ')
  return l.mode === 'city'
    ? `${subtypeLabel('city', l.subtype, true)} ${numbers}${l.city ? ` · ${l.city}` : ''}`
    : [l.company, l.lineType, numbers].filter(Boolean).join(' ')
}

const PALETTE = [
  'bg-teal-600 dark:bg-teal-400',
  'bg-orange-500',
  'bg-violet-500',
  'bg-sky-500',
  'bg-rose-500',
  'bg-lime-600',
  'bg-amber-400',
  'bg-slate-500',
]
const routeColor = (r: Pick<LineRoute, 'color'>, i: number) => PALETTE[(r.color ?? i) % PALETTE.length]
const stopCount = (l: SavedLine) => new Set(lineRoutes(l).flatMap((r) => r.stops.map((x) => x.toLowerCase()))).size

export function LinesView({ ds, onOpenTrip }: { ds: Dataset; onOpenTrip: (t: Trip) => void }) {
  const { t } = useTranslation()
  const [openId, setOpenId] = useState<string | null>(null)
  const [editing, setEditing] = useState<LineDraft | null>(null)
  const lines = useMemo(() => ds.lines.filter((l) => !l.deleted), [ds.lines])
  const rides = useMemo(() => new Map(lines.map((l) => [l.id, lineTrips(l, ds.trips).length])), [lines, ds.trips])
  useBackStep(!!openId, () => setOpenId(null))
  useBackStep(!!editing, () => setEditing(null))

  if (editing)
    return (
      <LineEditor
        key={editing.id ?? 'new'}
        initial={editing}
        ds={ds}
        onSaved={(id) => {
          setEditing(null)
          setOpenId(id)
        }}
        onCancel={() => setEditing(null)}
        onDeleted={() => {
          setEditing(null)
          setOpenId(null)
        }}
      />
    )

  const open = lines.find((l) => l.id === openId)
  if (open) return <LineDetail line={open} ds={ds} onOpenTrip={onOpenTrip} onBack={() => setOpenId(null)} onEdit={() => setEditing({ ...open })} />

  const groups = SUBTYPES.map(([mode, sub]) => ({
    mode,
    sub,
    items: lines
      .filter((l) => l.mode === mode && l.subtype === sub)
      .sort((a, b) => a.line.localeCompare(b.line, undefined, { numeric: true }) || a.city.localeCompare(b.city) || a.company.localeCompare(b.company) || (a.lineType ?? '').localeCompare(b.lineType ?? '')),
  })).filter((g) => g.items.length)

  return (
    <div className="space-y-5">
      <button type="button" className={`${btnCls} w-full`} onClick={() => setEditing(emptyLine())}>
        + {t('lines.new')}
      </button>
      {!groups.length && <Empty>{t('lines.empty')}</Empty>}
      {groups.map((g) => (
        <Section key={`${g.mode}:${g.sub}`} title={subtypeLabel(g.mode, g.sub)}>
          <div className="space-y-2">
            {g.items.map((l) => (
              <Card key={l.id} onClick={() => setOpenId(l.id)}>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="break-words font-semibold">{savedLineLabel(l)}</div>
                    <div className="mt-0.5 break-words text-xs text-slate-500 dark:text-slate-400">
                      {l.stops[0]} – {l.stops[l.stops.length - 1]} · {t('lines.stopCount', { count: stopCount(l) })}
                    </div>
                  </div>
                  <span className="shrink-0 text-sm tabular-nums text-slate-600 dark:text-slate-300">{rides.get(l.id) ?? 0}×</span>
                </div>
              </Card>
            ))}
          </div>
        </Section>
      ))}
    </div>
  )
}

function LineDetail({
  line,
  ds,
  onBack,
  onEdit,
  onOpenTrip,
}: {
  line: SavedLine
  ds: Dataset
  onBack: () => void
  onEdit: () => void
  onOpenTrip: (t: Trip) => void
}) {
  const { t } = useTranslation()
  const f = useFormat()
  const all = useMemo(() => lineTrips(line, ds.trips), [line, ds.trips])
  const period = usePeriod(useMemo(() => all.map((x) => x.date), [all]))
  const trips = useMemo(() => filterTrips(all, { from: period.from, to: period.to, mode: '' }), [all, period.from, period.to])
  const total = summarize(trips)
  const avg = avgMin(total)
  const load = useMemo(() => lineLoad(line, trips), [line, trips])
  const unmatched = useMemo(() => [...load.unmatched].sort((a, b) => b.date.localeCompare(a.date)), [load.unmatched])
  const [rank, setRank] = useState<RankBy>('count')
  // The vehicle types used on the line; with at most two of them, the single vehicles say more.
  const vehicles = useMemo(() => {
    const units = new Map(ds.vehicleUnits.map((u) => [u.id, u]))
    const types = new Map(ds.vehicleTypes.map((v) => [v.id, v]))
    const of = (x: Trip) => {
      const unit = x.vehicleUnitId ? units.get(x.vehicleUnitId) : undefined
      const type = unit && types.get(unit.vehicleTypeId)
      return unit && type ? { unit, type } : undefined
    }
    const typeName = (v: NonNullable<ReturnType<typeof of>>['type']) =>
      [v.manufacturer, v.model, v.bodyType && bodyTypeLabel(v.bodyType)].filter(Boolean).join(' ') || t('vehicles.unknownType')
    const byType = groupBy(trips, (x) => {
      const v = of(x)
      return v ? one(v.type.id, typeName(v.type)) : null
    })
    if (byType.length > 2) return { title: t('lines.topTypes'), items: byType }
    const byUnit = groupBy(trips, (x) => {
      const v = of(x)
      if (!v?.unit.licence) return null
      return one(v.unit.id, byType.length > 1 ? `${v.unit.licence} · ${typeName(v.type)}` : v.unit.licence)
    })
    return { title: t(`lines.topUnits.${plateKind(poolOf(line.mode, line.subtype))}`), items: byUnit }
  }, [trips, ds.vehicleUnits, ds.vehicleTypes, line.mode, line.subtype, t])
  const ranks: RankBy[] = line.mode === 'long' ? ['count', 'time', 'distance'] : ['count', 'time']

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <button type="button" className="-ml-1 rounded-md px-1 py-1 text-sm font-medium text-teal-700 dark:text-teal-300" onClick={onBack}>
            ← {t('nav.lines')}
          </button>
          <button type="button" className={btnGhostCls} onClick={onEdit}>
            {t('common.edit')}
          </button>
        </div>
        <h2 className="break-words text-xl font-semibold">{savedLineLabel(line)}</h2>
        <PeriodPicker period={period} />
      </div>
      <StatTiles
        tiles={[
          { label: t('stats.trips'), value: String(total.count) },
          { label: t('stats.time'), value: f.hours(total.minutes) },
          { label: t('stats.avg'), value: avg == null ? '—' : f.avg(avg) },
        ]}
      />
      <Section title={t('lines.load')}>
        <Card>
          <LoadGraph line={line} load={load} />
        </Card>
      </Section>
      {vehicles.items.length > 0 && (
        <Section title={vehicles.title}>
          <Segmented value={rank} onChange={setRank} options={ranks.map((r) => ({ value: r, label: t(`stats.rankBy.${r}`) }))} />
          <BarList items={rank === 'distance' ? vehicles.items.filter((a) => a.km > 0) : vehicles.items} by={rank} />
        </Section>
      )}
      {unmatched.length > 0 && (
        <Section title={t('lines.unmatched')}>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('lines.unmatchedHint')}</p>
          <div className="space-y-2">
            {unmatched.map((tr) =>
              tr.mode === 'car' ? null : (
                <Card key={tr.id} onClick={() => onOpenTrip(tr)}>
                  <div className="break-words font-medium">
                    {tr.from || '?'} → {tr.to || '?'}
                  </div>
                  <div className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{f.date(tr.date)}</div>
                </Card>
              ),
            )}
          </div>
        </Section>
      )}
    </div>
  )
}

type Side = 'left' | 'right'
/** Side columns, then the two narrow lanes the one-way branches run in. */
const COLS = 'minmax(0,1fr) 1rem 1rem minmax(0,1fr)'
const lineCls = 'absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-teal-600 dark:bg-teal-400'

/** Rides on one segment, split by number; the filled end is on the line's side, so bars line up. */
function LoadBar({ side, parts, g, label }: { side: Side; parts: number[]; g: GraphCtx; label: string }) {
  const value = parts.reduce((a, b) => a + b, 0)
  return (
    <div className={`flex w-full items-center gap-1 text-xs ${side === 'right' ? 'flex-row-reverse' : ''}`} aria-label={`${label}: ${value}`}>
      <span className={`w-5 shrink-0 tabular-nums text-slate-700 dark:text-slate-200 ${side === 'right' ? 'text-right' : ''}`}>{value}</span>
      <div className={`flex h-2.5 min-w-0 flex-1 rounded-full bg-slate-100 dark:bg-slate-700 ${side === 'left' ? 'justify-end' : ''}`}>
        <div className={`flex h-2.5 overflow-hidden rounded-full ${side === 'left' ? 'flex-row-reverse' : ''}`} style={{ width: g.max ? `${(value / g.max) * 100}%` : 0 }}>
          {parts.map((n, i) => (n ? <div key={i} className={`h-full ${g.colors[i]}`} style={{ width: `${(n / value) * 100}%` }} /> : null))}
        </div>
      </div>
    </div>
  )
}

function StopLabel({ stop, end }: { stop: string; end?: boolean }) {
  return (
    <span
      className={`relative max-w-full break-words px-1.5 py-0.5 text-center text-xs leading-tight ${
        end ? 'rounded-xl bg-teal-600 font-semibold text-white dark:bg-teal-400 dark:text-slate-900' : 'bg-white dark:bg-slate-800'
      }`}
    >
      {stop}
    </span>
  )
}

/** Where the line parts into its two one-way branches (or joins again, `join`). */
function Fork({ join }: { join?: boolean }) {
  const d = join ? ['M25,0 C25,6 50,6 50,12', 'M75,0 C75,6 50,6 50,12'] : ['M50,0 C50,6 25,6 25,12', 'M50,0 C50,6 75,6 75,12']
  return (
    <div className="grid" style={{ gridTemplateColumns: COLS }}>
      <svg className="col-span-2 col-start-2 h-3 w-full text-teal-600 dark:text-teal-400" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden>
        {d.map((p) => (
          <path key={p} d={p} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    </div>
  )
}

/** Where the line parts into two branches side by side, each centred in its half (or joins again, `join`). */
function Bracket({ join }: { join?: boolean }) {
  return (
    <div className="relative h-5" aria-hidden>
      <span className={`absolute left-1/2 h-2 w-0.5 -translate-x-1/2 bg-teal-600 dark:bg-teal-400 ${join ? 'bottom-0' : 'top-0'}`} />
      <span
        className={`absolute left-[calc(25%-1px)] right-[calc(25%-1px)] h-3 border-x-2 border-teal-600 dark:border-teal-400 ${join ? 'top-0 rounded-b-xl border-b-2' : 'bottom-0 rounded-t-xl border-t-2'}`}
      />
    </div>
  )
}

/**
 * A branch leaving the line sideways, as on route diagrams: the curve meets the line at the row's
 * top or bottom (`meet`) and runs off to `side`, with the branch's label beyond it. `through` carries the line on.
 */
function Spur({ side, meet, through, lanes, from = 0, children }: { side: Side; meet: 'top' | 'bottom'; through?: boolean; lanes?: boolean; from?: number; children: ReactNode }) {
  const d = meet === 'top' ? 'M1,0 Q1,16 9,16 H24' : 'M1,32 Q1,16 9,16 H24'
  const x = side === 'right' ? from : -from
  // From split lanes, a curve leaves each lane and they merge into the branch.
  const xs = lanes ? [x, -x] : [x]
  const pad = Math.max(...xs) + 28
  return (
    <div className="relative flex min-h-[2rem] items-center">
      {through && !lanes && <span className={lineCls} />}
      {lanes && (
        <>
          <span className={lineCls} style={{ left: 'calc(50% - 0.5rem)' }} />
          <span className={lineCls} style={{ left: 'calc(50% + 0.5rem)' }} />
        </>
      )}
      {xs.map((x) => (
        <svg
          key={x}
          className={`absolute inset-y-0 h-full w-6 text-teal-600 dark:text-teal-400 ${side === 'left' ? '-scale-x-100' : ''}`}
          style={side === 'right' ? { left: `calc(50% + ${x - 1}px)` } : { right: `calc(50% + ${x - 1}px)` }}
          viewBox="0 0 24 32"
          preserveAspectRatio="none"
          aria-hidden
        >
          <path d={d} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
      ))}
      <div className="flex w-full" style={side === 'right' ? { paddingLeft: `calc(50% + ${pad}px)` } : { justifyContent: 'flex-end', paddingRight: `calc(50% + ${pad}px)` }}>
        {children}
      </div>
    </div>
  )
}

const arrowCls = 'relative text-[0.55rem] leading-none'

/** One side of a split stretch: its stops (a dot, the name beside it) spaced evenly, one arrow on the line per segment. */
function BranchColumn({ side, branch, arrow, label, g }: { side: Side; branch: Branch; arrow: string; label: string; g: GraphCtx }) {
  const cell = (lane: ReactNode, outer?: ReactNode) => (
    <div className={`flex ${side === 'right' ? 'flex-row-reverse' : ''}`}>
      <div className={`flex min-w-0 flex-1 items-center ${side === 'left' ? 'justify-end pr-1' : 'pl-1'}`}>{outer}</div>
      <div className="relative flex w-4 shrink-0 items-center justify-center">
        <span className={lineCls} />
        {lane}
      </div>
    </div>
  )
  return (
    <div className="flex flex-col">
      {branch.counts.map((n, i) => (
        <div key={i} className="contents">
          <div className="flex min-h-[1.75rem] flex-1 flex-col [&>div]:flex-1">
            {cell(<span className={`${arrowCls} bg-white text-teal-700 dark:bg-slate-800 dark:text-teal-300`}>{arrow}</span>, <LoadBar side={side} parts={n} g={g} label={label} />)}
          </div>
          {i < branch.stops.length &&
            cell(
              <span className="relative h-2.5 w-2.5 rounded-full border-2 border-teal-600 bg-white dark:border-teal-400 dark:bg-slate-800" />,
              <span className={`break-words py-0.5 text-xs leading-tight ${side === 'left' ? 'text-right' : ''}`}>{branch.stops[i]}</span>,
            )}
        </div>
      ))}
    </div>
  )
}

interface GraphCtx {
  sides: Record<Side, 'down' | 'up'>
  label: Record<'down' | 'up', string>
  max: number
  colors: string[]
  numbers: string[]
  edges: Map<string, number>[]
  /** Per stop (lower case), the numbers that pass it without stopping. */
  /** Per stop some number passes without stopping (lower case), the numbers that do stop there. */
  minor: Map<string, number[]>
  stopsHere: string
  turn: string
  /** Per number, its first and last served stop. */
  term: [string, string][]
  /** Per stop (lower case), the numbers that end there; only with several numbers. */
  ends: Map<string, number[]>
}
const arrow = { down: '▼', up: '▲' }

/** Whether the line is split into its two lanes right next to a junction at the start or end of `path`. */
const lanesAt = (path: Route, g: GraphCtx, start: boolean) => {
  const b = lineGraph(path, g.edges)
  return b[start ? 1 : b.length - 2]?.kind === 'split'
}

/**
 * One stretch of the line; `ends` marks the termini. Junctions, where legs part, are drawn by `Legs`;
 * `open` keeps both lanes running into the junction at the start / end.
 */
function Stretch({ path, g, ends, open = [false, false] }: { path: Route; g: GraphCtx; ends: [boolean, boolean]; open?: [boolean, boolean] }) {
  const all = lineGraph(path, g.edges)
  const last = all.length - 1
  const blocks = all.map((b, i) => (b.kind === 'stop' ? { ...b, end: i === 0 ? ends[0] : i === last ? ends[1] : false } : b))
  const junction = (i: number) => blocks[i]?.kind === 'stop' && isJunction((blocks[i] as { stop: string }).stop)
  // Lanes stay apart into a turn row, and into an open junction.
  const lanesBefore = (i: number) => blocks[i - 1]?.kind === 'turn' || (open[0] && i === 1 && junction(0))
  const lanesAfter = (i: number) => blocks[i + 1]?.kind === 'turn' || (open[1] && i === last - 1 && junction(last))
  return (
    <div>
      {blocks.map((b, i) => {
        if (b.kind === 'turn') return <TurnRow key={i} turn={b} g={g} />

        if (b.kind === 'stop') {
          if (isJunction(b.stop)) return null
          const passing = g.minor.get(b.stop.toLowerCase())
          const endTags = g.ends.get(b.stop.toLowerCase())
          return (
            <div key={i} className={`relative ${endTags ? 'grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center' : 'flex justify-center'}`}>
              {i > 0 && <span className={`${lineCls} bottom-1/2`} />}
              {i < last && <span className={`${lineCls} top-1/2`} />}
              {passing ? (
                <span
                  className="relative flex max-w-full items-center gap-1 bg-white px-1 py-0.5 text-[0.65rem] leading-tight text-slate-400 dark:bg-slate-800 dark:text-slate-500"
                  aria-label={`${b.stop} · ${g.stopsHere}: ${passing.map((n) => g.numbers[n]).join(', ')}`}
                >
                  <span className="break-words">{b.stop}</span>
                  {passing.map((n) => (
                    <span key={n} className="flex shrink-0 items-center gap-0.5">
                      <span className={`h-1.5 w-1.5 rounded-full ${g.colors[n]}`} />
                      {g.numbers[n]}
                    </span>
                  ))}
                </span>
              ) : (
                <span className={endTags ? 'col-start-2 flex justify-center' : 'contents'}>
                  <StopLabel stop={b.stop} end={b.end} />
                </span>
              )}
              {endTags && (
                <span className="col-start-3 pl-1">
                  <EndTags ns={endTags} g={g} />
                </span>
              )}
            </div>
          )
        }
        if (b.kind === 'gap')
          return (
            <div key={i}>
              {lanesBefore(i) && <Fork join />}
              <GapRow gap={b} g={g} />
              {lanesAfter(i) && <Fork />}
            </div>
          )
        return (
          <div key={i}>
            {!lanesBefore(i) && <Fork />}
            <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
              {(['left', 'right'] as const).map((side) => (
                <BranchColumn key={side} side={side} branch={b[g.sides[side]]} arrow={arrow[g.sides[side]]} label={g.label[g.sides[side]]} g={g} />
              ))}
            </div>
            {!lanesAfter(i) && <Fork join />}
          </div>
        )
      })}
    </div>
  )
}

/** A segment between two two-way stops: a bar per direction, the arrows beside the line. */
function GapRow({ gap: b, g }: { gap: Extract<GraphBlock, { kind: 'gap' }>; g: GraphCtx }) {
  return (
            <div className="grid" style={{ gridTemplateColumns: COLS }}>
              {(['left', 'right'] as const).map((side) => (
                <div key={side} className={`flex items-center py-1.5 ${side === 'right' ? 'col-start-4 row-start-1 pl-1' : 'pr-1'}`}>
                  <LoadBar side={side} parts={b[g.sides[side]]} g={g} label={g.label[g.sides[side]]} />
                </div>
              ))}
              <div className="relative col-span-2 col-start-2 row-start-1 flex items-center text-slate-400">
                <span className={lineCls} />
                <span className={`${arrowCls} w-4 text-center`}>{arrow[g.sides.left]}</span>
                <span className={`${arrowCls} w-4 text-center`}>{arrow[g.sides.right]}</span>
              </div>
            </div>
  )
}

/** Where a number turns back at a one-way stop: a bar across the two lanes, the stop on its own lane. */
function TurnRow({ turn, g }: { turn: Extract<GraphBlock, { kind: 'turn' }>; g: GraphCtx }) {
  const side: Side = g.sides.left === turn.side ? 'left' : 'right'
  const toRight = g.sides.left === turn.from
  const ends = g.ends.get(turn.stop.toLowerCase())
  return (
    <div className="grid min-h-[2rem]" style={{ gridTemplateColumns: COLS }} aria-label={`${turn.stop} · ${g.turn}`}>
      <div className={`row-start-1 flex min-w-0 flex-wrap items-center gap-x-1 ${side === 'left' ? 'col-start-1 flex-row-reverse pr-1 text-right' : 'col-start-4 pl-1'}`}>
        <span className="break-words py-0.5 text-xs leading-tight">{turn.stop}</span>
        {ends && <EndTags ns={ends} g={g} />}
      </div>
      <div className="relative col-span-2 col-start-2 row-start-1">
        <span className={`${lineCls} left-1/4`} />
        <span className={`${lineCls} left-3/4`} />
        {/* Going down the turn hangs below the stop, going up it arches above; the chevron points to the lane it turns onto. */}
        <svg
          className={`absolute inset-0 h-full w-full text-teal-600 dark:text-teal-400 ${toRight ? '' : '-scale-x-100'} ${turn.from === 'up' ? '-scale-y-100' : ''}`}
          viewBox="0 0 32 32"
          preserveAspectRatio="none"
          aria-hidden
        >
          <path d="M8,16 C8,30 24,30 24,16" fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          <path d="M13.5,23.5 L17,26.5 L13.5,29.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <span
          className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-teal-600 bg-white dark:border-teal-400 dark:bg-slate-800 ${side === 'left' ? 'left-1/4' : 'left-3/4'}`}
        />
      </div>
    </div>
  )
}

/** The numbers that end at a stop. */
function EndTags({ ns, g }: { ns: number[]; g: GraphCtx }) {
  return (
    <span className="inline-flex shrink-0 flex-wrap items-center gap-1 text-[0.65rem] leading-tight text-slate-500 dark:text-slate-400">
      {ns.map((n) => (
        <span key={n} className="inline-flex items-center gap-0.5">
          <span className={`h-1.5 w-1.5 rounded-full ${g.colors[n]}`} />
          {g.numbers[n]}
        </span>
      ))}
    </span>
  )
}

/** Where a leg's numbers end, towards the leg's own end or (`back`) the line's other end; numbers that end before the leg are left out. */
function legDests(leg: Leg, top: boolean, g: GraphCtx, back = false): [string, number[]][] {
  const out = new Map<string, number[]>()
  const onLeg = new Set(leg.path.stops.map((x) => x.toLowerCase()))
  for (const n of leg.routes) {
    const stop = g.term[n][top !== back ? 0 : 1]
    if (stop && (back || onLeg.has(stop.toLowerCase()))) out.set(stop, [...(out.get(stop) ?? []), n])
  }
  return [...out]
}

/** Each destination with the numbers that go there, as coloured dots. */
function Dests({ dests, g }: { dests: [string, number[]][]; g: GraphCtx }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5 text-xs leading-tight text-slate-500 dark:text-slate-400">
      {dests.map(([stop, ns]) => (
        <span key={stop} className="min-w-0 break-words [text-wrap:pretty]">
          {ns.map((n) => (
            <span key={n} className="mr-1 inline-flex items-center gap-0.5 whitespace-nowrap">
              <span className={`h-2 w-2 rounded-full ${g.colors[n]}`} />
              {g.numbers[n]}
            </span>
          ))}
          → {stop}
        </span>
      ))}
    </span>
  )
}

const legEnd = (leg: Leg, top: boolean) => (top ? leg.path.stops[0] : leg.path.stops[leg.path.stops.length - 1])

/** The two legs at one end of the line: side by side when wide, else stacked or swiped as set. */
function Legs({ legs, top, g, wide, open }: { legs: Leg[]; top: boolean; g: GraphCtx; wide: boolean; open: boolean }) {
  const { t } = useTranslation()
  const view = useSettings((s) => s.branchView)
  const [shown, setShown] = useState(0)
  const touch = useRef(0)
  // With the trunk's lanes apart at the junction, the branch leaves from the down lane and the leg below runs on from both lanes.
  const stretch = (leg: Leg, cont = true) => <Stretch path={leg.path} g={g} ends={[top, !top]} open={cont && open ? [!top, top] : [false, false]} />
  const lanes = { lanes: open, from: open ? (g.sides.left === 'down' ? -8 : 8) : 0 }
  const label = (leg: Leg, back = false) => <Dests dests={legDests(leg, top, g, back)} g={g} />

  if (wide)
    return (
      <div>
        {!top && <Bracket />}
        <div className={`relative grid grid-cols-2 ${top ? 'items-end' : 'items-start'}`}>
          <span className="pointer-events-none absolute inset-y-1 left-1/2 border-l border-dashed border-slate-400 dark:border-slate-500" aria-hidden />
          {legs.map((leg, i) => (
            <div key={i} className="min-w-0 px-1">
              {stretch(leg)}
            </div>
          ))}
        </div>
        {top && <Bracket join />}
      </div>
    )

  if (view === 'stack') {
    // The first number's leg carries straight on; the other leaves sideways and is drawn after it, coming in from that side.
    const leave = (
      <Spur side="right" meet={top ? 'bottom' : 'top'} through {...lanes}>
        {label(legs[1])}
      </Spur>
    )
    const enter = (
      <div className="mt-1">
        <Spur side="right" meet={top ? 'top' : 'bottom'}>
          {label(legs[1], true)}
        </Spur>
      </div>
    )
    return top ? (
      <div>
        {stretch(legs[1], false)}
        {enter}
        <div className="mt-2">{stretch(legs[0])}</div>
        {leave}
      </div>
    ) : (
      <div>
        {leave}
        {stretch(legs[0])}
        <div className="mt-2">{enter}</div>
        {stretch(legs[1], false)}
      </div>
    )
  }

  const other = legs[1 - shown]
  const switcher = (
    <Spur side={shown ? 'left' : 'right'} meet={top ? 'bottom' : 'top'} through {...lanes}>
      <button
        type="button"
        className="relative z-[1] flex items-center gap-1 rounded-md px-1 py-1 text-left active:bg-slate-100 dark:active:bg-slate-700"
        aria-label={t('lines.otherBranch', { stop: legDests(other, top, g).map(([stop]) => stop).join(' / ') })}
        onClick={() => setShown(1 - shown)}
      >
        {shown ? <span className="text-teal-700 dark:text-teal-300">‹</span> : null}
        {label(other)}
        {shown ? null : <span className="text-teal-700 dark:text-teal-300">›</span>}
      </button>
    </Spur>
  )
  return (
    <div>
      {!top && switcher}
      <div
        className="overflow-hidden"
        onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          const dx = e.changedTouches[0].clientX - touch.current
          if (Math.abs(dx) > 50) setShown(dx < 0 ? 1 : 0)
        }}
      >
        <div className={`flex w-[200%] transition-transform duration-300 ease-out ${top ? 'items-end' : 'items-start'}`} style={{ transform: `translateX(-${shown * 50}%)` }}>
          {legs.map((leg, i) => (
            <div key={i} className="w-1/2 min-w-0" aria-hidden={i !== shown}>
              {stretch(leg)}
            </div>
          ))}
        </div>
      </div>
      {top && switcher}
    </div>
  )
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

/** The line down the middle: ▼ rides on one side, ▲ on the other (by traffic side); one-way stretches split into two branches, and the numbers' own branches fork off at the ends. */
function LoadGraph({ line, load }: { line: SavedLine; load: LineLoad }) {
  const { t } = useTranslation()
  const trafficSide = useSettings((s) => s.trafficSide)
  const [ref, width] = useWidth<HTMLDivElement>()
  const routes = useMemo(() => drawnRoutes(line), [line])
  const layout = useMemo(() => lineLayout(routes) ?? { trunk: served(routes[0]), top: [], bottom: [] }, [routes])
  const s = layout.trunk.stops
  const ends = (legs: Leg[], top: boolean, fallback: string) => (legs.length ? legs.map((l) => legEnd(l, top)).join(' / ') : fallback)
  const g: GraphCtx = {
    sides: trafficSide === 'right' ? { left: 'down', right: 'up' } : { left: 'up', right: 'down' },
    label: {
      down: t('lines.towards', { stop: ends(layout.bottom, false, s[s.length - 1]) }),
      up: t('lines.towards', { stop: ends(layout.top, true, s[0]) }),
    },
    max: load.max,
    colors: routes.map(routeColor),
    numbers: routes.map((r) => r.line),
    edges: load.byRoute,
    minor: new Map(),
    stopsHere: t('lines.stopsHere'),
    turn: t('lines.turn'),
    ends: new Map(),
    term: routes.map((r) => {
      const sv = served(r).stops
      return [sv[0], sv[sv.length - 1]]
    }),
  }
  if (routes.length > 1)
    routes.forEach((r, n) => {
      const sv = served(r).stops
      for (const stop of new Set([sv[0], sv[sv.length - 1]].filter(Boolean).map((x) => x.toLowerCase()))) g.ends.set(stop, [...(g.ends.get(stop) ?? []), n])
    })
  const stopsAt = routes.map((r) => new Set(routeStops(r).map((x) => x.toLowerCase())))
  for (const stop of new Set(routes.flatMap((r) => [...served(r).pass])))
    g.minor.set(
      stop,
      routes.flatMap((_, n) => (stopsAt[n].has(stop) ? [n] : [])),
    )
  // Two legs side by side need room for a bar on each side of both.
  const wide = width >= 520
  const open: [boolean, boolean] = [!wide && layout.top.length > 0 && lanesAt(layout.trunk, g, true), !wide && layout.bottom.length > 0 && lanesAt(layout.trunk, g, false)]
  return (
    <div ref={ref} className="space-y-3">
      {routes.length > 1 && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {routes.map((r, i) => (
            <span key={i} className="flex items-center gap-1">
              <span className={`h-2.5 w-2.5 rounded-full ${g.colors[i]}`} />
              {r.line}
            </span>
          ))}
        </div>
      )}
      <div className="grid gap-x-2 text-xs text-slate-500 dark:text-slate-400" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="break-words">
          {arrow[g.sides.left]} {g.label[g.sides.left]}
        </div>
        <div className="break-words text-right">
          {arrow[g.sides.right]} {g.label[g.sides.right]}
        </div>
      </div>
      <div>
        {layout.top.length > 0 && <Legs legs={layout.top} top g={g} wide={wide} open={open[0]} />}
        <div className={wide && (layout.top.length || layout.bottom.length) ? 'mx-auto w-1/2 px-1' : ''}>
          <Stretch path={layout.trunk} g={g} ends={[!layout.top.length, !layout.bottom.length]} open={open} />
        </div>
        {layout.bottom.length > 0 && <Legs legs={layout.bottom} top={false} g={g} wide={wide} open={open[1]} />}
      </div>
      <div className="flex justify-between border-t border-slate-200 pt-2 text-sm dark:border-slate-700">
        <span className="text-slate-500 dark:text-slate-400">{t('lines.busiest')}</span>
        <span className="font-semibold tabular-nums">{load.max}</span>
      </div>
    </div>
  )
}

let stopKey = 0
type Item = { k: number; v: string; dir: StopDir; km?: number | null; pick?: StopPick }
/** One number in the editor: its stops as keys into the shared items, so linked stops are edited once. */
type End = 'top' | 'bottom'
type EdRoute = { line: string; keys: number[]; skip: number[]; color?: number; stubs?: End[] }
type ForkOp = { next: EdRoute[]; ask?: string }
const iconCls = 'shrink-0 rounded-md px-1.5 py-2 text-slate-500 active:bg-slate-100 disabled:opacity-30 dark:text-slate-400 dark:active:bg-slate-700'
const swapDir = (d: StopDir): StopDir => (d === 'down' ? 'up' : d === 'up' ? 'down' : d)

/** Stops with the same name become one shared item. */
function editorState(initial: LineDraft) {
  const items: Item[] = []
  const byName = new Map<string, Item>()
  const keyOf = (name: string, dir: StopDir, km: number | null) => {
    const n = clean(name).toLowerCase()
    const known = n ? byName.get(n) : undefined
    if (known) {
      if (dir !== 'both') known.dir = dir
      if (known.km == null) known.km = km
      return known.k
    }
    const it: Item = { k: stopKey++, v: name, dir, km, pick: { id: (n && initial.stopRefs?.[n]?.group) || null, text: '' } }
    items.push(it)
    if (n) byName.set(n, it)
    return it.k
  }
  const routes = lineRoutes(initial).map((r): EdRoute => {
    const stops = r.stops.length >= 2 ? r.stops : [...r.stops, '', ''].slice(0, 2)
    const keys = stops.map((v, i) => keyOf(v, i > 0 && i < stops.length - 1 ? (r.dirs?.[i] ?? 'both') : 'both', r.kms?.[i] ?? null))
    return { line: r.line, keys, skip: (r.skip ?? []).flatMap((i) => (keys[i] === undefined ? [] : [keys[i]])), color: r.color, stubs: r.stubs }
  })
  return { items, routes }
}

/** ▼ ▲ toggles for a middle stop; one of them always stays on. */
function DirToggle({ dir, onChange }: { dir: StopDir; onChange: (d: StopDir) => void }) {
  const { t } = useTranslation()
  const btn = (d: 'down' | 'up', glyph: string, label: string) => {
    const on = dir === 'both' || dir === d
    return (
      <button
        type="button"
        aria-pressed={on}
        aria-label={label}
        disabled={dir === d}
        onClick={() => onChange(on ? (d === 'down' ? 'up' : 'down') : 'both')}
        className={`flex h-5 w-7 items-center justify-center rounded text-[0.6rem] leading-none ${
          on ? 'bg-teal-600 text-white dark:bg-teal-400 dark:text-slate-900' : 'bg-slate-200 text-slate-400 dark:bg-slate-700 dark:text-slate-500'
        }`}
      >
        {glyph}
      </button>
    )
  }
  return (
    <div className="flex shrink-0 flex-col gap-0.5">
      {btn('down', '▼', t('lines.servesDown'))}
      {btn('up', '▲', t('lines.servesUp'))}
    </div>
  )
}

function LineEditor({
  initial,
  ds,
  onSaved,
  onCancel,
  onDeleted,
}: {
  initial: LineDraft
  ds: Dataset
  onSaved: (id: string) => void
  onCancel: () => void
  onDeleted: () => void
}) {
  const { t } = useTranslation()
  const [d, setD] = useState<LineDraft>(initial)
  const [start] = useState(() => editorState(initial))
  const [items, setItems] = useState<Item[]>(start.items)
  const [routes, setRoutes] = useState<EdRoute[]>(start.routes)
  const [sel, setSel] = useState(0)
  const [tried, setTried] = useState(false)
  const listRef = useRef<HTMLOListElement>(null)
  const set = <K extends keyof LineDraft>(k: K, v: LineDraft[K]) => setD((s) => ({ ...s, [k]: v }))
  const trips = ds.trips

  const cities = useMemo(() => cityOptions(trips, 'city'), [trips])
  const companies = useMemo(() => longOptions(trips, 'company', d.subtype), [trips, d.subtype])
  const lineTypes = useMemo(() => longOptions(trips, 'lineType', d.subtype, d.company), [trips, d.subtype, d.company])
  const lineNames = useMemo(
    () => (d.mode === 'city' ? lineOptions(trips, d.city, d.subtype) : longOptions(trips, 'lineName', d.subtype, d.company)),
    [trips, d.mode, d.city, d.company, d.subtype],
  )
  const places = useMemo(() => placeOptions(trips, d.mode, d.mode === 'city' ? d.city : ''), [trips, d.mode, d.city])
  const uses = useMemo(() => stopUses(trips), [trips])

  const itemOf = new Map(items.map((x) => [x.k, x]))
  const name = (k: number) => clean(itemOf.get(k)?.v ?? '')
  const cur = routes[sel]
  // Blank rows are dropped on save, so the termini are the first and last filled rows.
  const toRoute = (r: EdRoute): LineRoute => {
    const keys = r.keys.filter(name)
    return {
      line: clean(r.line),
      stops: keys.map(name),
      dirs: keys.map((k) => itemOf.get(k)!.dir),
      skip: keys.flatMap((k, i) => (r.skip.includes(k) ? [i] : [])),
      color: r.color,
      kms: d.mode === 'long' && keys.some((k) => itemOf.get(k)!.km != null) ? keys.map((k) => itemOf.get(k)!.km ?? null) : undefined,
      stubs: r.stubs?.length ? r.stubs : undefined,
    }
  }
  const lr = routes.map(toRoute)
  const id = {
    ...d,
    city: d.mode === 'city' ? clean(d.city) : '',
    company: d.mode === 'long' ? clean(d.company) : '',
    lineType: d.mode === 'long' ? clean(d.lineType ?? '') : '',
  }
  const numbers = lr.map((r) => r.line)
  const duplicate = numbers.some((n) => n && ds.lines.some((l) => !l.deleted && l.id !== d.id && lineHas(l, { ...id, line: n })))
  const duplicateNumber = numbers.some((n, i) => n && numbers.findIndex((m) => sameText(m, n)) !== i)
  const needNumber = numbers.some((n) => !n)
  const errOf = (r: LineRoute) => routeError(r) ?? (routeStops(r).length < 2 ? 'needStops' : null)
  const routeErr = lr.map(errOf).find(Boolean)
  const savable = (rs: LineRoute[]) => !rs.some(errOf) && (rs.length < 2 || !!lineLayout(rs))
  const layout = !routeErr && lr.length > 1 ? lineLayout(lr) : undefined
  const shape = layout === null
  const error = duplicate
    ? t('lines.duplicate')
    : duplicateNumber
      ? t('lines.duplicateNumber')
      : routeErr
        ? t(`lines.${routeErr}`)
        : shape
          ? t('lines.shape')
          : needNumber
            ? t('lines.needNumber')
            : ''
  const showError = tried || duplicate || duplicateNumber || routeErr === 'repeatedStop' || shape

  const filled = cur.keys.flatMap((k, i) => (name(k) ? [i] : []))
  const ends = [filled[0] ?? cur.keys.length, filled[filled.length - 1] ?? -1]
  const setCur = (f: (r: EdRoute) => EdRoute) => setRoutes((rs) => rs.map((r, i) => (i === sel ? f(r) : r)))
  const update = (k: number, patch: Partial<Item>) => setItems((s) => s.map((x) => (x.k === k ? { ...x, ...patch } : x)))
  const flipR = (rs: EdRoute[]) => rs.map((r) => ({ ...r, keys: [...r.keys].reverse() }))
  // ↑ swaps stop m with p above it on every number where they are neighbours. A number reaching p from the same
  // stop, or leaving m towards the same stop, keeps its place on the route and passes the other one without stopping.
  // ↓ is the same with every list reversed, so ↑ on one stop and ↓ on the other do the same.
  const move = (i: number, by: number) => {
    const down = by > 0
    const rs = down ? flipR(routes) : routes
    const ks = rs[sel].keys
    const at = down ? ks.length - 1 - i : i
    const [o, p, m, n] = [ks[at - 2], ks[at - 1], ks[at], ks[at + 1]]
    const next = rs.map((r) => {
      const [jp, jm] = [r.keys.indexOf(p), r.keys.indexOf(m)]
      const keys = [...r.keys]
      if (jp >= 0 && jm === jp + 1) {
        ;[keys[jp], keys[jm]] = [m, p]
        return { ...r, keys }
      }
      if (jp >= 0 && jm < 0 && o !== undefined && r.keys[jp - 1] === o) {
        keys.splice(jp, 0, m)
        return { ...r, keys, skip: [...r.skip, m] }
      }
      if (jm >= 0 && jp < 0 && n !== undefined && r.keys[jm + 1] === n) {
        keys.splice(jm + 1, 0, p)
        return { ...r, keys, skip: [...r.skip, p] }
      }
      return r
    })
    // If passing through would leave a line that can't be saved, only the numbers where the two are neighbours swap.
    const swapOnly = rs.map((r, n) => (n === sel || (r.keys.includes(p) && r.keys[r.keys.indexOf(p) + 1] === m) ? next[n] : r))
    const pick = savable(next.map(toRoute)) || !savable(swapOnly.map(toRoute)) ? next : swapOnly
    setRoutes(down ? flipR(pick) : pick)
  }
  // Marks or clears a branch without stops at one end.
  const withStub = (stubs: End[] | undefined, top: boolean, on: boolean) => {
    const e: End = top ? 'top' : 'bottom'
    const rest = (stubs ?? []).filter((x) => x !== e)
    return on ? [...rest, e] : rest.length ? rest : undefined
  }
  const keep = (r: EdRoute, keys: number[]) => ({ ...r, keys, skip: r.skip.filter((k) => keys.includes(k)) })

  // Focusing inside the tap itself is what lets Android's WebView open the keyboard.
  const addStop = (top: boolean) => {
    const k = stopKey++
    flushSync(() => {
      setItems((x) => [...x, { k, v: '', dir: 'both' }])
      setCur((r) => ({ ...r, keys: top ? [k, ...r.keys] : [...r.keys, k] }))
    })
    listRef.current?.querySelector<HTMLInputElement>(`li[data-k="${k}"] input`)?.focus()
  }
  // A branch keeps this number's stops up to the chosen one; the rest is no longer this number's, and new stops are its own.
  const branchAt = (top: boolean, i: number) => setCur((r) => ({ ...keep(r, top ? r.keys.slice(i) : r.keys.slice(0, i + 1)), stubs: withStub(r.stubs, top, true) }))
  const branchOptions = (top: boolean) =>
    routes.length < 2
      ? []
      : cur.keys.flatMap((k, i) => {
          if (!name(k) || (top ? i < ends[0] : i > ends[1])) return []
          // At the number's own end: it turns into a branch without stops, if another number runs on from there.
          if (i === ends[top ? 0 : 1]) {
            const s = name(k).toLowerCase()
            const runsOn = (r: LineRoute) => ((x) => x >= 0 && (top ? x > 0 : x < r.stops.length - 1))(r.stops.findIndex((y) => y.toLowerCase() === s))
            if (cur.stubs?.includes(top ? 'top' : 'bottom') || !lr.some((r, j) => j !== sel && runsOn(r))) return []
            const flagged = toRoute({ ...cur, stubs: withStub(cur.stubs, top, true) })
            const l = lineLayout(lr.map((r, j) => (j === sel ? flagged : r)))
            return (top ? l?.top : l?.bottom)?.some((leg) => leg.routes.includes(sel) && !legKeys(leg).size) ? [{ i, stop: name(k) }] : []
          }
          const trial = toRoute(keep(cur, top ? cur.keys.slice(i) : cur.keys.slice(0, i + 1)))
          if (top) {
            trial.stops = ['\u0000', ...trial.stops]
            trial.dirs = ['both', ...trial.dirs!]
            trial.skip = trial.skip!.map((x) => x + 1)
          } else {
            trial.stops = [...trial.stops, '\u0000']
            trial.dirs = [...trial.dirs!, 'both']
          }
          const rs = lr.map((r, j) => (j === sel ? trial : r))
          return lineLayout(rs) ? [{ i, stop: name(k) }] : []
        })
  // With two branches at an end, the selected number can move onto the other one, or a branch can go for good.
  const legs = (top: boolean) => (layout ? (top ? layout.top : layout.bottom) : [])
  const legStops = (leg: Leg) => new Set(leg.path.stops.filter((x) => !isJunction(x) && !isTwin(x)).map((x) => x.toLowerCase()))
  const legKeys = (leg: Leg) => {
    const own = legStops(leg)
    return new Set(items.flatMap((x) => (own.has(name(x.k).toLowerCase()) ? [x.k] : [])))
  }
  // The skipped stops at one end of a key list: there the number ends earlier.
  const endRun = (keys: number[], skip: number[], atStart: boolean) => {
    const xs = atStart ? keys : [...keys].reverse()
    const n = xs.findIndex((k) => !skip.includes(k))
    return new Set(xs.slice(0, n < 0 ? xs.length : n))
  }
  // Puts a number onto a branch; `unserved` marks the branch's stops ∅, so it keeps ending where it did.
  const onto = (r: EdRoute, top: boolean, leg: Leg, unserved: boolean): EdRoute => {
    const own = legKeys(leg)
    const ownCount = (x: EdRoute) => x.keys.filter((k) => own.has(k)).length
    const src = leg.routes.map((n) => routes[n]).reduce((a, b) => (ownCount(b) > ownCount(a) ? b : a))
    const theirs = src.keys.filter((k) => own.has(k))
    const inLegs = (k: number) => legs(top).some((l) => legKeys(l).has(k))
    const mine = r.keys.filter((k) => !inLegs(k))
    // A number ending before the fork runs on to it along the trunk, and stops at the stops it used to skip at that end.
    const trunk = src.keys.filter((k) => !own.has(k))
    const at = trunk.indexOf(top ? mine[0] : mine[mine.length - 1])
    const fill = at < 0 ? [] : top ? trunk.slice(0, at) : trunk.slice(at + 1)
    const freed = r.keys.some(inLegs) ? new Set<number>() : endRun(mine, r.skip, top)
    const far = endRun(theirs, src.skip, top)
    return {
      ...r,
      stubs: withStub(r.stubs, top, !own.size),
      keys: top ? [...theirs, ...fill, ...mine] : [...mine, ...fill, ...theirs],
      skip: [
        ...r.skip.filter((k) => mine.includes(k) && !freed.has(k)),
        ...(unserved ? theirs : src.skip.filter((k) => theirs.includes(k) && !far.has(k))),
      ],
    }
  }
  const switchTo = (top: boolean, leg: Leg) => setCur((r) => onto(r, top, leg, false))
  // Numbers on a deleted branch move onto the other one, without stopping at its stops.
  const deleteLeg = (top: boolean, j: number, stop: string) => {
    if (!confirm(t('lines.confirmDeleteBranch', { stop }))) return
    const [gone, other] = [legs(top)[j], legs(top)[1 - j]]
    const own = legKeys(gone)
    // With a branch without stops on either side, no branch is left: every number ends at the junction. Otherwise
    // only numbers on the remaining branch keep a branch at this end.
    const none = !own.size || !legKeys(other).size
    setRoutes((rs) =>
      rs.map((r, n) => {
        const moved = r.keys.some((k) => own.has(k)) ? onto(r, top, other, true) : r
        return none || !other.routes.includes(n) ? { ...moved, stubs: withStub(moved.stubs, top, false) } : moved
      }),
    )
  }
  // The junction line in the selected number's list sits before row `at`. Moving it outwards makes the number's first
  // own stop shared (numbers on the other branch pass it); inwards the junction stop becomes its own (the other branch
  // loses it). The "only" moves change just this number: it takes the other branch's first stop, or drops the junction
  // stop. Only moves that leave a line that can be saved are offered. Top ends work on reversed lists.
  const fork = (top: boolean) => {
    const ls = legs(top)
    if (ls.length !== 2) return undefined
    const f = (rs: EdRoute[]) => (top ? flipR(rs) : rs)
    const rs = f(routes)
    const lk = ls.map(legKeys)
    const ck = rs[sel].keys
    // On a branch without stops the number's list ends at the junction stop.
    const x = ((y) => (y < 0 ? ls.findIndex((l, n) => !lk[n].size && l.routes.includes(sel)) : y))(lk.findIndex((l) => ck.some((k) => l.has(k))))
    const i = x < 0 ? -1 : lk[x].size ? ck.findIndex((k) => lk[x].has(k)) : ck.length
    const [j, b] = [ck[i - 1], ck[i]]
    if (j === undefined) return undefined
    const other = lk[1 - x]
    // Numbers on an other branch without stops end at the junction stop.
    const crosses = (r: EdRoute, n: number) =>
      other.size ? r.keys.includes(j) && other.has(r.keys[r.keys.indexOf(j) + 1]) : ls[1 - x].routes.includes(n)
    // A branch without stops exists only through its junction, so a move must not merge it away.
    const keepsFork = (lr: LineRoute[]) => lk.every((l) => l.size) || ((l) => (top ? l?.top : l?.bottom)?.length === 2)(lineLayout(lr))
    const op = (next: EdRoute[], ask?: string): ForkOp | undefined => {
      const lr = f(next).map(toRoute)
      return savable(lr) && keepsFork(lr) ? { next: f(next), ask } : undefined
    }
    const ask = (ns: number[]) => {
      const served = ns.filter((n) => !rs[n].skip.includes(j)).map((n) => clean(rs[n].line) || '?')
      return served.length ? t('lines.confirmDropStop', { stop: name(j), numbers: served.join(', ') }) : undefined
    }
    const losing = rs.flatMap((r, n) => (n !== sel && crosses(r, n) ? [n] : []))
    // The other numbers on this number's branch follow its "only" moves, passing a taken stop without stopping.
    const onLeg = (r: EdRoute, n: number) => (lk[x].size ? r.keys.includes(j) && lk[x].has(r.keys[r.keys.indexOf(j) + 1]) : ls[x].routes.includes(n))
    const mates = rs.flatMap((r, n) => (n !== sel && onLeg(r, n) ? [n] : []))
    const c = rs[ls[1 - x].routes[0]]?.keys.find((k) => other.has(k))
    const withC = (r: EdRoute) => r.keys.flatMap((k) => (k === j ? [j, c!] : [k]))
    return {
      at: top ? ck.length - i : i,
      outward: b === undefined ? undefined : op(
        rs.map((r, n) => {
          if (n === sel || !crosses(r, n)) return r
          const keys = [...r.keys]
          keys.splice(keys.indexOf(j) + 1, 0, b)
          return { ...r, keys, skip: [...r.skip, b] }
        }),
      ),
      inward: op(
        rs.map((r, n) => (losing.includes(n) ? keep(r, r.keys.filter((k) => k !== j)) : r)),
        ask(losing),
      ),
      take:
        c === undefined
          ? undefined
          : op(rs.map((r, n) => (n === sel ? keep(r, withC(r)) : mates.includes(n) ? { ...r, keys: withC(r), skip: [...r.skip, c] } : r))),
      drop: op(
        rs.map((r, n) => (n === sel || mates.includes(n) ? keep(r, r.keys.filter((k) => k !== j)) : r)),
        ask(mates),
      ),
    }
  }
  const forks = { top: fork(true), bottom: fork(false) }
  const runFork = (o: ForkOp) => (!o.ask || confirm(o.ask)) && setRoutes(o.next)
  // ↑/↓ on a stop next to a junction line moves the line instead.
  const rowMove = (i: number, by: number) => {
    const { top: ft, bottom: fb } = forks
    if (by < 0 && fb?.at === i) return { op: fb.outward }
    if (by < 0 && ft?.at === i) return { op: ft.inward }
    if (by > 0 && fb?.at === i + 1) return { op: fb.inward }
    if (by > 0 && ft?.at === i + 1) return { op: ft.outward }
    return undefined
  }
  const forkRow = (top: boolean) => {
    const fk = forks[top ? 'top' : 'bottom']!
    const [up, down, upOnly, downOnly] = top ? [fk.outward, fk.inward, fk.take, fk.drop] : [fk.inward, fk.outward, fk.drop, fk.take]
    const btn = (o: ForkOp | undefined, label: string, glyph: ReactNode, cls = iconCls) => (
      <button type="button" className={cls} disabled={!o} onClick={() => o && runFork(o)} aria-label={label} title={label}>
        {glyph}
      </button>
    )
    const dbl = (d: string) => (
      <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
        <path d={d} />
      </svg>
    )
    const half = 'shrink-0 rounded px-1.5 py-0.5 text-slate-500 active:bg-slate-100 disabled:opacity-30 dark:text-slate-400 dark:active:bg-slate-700'
    return (
      <li key={top ? 'fork-top' : 'fork-bottom'} className="flex items-center gap-1" aria-label={t('lines.fork')}>
        <span className="flex min-w-0 flex-1 items-center gap-2 pl-6 text-xs text-slate-500 dark:text-slate-400">
          <span className="flex-1 border-t-2 border-dashed border-slate-300 dark:border-slate-600" />
          {t('lines.fork')}
          <span className="flex-1 border-t-2 border-dashed border-slate-300 dark:border-slate-600" />
        </span>
        {btn(up, t('lines.forkUp'), '↑')}
        {btn(down, t('lines.forkDown'), '↓')}
        <span className="flex shrink-0 flex-col">
          {btn(upOnly, t('lines.forkUpOnly'), dbl('M2 6l4-4 4 4M2 10l4-4 4 4'), half)}
          {btn(downOnly, t('lines.forkDownOnly'), dbl('M2 2l4 4 4-4M2 6l4 4 4-4'), half)}
        </span>
      </li>
    )
  }
  const legName = (leg: Leg, top: boolean) => {
    const own = leg.path.stops.filter((x) => !isJunction(x) && !isTwin(x))
    // A branch without stops is named after its junction stop.
    const xs = own.length ? own : (layout?.trunk.stops ?? []).filter((x) => !isJunction(x) && !isTwin(x))
    return top ? xs[0] : xs[xs.length - 1]
  }
  const addNumber = () => {
    setRoutes((rs) => [...rs, { line: '', keys: [...cur.keys], skip: [...cur.skip] }])
    setSel(routes.length)
  }
  const removeNumber = () => {
    setRoutes((rs) => rs.filter((_, i) => i !== sel))
    setSel(0)
  }
  const reverse = () => {
    setRoutes((rs) => rs.map((r) => ({ ...r, keys: [...r.keys].reverse(), stubs: r.stubs?.map((e): End => (e === 'top' ? 'bottom' : 'top')) })))
    setItems((s) => s.map((x) => ({ ...x, dir: swapDir(x.dir) })))
  }

  const save = async () => {
    setTried(true)
    if (error) return
    const [first, ...more] = lr
    const stopPicks = Object.fromEntries(items.filter((x) => clean(x.v)).map((x) => [clean(x.v).toLowerCase(), x.pick ?? noPick()]))
    const rec = await saveLine({ ...d, ...first, more, stopPicks })
    onSaved(rec.id)
  }
  const remove = async () => {
    if (d.id && confirm(t('lines.confirmDelete'))) {
      await deleteLine(d.id)
      onDeleted()
    }
  }

  const numberField = (
    <Autocomplete
      value={cur.line}
      onChange={(v) => setCur((r) => ({ ...r, line: v }))}
      options={lineNames}
      autoCapitalize={d.mode === 'city' ? 'characters' : 'sentences'}
    />
  )
  const ends2 = (top: boolean) => {
    const opts = branchOptions(top)
    const label = t(top ? 'lines.branchTop' : 'lines.branchBottom')
    const ls = legs(top).length === 2 ? legs(top) : []
    const pick = (v: string) => {
      const [op, n] = [v[0], Number(v.slice(1))]
      if (op === 'b') branchAt(top, n)
      else if (op === 's') switchTo(top, ls[n])
      else if (op === 'd') deleteLeg(top, n, legName(ls[n], top))
    }
    return (
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnGhostCls} onClick={() => addStop(top)}>
          + {t(top ? 'lines.addStopTop' : 'lines.addStop')}
        </button>
        {routes.length > 1 && (
          <select
            className={`${btnGhostCls} max-w-full appearance-none`}
            value=""
            disabled={!opts.length && !ls.length}
            aria-label={label}
            onChange={(e) => e.target.value && pick(e.target.value)}
          >
            <option value="" disabled hidden>
              {top ? '↱' : '↳'} {label} ▾
            </option>
            {opts.map((o) => (
              <option key={o.i} value={`b${o.i}`}>
                {t(top ? 'lines.branchBefore' : 'lines.branchFrom', { stop: o.stop })}
              </option>
            ))}
            {ls.map((l, j) =>
              l.routes.includes(sel) ? null : (
                <option key={`s${j}`} value={`s${j}`}>
                  {t('lines.switchBranch', { stop: legName(l, top) })}
                </option>
              ),
            )}
            {ls.map((l, j) => (
              <option key={`d${j}`} value={`d${j}`}>
                {t('lines.deleteBranch', { stop: legName(l, top) })}
              </option>
            ))}
          </select>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">{t(d.id ? 'lines.edit' : 'lines.new')}</h2>
      <Segmented
        value={d.mode}
        onChange={(m) => setD((s) => ({ ...s, mode: m, subtype: m === 'city' ? CITY_TYPES[1] : LONG_TYPES[0] }))}
        options={[
          { value: 'city', label: t('app.newCity') },
          { value: 'long', label: t('app.newLong') },
        ]}
      />
      <Segmented
        value={d.subtype}
        onChange={(v) => set('subtype', v)}
        options={(d.mode === 'city' ? CITY_TYPES : LONG_TYPES).map((s) => ({ value: s as string, label: subtypeLabel(d.mode, s, true) }))}
      />
      {d.mode === 'city' ? (
        <Field label={t('field.city')}>
          <Autocomplete value={d.city} onChange={(v) => set('city', v)} options={cities} />
        </Field>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('field.company')}>
            <Autocomplete value={d.company} onChange={(v) => set('company', v)} options={companies} autoCapitalize="sentences" />
          </Field>
          <Field label={t('field.lineType')}>
            <Autocomplete value={d.lineType ?? ''} onChange={(v) => set('lineType', v)} options={lineTypes} autoCapitalize="sentences" />
          </Field>
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap gap-2" role="tablist">
          {routes.map((r, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === sel}
              onClick={() => setSel(i)}
              className={`flex items-center gap-1.5 rounded-full border-2 px-3 py-1 text-sm ${
                i === sel ? 'border-teal-600 font-semibold dark:border-teal-400' : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              <span className={`h-2.5 w-2.5 rounded-full ${routeColor(r, i)}`} />
              {clean(r.line) || '?'}
            </button>
          ))}
          <button type="button" onClick={addNumber} className="rounded-full border-2 border-dashed border-slate-300 px-3 py-1 text-sm text-slate-600 dark:border-slate-600 dark:text-slate-300">
            + {t('lines.addNumber')}
          </button>
        </div>
        <Field label={t(d.mode === 'city' ? 'field.line' : 'field.lineName')}>{numberField}</Field>
        <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">{t('lines.color')}</span>
            {PALETTE.map((c, ci) => (
              <button
                key={c}
                type="button"
                aria-label={`${t('lines.color')} ${ci + 1}`}
                aria-pressed={(cur.color ?? sel) % PALETTE.length === ci}
                onClick={() => setCur((r) => ({ ...r, color: ci }))}
                className={`h-6 w-6 rounded-full ${c} ${(cur.color ?? sel) % PALETTE.length === ci ? 'ring-2 ring-slate-500 ring-offset-2 dark:ring-offset-slate-900' : ''}`}
              />
            ))}
            {routes.length > 1 && (
              <button type="button" className={`${btnGhostCls} ml-auto`} onClick={removeNumber}>
                {t('lines.removeNumber')}
              </button>
            )}
          </div>
      </div>

      <Section title={t('lines.stops')}>
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('lines.dirHint')}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('lines.numbersHint')}</p>
        {(forks.top || forks.bottom) && <p className="text-xs text-slate-500 dark:text-slate-400">{t('lines.forkHint')}</p>}
        {d.mode === 'long' && <p className="text-xs text-slate-500 dark:text-slate-400">{t('lines.kmHint')}</p>}
        {ends2(true)}
        <ol ref={listRef} className="space-y-2">
          {cur.keys.map((k, i) => {
            const it = itemOf.get(k)!
            const [mu, md] = [rowMove(i, -1), rowMove(i, 1)]
            const skipped = cur.skip.includes(k)
            const linked = routes.flatMap((r, j) => (j !== sel && r.keys.includes(k) ? [j] : []))
            return (
              <Fragment key={k}>
              {forks.top?.at === i && forkRow(true)}
              {forks.bottom?.at === i && forkRow(false)}
              <li data-k={k} className="flex items-center gap-1">
                <span className="flex w-5 shrink-0 flex-col items-end gap-0.5" title={linked.length ? t('lines.shared') : undefined}>
                  <span className="text-xs tabular-nums text-slate-400">{i + 1}.</span>
                  {linked.length > 0 && (
                    <span className="flex flex-wrap justify-end gap-0.5" aria-label={t('lines.shared')}>
                      {linked.map((j) => (
                        <span key={j} className={`h-1.5 w-1.5 rounded-full ${routeColor(routes[j], j)}`} />
                      ))}
                    </span>
                  )}
                </span>
                {i <= ends[0] || i >= ends[1] ? <span className="w-7 shrink-0" /> : <DirToggle dir={it.dir} onChange={(dir) => update(k, { dir })} />}
                <button
                  type="button"
                  aria-pressed={skipped}
                  aria-label={t('lines.skip')}
                  onClick={() => setCur((r) => ({ ...r, skip: skipped ? r.skip.filter((x) => x !== k) : [...r.skip, k] }))}
                  className={`shrink-0 rounded-md px-1.5 py-2 text-sm leading-none ${
                    skipped ? 'bg-slate-500 text-white dark:bg-slate-400 dark:text-slate-900' : 'text-slate-400 active:bg-slate-100 dark:active:bg-slate-700'
                  }`}
                >
                  ∅
                </button>
                <div className={`min-w-0 flex-1 ${skipped ? 'opacity-50' : ''}`} aria-label={t('lines.stopN', { n: i + 1 })}>
                  {d.mode === 'city' ? (
                    <StopField
                      city={d.city}
                      value={it.v}
                      onChange={(v) => update(k, { v })}
                      pick={it.pick ?? noPick()}
                      onPick={(pick) => update(k, { pick })}
                      options={places}
                      groups={ds.stops}
                      uses={uses}
                    />
                  ) : (
                    <Autocomplete value={it.v} onChange={(v) => update(k, { v })} options={places} />
                  )}
                </div>
                {d.mode === 'long' && (
                  <Input
                    wrapCls={`w-20 shrink-0 ${skipped ? 'opacity-50' : ''}`}
                    type="number"
                    min="0"
                    step="0.1"
                    inputMode="decimal"
                    placeholder="km"
                    className="[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    value={it.km == null ? '' : String(it.km)}
                    onChange={(v) => update(k, { km: v === '' ? null : Number(v) })}
                    aria-label={t('lines.km', { stop: it.v || i + 1 })}
                  />
                )}
                <button type="button" className={iconCls} disabled={mu ? !mu.op : i === 0} onClick={() => (mu ? mu.op && runFork(mu.op) : move(i, -1))} aria-label={t('lines.moveUp')}>
                  ↑
                </button>
                <button type="button" className={iconCls} disabled={md ? !md.op : i === cur.keys.length - 1} onClick={() => (md ? md.op && runFork(md.op) : move(i, 1))} aria-label={t('lines.moveDown')}>
                  ↓
                </button>
                <button
                  type="button"
                  className={iconCls}
                  disabled={cur.keys.length <= 2}
                  onClick={() => setCur((r) => keep(r, r.keys.filter((x) => x !== k)))}
                  aria-label={t('common.remove')}
                >
                  ✕
                </button>
              </li>
              </Fragment>
            )
          })}
          {forks.bottom?.at === cur.keys.length && forkRow(false)}
        </ol>
        {ends2(false)}
        <button type="button" className={btnGhostCls} onClick={reverse}>
          ⇅ {t('lines.reverse')}
        </button>
      </Section>

      {showError && error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnCls} disabled={!numbers[0]} onClick={save}>
          {t('common.save')}
        </button>
        <button type="button" className={btnGhostCls} onClick={onCancel}>
          {t('common.cancel')}
        </button>
        {d.id && (
          <button type="button" className={`${btnDangerCls} ml-auto`} onClick={remove}>
            {t('common.delete')}
          </button>
        )}
      </div>
    </div>
  )
}
