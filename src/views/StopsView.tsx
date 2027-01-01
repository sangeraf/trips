import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../components/Input'
import { btnCls, btnDangerCls, btnGhostCls, Card, Empty, Field, inputCls, Section } from '../components/ui'
import { deleteStopGroup, mergeStopGroups, saveStopGroup, splitStopName, type StopGroupDraft } from '../db/repo'
import { STOP_NAME_KINDS, type Dataset, type StopGroup, type StopName, type StopRef } from '../db/types'
import { useBackStep } from '../lib/back'
import { lineRoutes, sameText } from '../lib/lines'
import { groupLabel } from '../lib/stops'
import { newId, normalize } from '../lib/text'

/** Per name: how many trips and lines use it, and the line numbers they are on. */
function nameUses(ds: Dataset) {
  const m = new Map<string, { trips: number; lines: Set<string> }>()
  const at = (r: StopRef | null | undefined) => {
    if (!r) return undefined
    const k = `${r.group}|${r.name}`
    let u = m.get(k)
    if (!u) m.set(k, (u = { trips: 0, lines: new Set() }))
    return u
  }
  for (const t of ds.trips) {
    if (t.deleted || t.mode !== 'city') continue
    for (const r of new Set([t.fromStop, t.toStop])) {
      const u = at(r)
      if (u) {
        u.trips++
        if (t.line.trim()) u.lines.add(t.line.trim())
      }
    }
  }
  for (const l of ds.lines) {
    if (l.deleted || l.mode !== 'city') continue
    for (const r of Object.values(l.stopRefs ?? {})) {
      const u = at(r)
      for (const x of lineRoutes(l)) if (u && x.line.trim()) u.lines.add(x.line.trim())
    }
  }
  return m
}

/** Megállók: city stop groups; the main name is used in statistics, trips and lines show the name picked on them. */
export function StopsView({ ds }: { ds: Dataset }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<StopGroup | null>(null)
  useBackStep(!!editing, () => setEditing(null))
  const back = useRef<{ id: string; y: number } | null>(null)
  const open = (g: StopGroup) => {
    back.current = { id: g.id, y: window.scrollY }
    setEditing(g)
    window.scrollTo(0, 0)
  }
  const close = (id?: string) => {
    if (back.current && id) back.current.id = id
    setEditing(null)
  }
  useLayoutEffect(() => {
    if (editing || !back.current) return
    const { id, y } = back.current
    back.current = null
    window.scrollTo(0, y)
    const card = document.querySelector(`[data-stop="${CSS.escape(id)}"]`)
    if (!card) return
    const r = card.getBoundingClientRect()
    const top = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
    const bottom = document.querySelector('nav')?.getBoundingClientRect().top ?? window.innerHeight
    if (r.top < top || r.bottom > bottom) window.scrollBy(0, (r.top + r.bottom - top - bottom) / 2)
  }, [editing])
  const uses = useMemo(() => nameUses(ds), [ds])
  const groupUses = (g: StopGroup) => g.names.reduce((n, x) => n + (uses.get(`${g.id}|${x.id}`)?.trips ?? 0), 0)
  const groups = useMemo(() => {
    const n = normalize(q)
    return ds.stops
      .filter((g) => !g.deleted && (!n || normalize(g.city).includes(n) || g.names.some((x) => normalize(x.name).includes(n))))
      .sort((a, b) => a.city.localeCompare(b.city) || groupLabel(a).localeCompare(groupLabel(b)))
  }, [ds.stops, q])

  if (editing) {
    const live = ds.stops.find((g) => g.id === editing.id && !g.deleted)
    return <StopForm key={live?.updatedAt} ds={ds} group={live ?? editing} uses={uses} onClose={close} />
  }

  return (
    <div className="space-y-3">
      <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('stops.search')} aria-label={t('stops.search')} />
      {!groups.length && <Empty>{t('stops.empty')}</Empty>}
      {groups.map((g, i) => {
        const head = !i || !sameText(groups[i - 1].city, g.city) ? g.city || '—' : null
        const others = g.names.filter((n) => n.kind !== 'main')
        return (
          <div key={g.id} data-stop={g.id} className="space-y-2">
            {head && <h2 className="pt-1 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{head}</h2>}
            <Card onClick={() => open(g)}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 break-words font-medium">{groupLabel(g)}</span>
                <span className="shrink-0 text-xs text-slate-500">{t('stops.uses', { count: groupUses(g) })}</span>
              </div>
              {others.length > 0 && (
                <div className="break-words text-sm text-slate-600 dark:text-slate-300">
                  {others.map((n) => (n.kind === 'legacy' ? `${n.name} (${t('stops.legacy').toLowerCase()})` : n.name)).join(', ')}
                </div>
              )}
            </Card>
          </div>
        )
      })}
    </div>
  )
}

function StopForm({ ds, group, uses, onClose }: { ds: Dataset; group: StopGroup; uses: ReturnType<typeof nameUses>; onClose: (id?: string) => void }) {
  const { t } = useTranslation()
  const [d, setD] = useState<StopGroupDraft>({ id: group.id, createdAt: group.createdAt, city: group.city, names: group.names })
  const [splitting, setSplitting] = useState<StopName | null>(null)
  const [splitLines, setSplitLines] = useState<string[]>([])
  const use = (n: StopName) => uses.get(`${group.id}|${n.id}`)
  const total = group.names.reduce((s, n) => s + (use(n)?.trips ?? 0), 0)
  const others = ds.stops.filter((g) => !g.deleted && g.id !== group.id && sameText(g.city.trim(), group.city.trim())).sort((a, b) => groupLabel(a).localeCompare(groupLabel(b)))
  const setName = (id: string, patch: Partial<StopName>) =>
    setD((s) => ({
      ...s,
      names: s.names.map((n) => (n.id === id ? { ...n, ...patch } : patch.kind === 'main' && n.kind === 'main' ? { ...n, kind: 'other' } : n)),
    }))
  const valid = d.names.some((n) => n.name.trim())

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
  const remove = async () => {
    if (confirm(t('stops.confirmDelete'))) {
      await deleteStopGroup(group.id)
      onClose()
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) void save()
      }}
    >
      <h1 className="break-words text-xl font-semibold">{d.names.find((n) => n.kind === 'main')?.name.trim() || t('stops.edit')}</h1>
      <Field label={t('field.city')}>
        <Input value={d.city} onChange={(v) => setD((s) => ({ ...s, city: v }))} autoCapitalize="sentences" />
      </Field>
      <Section title={t('stops.names')}>
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('stops.kindHint')}</p>
        {d.names.map((n) => {
          const u = use(n)
          const saved = group.names.some((x) => x.id === n.id)
          return (
            <div key={n.id} className="space-y-1">
              <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_auto] items-center gap-1">
                <div className="min-w-0">
                  <Input value={n.name} onChange={(v) => setName(n.id, { name: v })} autoCapitalize="sentences" aria-label={t('stops.names')} />
                </div>
                <select
                  className={`${inputCls} min-w-0 !px-2`}
                  value={n.kind}
                  onChange={(e) => setName(n.id, { kind: e.target.value as StopName['kind'] })}
                  aria-label={n.name}
                >
                  {STOP_NAME_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`stops.${k}`)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="shrink-0 rounded-md px-2 py-2 text-slate-400 active:bg-slate-100 disabled:opacity-30 dark:active:bg-slate-700"
                  aria-label={t('common.delete')}
                  disabled={!!u?.trips || !!u?.lines.size || d.names.length < 2}
                  onClick={() => setD((s) => ({ ...s, names: s.names.filter((x) => x.id !== n.id) }))}
                >
                  ✕
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 pl-1 text-xs text-slate-500">
                <span>
                  {t('stops.uses', { count: u?.trips ?? 0 })}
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
        <button type="button" className={btnGhostCls} onClick={() => setD((s) => ({ ...s, names: [...s.names, { id: newId(), name: '', kind: 'other' }] }))}>
          + {t('stops.addName')}
        </button>
      </Section>
      {others.length > 0 && (
        <Field label={t('stops.merge')}>
          <select className={inputCls} value="" onChange={(e) => e.target.value && void merge(e.target.value)}>
            <option value="" />
            {others.map((g) => (
              <option key={g.id} value={g.id}>
                {groupLabel(g)}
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
        {!total && (
          <button type="button" className={`${btnDangerCls} ml-auto`} onClick={remove}>
            {t('common.delete')}
          </button>
        )}
      </div>
    </form>
  )
}
