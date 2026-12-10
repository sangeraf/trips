import { useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Autocomplete } from '../components/Autocomplete'
import { StatTiles } from '../components/BarList'
import { PeriodPicker } from '../components/PeriodPicker'
import { btnCls, btnDangerCls, btnGhostCls, Card, Empty, Field, Section, Segmented } from '../components/ui'
import { deleteLine, emptyLine, saveLine, type LineDraft } from '../db/repo'
import { CITY_TYPES, LONG_TYPES, type Dataset, type SavedLine, type StopDir, type Trip } from '../db/types'
import { subtypeLabel, useFormat } from '../i18n'
import { lineGraph, lineLoad, lineTrips, routeError, sameLine, type Branch, type LineLoad, type Route } from '../lib/lines'
import { avgMin, filterTrips, summarize } from '../lib/stats'
import { clean } from '../lib/text'
import { cityOptions, lineOptions, longOptions, placeOptions } from '../lib/suggest'
import { usePeriod } from '../lib/usePeriod'
import { useSettings } from '../store/settings'

const SUBTYPES = [...CITY_TYPES.map((s) => ['city', s] as const), ...LONG_TYPES.map((s) => ['long', s] as const)]

const savedLineLabel = (l: SavedLine) =>
  l.mode === 'city'
    ? `${subtypeLabel('city', l.subtype, true)} ${l.line}${l.city ? ` · ${l.city}` : ''}`
    : [l.company, l.lineType, l.line].filter(Boolean).join(' ')

export function LinesView({ ds, onOpenTrip }: { ds: Dataset; onOpenTrip: (t: Trip) => void }) {
  const { t } = useTranslation()
  const [openId, setOpenId] = useState<string | null>(null)
  const [editing, setEditing] = useState<LineDraft | null>(null)
  const lines = useMemo(() => ds.lines.filter((l) => !l.deleted), [ds.lines])
  const rides = useMemo(() => new Map(lines.map((l) => [l.id, lineTrips(l, ds.trips).length])), [lines, ds.trips])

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
                      {l.stops[0]} – {l.stops[l.stops.length - 1]} · {t('lines.stopCount', { count: l.stops.length })}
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

/** Rides on one segment; the bar's filled end is on the line's side, so bars line up. */
function LoadBar({ side, value, max, label }: { side: Side; value: number; max: number; label: string }) {
  return (
    <div className={`flex w-full items-center gap-1 text-xs ${side === 'right' ? 'flex-row-reverse' : ''}`} aria-label={`${label}: ${value}`}>
      <span className={`w-5 shrink-0 tabular-nums text-slate-700 dark:text-slate-200 ${side === 'right' ? 'text-right' : ''}`}>{value}</span>
      <div className={`flex h-2.5 min-w-0 flex-1 rounded-full bg-slate-100 dark:bg-slate-700 ${side === 'left' ? 'justify-end' : ''}`}>
        <div className="h-2.5 rounded-full bg-teal-600 dark:bg-teal-400" style={{ width: max ? `${(value / max) * 100}%` : 0 }} />
      </div>
    </div>
  )
}

function StopLabel({ stop, end }: { stop: string; end?: boolean }) {
  return (
    <span
      className={`relative max-w-full break-words rounded-xl border-2 border-teal-600 px-1.5 py-0.5 text-center text-xs leading-tight dark:border-teal-400 ${
        end ? 'bg-teal-600 font-semibold text-white dark:bg-teal-400 dark:text-slate-900' : 'bg-white dark:bg-slate-800'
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

const arrowCls = 'relative text-[0.55rem] leading-none'

/** One side of a split stretch: its stops (a dot, the name beside it) spaced evenly, one arrow on the line per segment. */
function BranchColumn({ side, branch, arrow, label, max }: { side: Side; branch: Branch; arrow: string; label: string; max: number }) {
  const cell = (lane: React.ReactNode, outer?: React.ReactNode) => (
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
            {cell(
              <span className={`${arrowCls} bg-white text-teal-700 dark:bg-slate-800 dark:text-teal-300`}>{arrow}</span>,
              <LoadBar side={side} value={n} max={max} label={label} />,
            )}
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

/** The line down the middle: ▼ rides on one side, ▲ on the other (by traffic side); one-way stretches split into two branches. */
function LoadGraph({ line, load }: { line: Route; load: LineLoad }) {
  const { t } = useTranslation()
  const trafficSide = useSettings((s) => s.trafficSide)
  const blocks = useMemo(() => lineGraph(line, load.edges), [line, load.edges])
  const s = line.stops
  const down = t('lines.towards', { stop: s[s.length - 1] })
  const up = t('lines.towards', { stop: s[0] })
  const sides: Record<Side, 'down' | 'up'> = trafficSide === 'right' ? { left: 'down', right: 'up' } : { left: 'up', right: 'down' }
  const arrow = { down: '▼', up: '▲' }
  const label = { down, up }
  return (
    <div className="space-y-3">
      <div className="grid gap-x-2 text-xs text-slate-500 dark:text-slate-400" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="break-words">
          {arrow[sides.left]} {label[sides.left]}
        </div>
        <div className="break-words text-right">
          {arrow[sides.right]} {label[sides.right]}
        </div>
      </div>
      <div>
        {blocks.map((b, i) => {
          if (b.kind === 'stop')
            return (
              <div key={i} className="relative flex justify-center">
                {i > 0 && <span className={`${lineCls} bottom-1/2`} />}
                {i < blocks.length - 1 && <span className={`${lineCls} top-1/2`} />}
                <StopLabel stop={b.stop} end={b.end} />
              </div>
            )
          if (b.kind === 'gap')
            return (
              <div key={i} className="grid" style={{ gridTemplateColumns: COLS }}>
                {(['left', 'right'] as const).map((side) => (
                  <div key={side} className={`flex items-center py-1.5 ${side === 'right' ? 'col-start-4 row-start-1 pl-1' : 'pr-1'}`}>
                    <LoadBar side={side} value={b[sides[side]]} max={load.max} label={label[sides[side]]} />
                  </div>
                ))}
                <div className="relative col-span-2 col-start-2 row-start-1 flex items-center text-slate-400">
                  <span className={lineCls} />
                  <span className={`${arrowCls} w-4 text-center`}>{arrow[sides.left]}</span>
                  <span className={`${arrowCls} w-4 text-center`}>{arrow[sides.right]}</span>
                </div>
              </div>
            )
          return (
            <div key={i}>
              <Fork />
              <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                {(['left', 'right'] as const).map((side) => (
                  <BranchColumn key={side} side={side} branch={b[sides[side]]} arrow={arrow[sides[side]]} label={label[sides[side]]} max={load.max} />
                ))}
              </div>
              <Fork join />
            </div>
          )
        })}
      </div>
      <div className="flex justify-between border-t border-slate-200 pt-2 text-sm dark:border-slate-700">
        <span className="text-slate-500 dark:text-slate-400">{t('lines.busiest')}</span>
        <span className="font-semibold tabular-nums">{load.max}</span>
      </div>
    </div>
  )
}

let stopKey = 0
type Item = { k: number; v: string; dir: StopDir }
const iconCls = 'shrink-0 rounded-md px-2 py-2 text-slate-500 active:bg-slate-100 disabled:opacity-30 dark:text-slate-400 dark:active:bg-slate-700'
const swapDir = (d: StopDir): StopDir => (d === 'down' ? 'up' : d === 'up' ? 'down' : d)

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
  const [stops, setStops] = useState<Item[]>(() =>
    (initial.stops.length >= 2 ? initial.stops : [...initial.stops, '', ''].slice(0, 2)).map((v, i) => ({ k: stopKey++, v, dir: initial.dirs?.[i] ?? 'both' })),
  )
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

  const kept = stops.filter((s) => clean(s.v))
  // Termini are the first and last filled rows: blank rows around them are dropped on save.
  const filled = stops.flatMap((s, i) => (clean(s.v) ? [i] : []))
  const ends = [filled[0] ?? stops.length, filled[filled.length - 1] ?? -1]
  const route: Route = { stops: kept.map((s) => clean(s.v)), dirs: kept.map((s) => s.dir) }
  const duplicate = ds.lines.some(
    (l) =>
      !l.deleted &&
      l.id !== d.id &&
      sameLine(l, {
        ...d,
        city: d.mode === 'city' ? clean(d.city) : '',
        company: d.mode === 'long' ? clean(d.company) : '',
        lineType: d.mode === 'long' ? clean(d.lineType ?? '') : '',
        line: clean(d.line),
      }),
  )
  const routeErr = routeError(route)
  const error = duplicate ? t('lines.duplicate') : routeErr ? t(`lines.${routeErr}`) : ''
  const canSave = !!d.line.trim() && !error

  const update = (i: number, patch: Partial<Item>) => setStops((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const move = (i: number, by: number) =>
    setStops((s) => {
      const next = [...s]
      ;[next[i], next[i + by]] = [next[i + by], next[i]]
      return next
    })

  // Focusing inside the tap itself is what lets Android's WebView open the keyboard.
  const addStop = () => {
    const k = stopKey++
    flushSync(() => setStops((x) => [...x, { k, v: '', dir: 'both' }]))
    listRef.current?.querySelector<HTMLInputElement>(`li[data-k="${k}"] input`)?.focus()
  }

  const save = async () => {
    setTried(true)
    if (!canSave) return
    const rec = await saveLine({ ...d, ...route })
    onSaved(rec.id)
  }
  const remove = async () => {
    if (d.id && confirm(t('lines.confirmDelete'))) {
      await deleteLine(d.id)
      onDeleted()
    }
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
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('field.city')}>
            <Autocomplete value={d.city} onChange={(v) => set('city', v)} options={cities} />
          </Field>
          <Field label={t('field.line')}>
            <Autocomplete value={d.line} onChange={(v) => set('line', v)} options={lineNames} autoCapitalize="characters" />
          </Field>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('field.company')}>
            <Autocomplete value={d.company} onChange={(v) => set('company', v)} options={companies} autoCapitalize="sentences" />
          </Field>
          <Field label={t('field.lineType')}>
            <Autocomplete value={d.lineType ?? ''} onChange={(v) => set('lineType', v)} options={lineTypes} autoCapitalize="sentences" />
          </Field>
          <Field label={t('field.lineName')}>
            <Autocomplete value={d.line} onChange={(v) => set('line', v)} options={lineNames} autoCapitalize="sentences" />
          </Field>
        </div>
      )}

      <Section title={t('lines.stops')}>
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('lines.dirHint')}</p>
        <ol ref={listRef} className="space-y-2">
          {stops.map((s, i) => (
            <li key={s.k} data-k={s.k} className="flex items-center gap-1">
              <span className="w-5 shrink-0 text-right text-xs tabular-nums text-slate-400">{i + 1}.</span>
              {i <= ends[0] || i >= ends[1] ? <span className="w-7 shrink-0" /> : <DirToggle dir={s.dir} onChange={(dir) => update(i, { dir })} />}
              <div className="min-w-0 flex-1" aria-label={t('lines.stopN', { n: i + 1 })}>
                <Autocomplete value={s.v} onChange={(v) => update(i, { v })} options={places} />
              </div>
              <button type="button" className={iconCls} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('lines.moveUp')}>
                ↑
              </button>
              <button type="button" className={iconCls} disabled={i === stops.length - 1} onClick={() => move(i, 1)} aria-label={t('lines.moveDown')}>
                ↓
              </button>
              <button
                type="button"
                className={iconCls}
                disabled={stops.length <= 2}
                onClick={() => setStops((x) => x.filter((_, j) => j !== i))}
                aria-label={t('common.remove')}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnGhostCls} onClick={addStop}>
            + {t('lines.addStop')}
          </button>
          <button type="button" className={btnGhostCls} onClick={() => setStops((x) => [...x].reverse().map((s) => ({ ...s, dir: swapDir(s.dir) })))}>
            ⇅ {t('lines.reverse')}
          </button>
        </div>
      </Section>

      {(tried || duplicate || routeErr === 'repeatedStop') && error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnCls} disabled={!d.line.trim()} onClick={save}>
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
