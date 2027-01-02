import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Autocomplete } from '../components/Autocomplete'
import { Input } from '../components/Input'
import { btnCls, btnGhostCls, Card, Empty, Field, inputCls, Section } from '../components/ui'
import { mergeStopGroups, saveStopGroup, splitStopName, type StopGroupDraft } from '../db/repo'
import type { Dataset, StopGroup, StopName, StopRef, Trip } from '../db/types'
import { useBackStep } from '../lib/back'
import { lineRoutes, sameText } from '../lib/lines'
import { freeTitle, groupLabel, resolveGroup, resolveStop, stopMap } from '../lib/stops'
import type { Option } from '../lib/suggest'
import { normalize } from '../lib/text'
import { TripList } from './TripList'

/** The trip list opened from the editor: the whole group's, or one name's. */
type Listing = { name?: string } | null

/** Per name: how many trips and lines use it, and the line numbers they are on. */
function nameUses(ds: Dataset) {
  const m = new Map<string, { trips: number; lines: Set<string> }>()
  const all = stopMap(ds.stops)
  const at = (ref: StopRef | null | undefined) => {
    const r = resolveStop(all, ref)
    if (!r?.name) return undefined
    const k = `${r.group.id}|${r.name.id}`
    let u = m.get(k)
    if (!u) m.set(k, (u = { trips: 0, lines: new Set() }))
    return u
  }
  for (const t of ds.trips) {
    if (t.deleted || t.mode !== 'transit') continue
    for (const r of new Set([t.fromStop, t.toStop])) {
      const u = at(r)
      if (u) {
        u.trips++
        if (t.line.trim()) u.lines.add(t.line.trim())
      }
    }
  }
  for (const l of ds.lines) {
    if (l.deleted) continue
    for (const r of Object.values(l.stopRefs ?? {})) {
      const u = at(r)
      for (const x of lineRoutes(l)) if (u && x.line.trim()) u.lines.add(x.line.trim())
    }
  }
  return m
}

/** Per group: how many saved lines and trips use it. */
function groupCounts(ds: Dataset) {
  const all = stopMap(ds.stops)
  const m = new Map<string, { lines: number; trips: number }>()
  const count = (refs: (StopRef | null | undefined)[], k: 'lines' | 'trips') => {
    for (const id of new Set(refs.map((r) => resolveGroup(all, r?.group)?.id))) {
      if (!id) continue
      const c = m.get(id) ?? { lines: 0, trips: 0 }
      c[k]++
      m.set(id, c)
    }
  }
  for (const t of ds.trips) if (!t.deleted && t.mode === 'transit') count([t.fromStop, t.toStop], 'trips')
  for (const l of ds.lines) if (!l.deleted) count(Object.values(l.stopRefs ?? {}), 'lines')
  return m
}

/** Megállók: city stop groups; the main name is used in statistics, trips and lines show the name picked on them. */
export function StopsView({ ds, onOpenTrip }: { ds: Dataset; onOpenTrip: (t: Trip) => void }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<StopGroup | null>(null)
  // Kept here, so the trip list stays open when the editor remounts on a change to its group.
  const [listing, setListing] = useState<Listing>(null)
  // Cleanup deletes a group once nothing uses it, e.g. after its last trip is deleted from the list: the editor then closes.
  const live = editing ? resolveGroup(stopMap(ds.stops), editing.id) : undefined
  const isOpen = !!live
  useBackStep(isOpen, () => setEditing(null))
  useBackStep(isOpen && !!listing, () => setListing(null))
  const back = useRef<{ id: string; y: number } | null>(null)
  const open = (g: StopGroup) => {
    back.current = { id: g.id, y: window.scrollY }
    setEditing(g)
    setListing(null)
    window.scrollTo(0, 0)
  }
  const close = (id?: string) => {
    if (back.current && id) back.current.id = id
    setEditing(null)
    setListing(null)
  }
  useLayoutEffect(() => {
    if (isOpen || !back.current) return
    const { id, y } = back.current
    back.current = null
    window.scrollTo(0, y)
    const card = document.querySelector(`[data-stop="${CSS.escape(id)}"]`)
    if (!card) return
    const r = card.getBoundingClientRect()
    const top = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
    const bottom = document.querySelector('nav')?.getBoundingClientRect().top ?? window.innerHeight
    if (r.top < top || r.bottom > bottom) window.scrollBy(0, (r.top + r.bottom - top - bottom) / 2)
  }, [isOpen])
  const uses = useMemo(() => nameUses(ds), [ds])
  const counts = useMemo(() => groupCounts(ds), [ds])
  const groups = useMemo(() => {
    const n = normalize(q)
    return ds.stops
      .filter((g) => !g.deleted && (!n || [g.city, groupLabel(g), ...g.names.map((x) => x.name)].some((x) => normalize(x).includes(n))))
      .sort((a, b) => a.city.localeCompare(b.city) || groupLabel(a).localeCompare(groupLabel(b)))
  }, [ds.stops, q])

  if (live) {
    return <StopForm key={live.updatedAt} ds={ds} group={live} listing={listing} setListing={setListing} uses={uses} trips={counts.get(live.id)?.trips ?? 0} onClose={close} onOpenTrip={onOpenTrip} />
  }

  return (
    <div className="space-y-3">
      <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('stops.search')} aria-label={t('stops.search')} />
      {!groups.length && <Empty>{t('stops.empty')}</Empty>}
      {groups.map((g, i) => {
        const head = !i || !sameText(groups[i - 1].city, g.city) ? g.city || '—' : null
        const c = counts.get(g.id)
        return (
          <div key={g.id} data-stop={g.id} className="space-y-2">
            {head && <h2 className="pt-1 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{head}</h2>}
            <Card onClick={() => open(g)}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 break-words font-medium">{groupLabel(g)}</span>
                <span className="shrink-0 text-xs text-slate-500">
                  {t('stops.lineCount', { count: c?.lines ?? 0 })} · {t('stops.tripCount', { count: c?.trips ?? 0 })}
                </span>
              </div>
              {g.names.map((n) => (
                <div key={n.id} className={`break-words text-sm ${n.kind === 'legacy' ? 'text-slate-400 line-through' : 'text-slate-600 dark:text-slate-300'}`}>
                  {n.name}
                </div>
              ))}
            </Card>
          </div>
        )
      })}
    </div>
  )
}

function StopForm({
  ds,
  group,
  listing,
  setListing,
  uses,
  trips,
  onClose,
  onOpenTrip,
}: {
  ds: Dataset
  group: StopGroup
  listing: Listing
  setListing: (v: Listing) => void
  uses: ReturnType<typeof nameUses>
  trips: number
  onClose: (id?: string) => void
  onOpenTrip: (t: Trip) => void
}) {
  const { t } = useTranslation()
  const [d, setD] = useState<StopGroupDraft>({ id: group.id, createdAt: group.createdAt, city: group.city, title: groupLabel(group), names: group.names })
  const [splitting, setSplitting] = useState<StopName | null>(null)
  const [splitLines, setSplitLines] = useState<string[]>([])
  const use = (n: StopName) => uses.get(`${group.id}|${n.id}`)
  const others = ds.stops
    .filter((g) => !g.deleted && g.id !== group.id)
    .sort((a, b) => Number(!sameText(a.city, group.city)) - Number(!sameText(b.city, group.city)) || a.city.localeCompare(b.city) || groupLabel(a).localeCompare(groupLabel(b)))
  const cities = useMemo(() => {
    const n = new Map<string, Option>()
    for (const g of ds.stops) {
      const c = g.city.trim()
      if (g.deleted || !c) continue
      const o = n.get(c.toLowerCase()) ?? { value: c, count: 0 }
      o.count++
      n.set(c.toLowerCase(), o)
    }
    return [...n.values()]
  }, [ds.stops])
  const setName = (id: string, patch: Partial<StopName>) => setD((s) => ({ ...s, names: s.names.map((n) => (n.id === id ? { ...n, ...patch } : n)) }))
  const title = d.title.trim() || d.names.find((n) => n.name.trim())?.name.trim() || ''
  const taken = !!title && freeTitle(ds.stops, d.city, title, group.id) !== title
  const valid = d.names.some((n) => n.name.trim()) && !taken

  const save = async () => {
    await saveStopGroup(d)
    onClose()
  }
  const merge = async (into: string) => {
    const target = others.find((g) => g.id === into)
    if (target && confirm(t('stops.confirmMerge', { from: groupLabel(group), into: groupLabel(target) }))) {
      await mergeStopGroups(into, group.id)
      onClose(into)
    }
  }
  const split = async () => {
    if (!splitting) return
    await splitStopName(group.id, splitting.id, splitLines.length ? splitLines : null)
    onClose()
  }

  if (listing) {
    const name = listing.name ? d.names.find((n) => n.id === listing.name)?.name : undefined
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <button type="button" className={`${btnGhostCls} min-w-0 break-words`} onClick={() => setListing(null)}>
            ← {title}
            {name && name !== title ? ` · ${name}` : ''}
          </button>
        </div>
        <TripList ds={ds} modes={['transit']} stopGroup={group.id} stopName={listing.name} onOpen={onOpenTrip} />
      </div>
    )
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) void save()
      }}
    >
      <h1 className="break-words text-xl font-semibold">{title || t('stops.edit')}</h1>
      <Field label={t('stops.title')}>
        <Input value={d.title} onChange={(v) => setD((s) => ({ ...s, title: v }))} autoCapitalize="sentences" />
        {taken && <p className="mt-1 text-xs text-red-600">{t('stops.titleTaken')}</p>}
      </Field>
      {trips > 0 && (
        <button type="button" className={`${btnGhostCls} w-full`} onClick={() => setListing({})}>
          {t('stops.showTrips', { count: trips })}
        </button>
      )}
      <Field label={t('field.city')}>
        <Autocomplete value={d.city} onChange={(v) => setD((s) => ({ ...s, city: v }))} options={cities} autoCapitalize="sentences" />
      </Field>
      <Section title={t('stops.names')}>
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('stops.kindHint')}</p>
        {d.names.map((n) => {
          const u = use(n)
          const saved = group.names.some((x) => x.id === n.id)
          return (
            <div key={n.id} className="space-y-1">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-pressed={n.kind === 'legacy'}
                  aria-label={t('stops.legacy')}
                  onClick={() => setName(n.id, { kind: n.kind === 'legacy' ? 'other' : 'legacy' })}
                  className={`shrink-0 rounded-md px-1.5 py-2 text-sm leading-none ${
                    n.kind === 'legacy' ? 'bg-slate-500 text-white dark:bg-slate-400 dark:text-slate-900' : 'text-slate-400 active:bg-slate-100 dark:active:bg-slate-700'
                  }`}
                >
                  ∅
                </button>
                <div className={`min-w-0 flex-1 ${n.kind === 'legacy' ? 'opacity-60 [&_input]:line-through' : ''}`}>
                  <Input value={n.name} onChange={(v) => setName(n.id, { name: v })} autoCapitalize="sentences" aria-label={t('stops.names')} />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pl-1 text-xs text-slate-500">
                <span>
                  {u?.trips ? (
                    <button type="button" className="text-teal-700 underline dark:text-teal-400" onClick={() => setListing({ name: n.id })}>
                      {t('stops.uses', { count: u.trips })}
                    </button>
                  ) : (
                    t('stops.uses', { count: 0 })
                  )}
                  {u?.lines.size ? ` · ${[...u.lines].sort().join(', ')}` : ''}
                </span>
                {saved && group.names.length > 1 && !!u && (
                  <button type="button" className="text-teal-700 dark:text-teal-400" onClick={() => (setSplitting(n), setSplitLines([]))}>
                    {t('stops.split')}
                  </button>
                )}
              </div>
              {splitting?.id === n.id && u && (
                <div className="space-y-2 rounded-lg bg-slate-100 p-2 text-sm dark:bg-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t('stops.splitHint')}</p>
                  <div className="flex flex-wrap gap-2">
                    {[...u.lines].sort().map((l) => (
                      <label key={l} className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={splitLines.includes(l)}
                          onChange={(e) => setSplitLines((s) => (e.target.checked ? [...s, l] : s.filter((x) => x !== l)))}
                        />
                        {l}
                      </label>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className={btnCls} onClick={() => void split()}>
                      {t('stops.split')}
                      {splitLines.length ? '' : ` · ${t('stops.allLines')}`}
                    </button>
                    <button type="button" className={btnGhostCls} onClick={() => setSplitting(null)}>
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </Section>
      {others.length > 0 && (
        <Field label={t('stops.merge')}>
          <select className={inputCls} value="" onChange={(e) => e.target.value && void merge(e.target.value)}>
            <option value="" />
            {others.map((g) => (
              <option key={g.id} value={g.id}>
                {groupLabel(g)}
                {sameText(g.city, group.city) ? '' : ` · ${g.city || '—'}`}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t('stops.mergeHint')}</p>
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnCls} disabled={!valid}>
          {t('common.save')}
        </button>
        <button type="button" className={btnGhostCls} onClick={() => onClose()}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  )
}
