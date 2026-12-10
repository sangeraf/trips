import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Autocomplete } from '../components/Autocomplete'
import { StatTiles } from '../components/BarList'
import { PeriodPicker } from '../components/PeriodPicker'
import { btnCls, btnDangerCls, btnGhostCls, Card, Empty, Field, Section, Segmented } from '../components/ui'
import { deleteLine, emptyLine, saveLine, type LineDraft } from '../db/repo'
import { CITY_TYPES, LONG_TYPES, type Dataset, type SavedLine, type Trip } from '../db/types'
import { subtypeLabel, useFormat } from '../i18n'
import { lineGraph, lineLoad, lineStops, lineTrips, reverseRoute, routeError, sameLine, type LineLoad, type Route } from '../lib/lines'
import { avgMin, filterTrips, summarize } from '../lib/stats'
import { clean } from '../lib/text'
import { cityOptions, lineOptions, longOptions, placeOptions } from '../lib/suggest'
import { usePeriod } from '../lib/usePeriod'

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
                      {l.shape === 'ring' ? `${l.stops[0]} ↺` : `${l.stops[0]} – ${l.stops[l.stops.length - 1]}`} · {t('lines.stopCount', { count: lineStops(l).length })}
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

function LoadBar({ arrow, value, max, label }: { arrow: string; value: number; max: number; label: string }) {
  return (
    <div className="flex items-center gap-2 text-xs" aria-label={`${label}: ${value}`}>
      <span className="w-3 shrink-0 text-center text-slate-400">{arrow}</span>
      <div className="h-2.5 min-w-0 flex-1 rounded-full bg-slate-100 dark:bg-slate-700">
        <div className="h-2.5 rounded-full bg-teal-600 dark:bg-teal-400" style={{ width: max ? `${(value / max) * 100}%` : 0 }} />
      </div>
      <span className="w-10 shrink-0 text-right tabular-nums text-slate-700 dark:text-slate-200">{value}</span>
    </div>
  )
}

/** Vertical stop list with the number of rides on each neighbouring pair: one bar per direction, one on loops. */
function LoadGraph({ line, load }: { line: Route; load: LineLoad }) {
  const { t } = useTranslation()
  const { nodes, gaps } = useMemo(() => lineGraph(line, load.edges), [line, load.edges])
  const ring = line.shape === 'ring'
  const s = line.stops
  const down = t('lines.towards', { stop: s[s.length - 1] })
  const up = t('lines.towards', { stop: s[0] })
  const oneWay = t(ring ? 'lines.ringDir' : 'lines.loopDir')
  const hasLoop = ring || !!line.endLoop?.length || !!line.startLoop?.length
  return (
    <div className="space-y-3">
      <div className="space-y-0.5 text-xs text-slate-500 dark:text-slate-400">
        {!ring && <div className="break-words">▼ {down}</div>}
        {!ring && <div className="break-words">▲ {up}</div>}
        {hasLoop && <div className="break-words">↓ {oneWay}</div>}
      </div>
      <ol>
        {nodes.map((n, i) => {
          const g = gaps[i]
          return (
            <li key={i}>
              <div className="flex items-center gap-2">
                <span
                  className={`h-3 w-3 shrink-0 rounded-full border-2 border-teal-600 dark:border-teal-400 ${n.side ? 'border-dotted' : ''} ${n.end ? 'bg-teal-600 dark:bg-teal-400' : 'bg-white dark:bg-slate-800'}`}
                />
                <span className={`min-w-0 break-words text-sm ${n.end ? 'font-semibold' : ''}`}>
                  {n.back ? '↺ ' : ''}
                  {n.stop}
                </span>
                {n.side && (
                  <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{t(n.side === 'down' ? 'lines.onlyDown' : 'lines.onlyUp')}</span>
                )}
              </div>
              {g && (
                <div className={`ml-[5px] space-y-1 border-l-2 border-teal-600 py-1.5 pl-4 dark:border-teal-400 ${'one' in g ? 'border-dashed' : ''}`}>
                  {'one' in g ? (
                    <LoadBar arrow="↓" value={g.one} max={load.max} label={`${n.stop} → ${nodes[i + 1].stop}`} />
                  ) : (
                    <>
                      <LoadBar arrow="▼" value={g.down} max={load.max} label={down} />
                      <LoadBar arrow="▲" value={g.up} max={load.max} label={up} />
                    </>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      <div className="flex justify-between border-t border-slate-200 pt-2 text-sm dark:border-slate-700">
        <span className="text-slate-500 dark:text-slate-400">{t('lines.busiest')}</span>
        <span className="font-semibold tabular-nums">{load.max}</span>
      </div>
    </div>
  )
}

let stopKey = 0
type Item = { k: number; v: string }
const toItems = (xs: string[]) => xs.map((v) => ({ k: stopKey++, v }))
const values = (xs: Item[]) => xs.map((s) => clean(s.v)).filter(Boolean)
const iconCls = 'shrink-0 rounded-md px-2 py-2 text-slate-500 active:bg-slate-100 disabled:opacity-30 dark:text-slate-400 dark:active:bg-slate-700'

/** Editable ordered stops with move, remove and add. */
function StopList({ items, onChange, places, min }: { items: Item[]; onChange: (xs: Item[]) => void; places: ReturnType<typeof placeOptions>; min: number }) {
  const { t } = useTranslation()
  const move = (i: number, by: number) => {
    const next = [...items]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    onChange(next)
  }
  return (
    <>
      {items.length > 0 && (
        <ol className="space-y-2">
          {items.map((s, i) => (
            <li key={s.k} className="flex items-center gap-1">
              <span className="w-6 shrink-0 text-right text-xs tabular-nums text-slate-400">{i + 1}.</span>
              <div className="min-w-0 flex-1" aria-label={t('lines.stopN', { n: i + 1 })}>
                <Autocomplete value={s.v} onChange={(v) => onChange(items.map((x, j) => (j === i ? { ...x, v } : x)))} options={places} />
              </div>
              <button type="button" className={iconCls} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('lines.moveUp')}>
                ↑
              </button>
              <button type="button" className={iconCls} disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={t('lines.moveDown')}>
                ↓
              </button>
              <button
                type="button"
                className={iconCls}
                disabled={items.length <= min}
                onClick={() => onChange(items.filter((_, j) => j !== i))}
                aria-label={t('common.remove')}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
      )}
      <button type="button" className={btnGhostCls} onClick={() => onChange([...items, { k: stopKey++, v: '' }])}>
        + {t('lines.addStop')}
      </button>
    </>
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
  const [stops, setStops] = useState(() => toItems(initial.stops.length >= 2 ? initial.stops : [...initial.stops, '', ''].slice(0, 2)))
  const [back, setBack] = useState(() => (initial.backVia ? toItems(initial.backVia) : null))
  const [endLoop, setEndLoop] = useState(() => (initial.endLoop?.length ? toItems(initial.endLoop) : null))
  const [startLoop, setStartLoop] = useState(() => (initial.startLoop?.length ? toItems(initial.startLoop) : null))
  const [tried, setTried] = useState(false)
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

  const filled = values(stops)
  const ring = d.shape === 'ring'
  const route: Route = ring
    ? { stops: filled, shape: 'ring' }
    : {
        stops: filled,
        shape: 'line',
        backVia: back ? values(back) : undefined,
        endLoop: endLoop ? values(endLoop) : undefined,
        startLoop: startLoop ? values(startLoop) : undefined,
      }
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
  const showError = tried || duplicate || routeErr === 'repeatedStop' || routeErr === 'backOrder'
  const canSave = !!d.line.trim() && !error
  const first = filled[0] ?? '…'
  const last = filled.length > 1 ? filled[filled.length - 1] : '…'

  const reverse = () => {
    const keep = (xs: Item[] | null) => xs?.filter((s) => clean(s.v))
    const r = reverseRoute<Item>({
      stops: keep(stops) ?? [],
      shape: d.shape,
      backVia: keep(back),
      endLoop: keep(endLoop),
      startLoop: keep(startLoop),
    })
    setStops(r.stops.length >= 2 ? r.stops : [...r.stops, ...toItems(['', ''])].slice(0, 2))
    setBack(r.backVia ?? null)
    setEndLoop(r.endLoop ?? null)
    setStartLoop(r.startLoop ?? null)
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

      <Section title={t('lines.shape')}>
        <Segmented
          value={ring ? 'ring' : 'line'}
          onChange={(v) => set('shape', v)}
          options={[
            { value: 'line' as const, label: t('lines.shapeLine') },
            { value: 'ring' as const, label: t('lines.shapeRing') },
          ]}
        />
        {ring && <p className="text-xs text-slate-500 dark:text-slate-400">{t('lines.ringHint')}</p>}
      </Section>

      <Section title={t(ring ? 'lines.stops' : 'lines.outward')}>
        <StopList items={stops} onChange={setStops} places={places} min={2} />
      </Section>

      {!ring && (
        <>
          {endLoop ? (
            <Section title={t('lines.endLoop')}>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('lines.loopHint', { stop: last })}</p>
              <StopList items={endLoop} onChange={setEndLoop} places={places} min={1} />
              <button type="button" className={btnGhostCls} onClick={() => setEndLoop(null)}>
                ✕ {t('lines.removeLoop')}
              </button>
            </Section>
          ) : (
            <button type="button" className={btnGhostCls} onClick={() => setEndLoop(toItems(['']))}>
              + {t('lines.endLoop')}
            </button>
          )}
          <Section title={t('lines.back')}>
            <Segmented
              value={back ? 'custom' : 'same'}
              onChange={(v) => setBack(v === 'custom' ? toItems(filled.slice(1, -1).reverse()) : null)}
              options={[
                { value: 'same' as const, label: t('lines.backSame') },
                { value: 'custom' as const, label: t('lines.backCustom') },
              ]}
            />
            {back && (
              <>
                <p className="break-words text-xs text-slate-500 dark:text-slate-400">{t('lines.backHint', { from: last, to: first })}</p>
                <StopList items={back} onChange={setBack} places={places} min={0} />
              </>
            )}
          </Section>
          {startLoop ? (
            <Section title={t('lines.startLoop')}>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('lines.loopHint', { stop: first })}</p>
              <StopList items={startLoop} onChange={setStartLoop} places={places} min={1} />
              <button type="button" className={btnGhostCls} onClick={() => setStartLoop(null)}>
                ✕ {t('lines.removeLoop')}
              </button>
            </Section>
          ) : (
            <button type="button" className={btnGhostCls} onClick={() => setStartLoop(toItems(['']))}>
              + {t('lines.startLoop')}
            </button>
          )}
        </>
      )}

      <button type="button" className={btnGhostCls} onClick={reverse}>
        ⇅ {t('lines.reverse')}
      </button>

      {showError && error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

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
