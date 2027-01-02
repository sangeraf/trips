import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { createStop, noPick, type StopPick } from '../db/repo'
import type { StopGroup } from '../db/types'
import { sameText } from '../lib/lines'
import { groupLabel, groupsWithName, resolveGroup, stopMap } from '../lib/stops'
import type { Option } from '../lib/suggest'
import { Autocomplete } from './Autocomplete'
import { btnCls, btnGhostCls, Field } from './ui'

interface Props {
  /** The trip's city: its stops come first and a new stop is put there. */
  city: string
  value: string
  onChange: (v: string) => void
  pick: StopPick
  onPick: (p: StopPick) => void
  /** Stop names in the usual order: the saved line's, then the most used. */
  options: Option[]
  /** Live stop groups. */
  groups: StopGroup[]
  /** Trips per group, to order groups with the same name. */
  uses?: Map<string, number>
  /** The group of this name on the trip's saved line. */
  prefer?: (name: string) => string | undefined
  limit?: number
}

type Found = { id: string; city: string }
const low = (v: string) => v.trim().toLowerCase()

/** A picked stop, shown read-only with ✕; typing offers the stops and one "New: …" that creates a stop in a dialog. */
export function StopPicker({ city, value, onChange, pick, onPick, options, groups, uses, prefer, limit }: Props) {
  const { t } = useTranslation()
  const [creating, setCreating] = useState<string | null>(null)
  const live = useMemo(() => groups.filter((g) => !g.deleted), [groups])
  const all = useMemo(() => stopMap(groups), [groups])
  const here = useMemo(() => live.filter((g) => sameText(g.city.trim(), city.trim())), [live, city])

  const names = useMemo(() => {
    const byUse = (name: string) => (a: StopGroup, b: StopGroup) =>
      Number(b.id === prefer?.(name)) - Number(a.id === prefer?.(name)) || (uses?.get(b.id) ?? 0) - (uses?.get(a.id) ?? 0)
    const seen = new Set<string>()
    const out: Option<Found>[] = []
    const add = (g: StopGroup, name: string, count: number, several: boolean, boost?: number) => {
      const key = `${g.id}|${low(name)}`
      if (seen.has(key)) return
      seen.add(key)
      const other = sameText(g.city.trim(), city.trim()) ? '' : g.city.trim() || '—'
      const group = several || !sameText(groupLabel(g), name) ? groupLabel(g) : ''
      out.push({ value: name, label: [group, other].filter(Boolean).join(' · ') || undefined, count, boost, data: { id: g.id, city: g.city.trim() } })
    }
    // Used names in their usual order, each with its stops in the trip's city, else anywhere.
    for (const o of options) {
      const inCity = groupsWithName(here, city, o.value)
      const found = inCity.length ? inCity : live.filter((g) => g.names.some((n) => sameText(n.name, o.value)))
      // The saved line's own stop, even when it is in another city.
      const line = prefer && resolveGroup(all, prefer(o.value))
      if (line && !found.includes(line)) found.push(line)
      for (const g of [...found].sort(byUse(o.value))) add(g, o.value, o.count, found.length > 1, o.boost)
    }
    for (const g of here) for (const n of g.names) if (n.kind !== 'legacy') add(g, n.name, 0, false)
    for (const g of live) for (const n of g.names) if (n.kind !== 'legacy') add(g, n.name, 0, false)
    return out
  }, [options, here, live, all, city, uses, prefer])

  const picked = pick.id ? live.find((g) => g.id === pick.id) : undefined
  if (pick.id && value.trim()) {
    const other = picked && !sameText(groupLabel(picked), value) ? groupLabel(picked) : ''
    const where = (picked?.city ?? pick.city ?? city).trim()
    return (
      <div className="flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800">
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{value}</div>
          {(where || other) && <div className="truncate text-xs text-slate-500 dark:text-slate-400">{[where, other].filter(Boolean).join(' · ')}</div>}
        </div>
        <button
          type="button"
          aria-label={t('stops.change')}
          title={t('stops.change')}
          onClick={() => {
            onChange('')
            onPick(noPick())
          }}
          className="w-7 shrink-0 rounded-md text-slate-400 active:bg-slate-100 dark:active:bg-slate-700"
        >
          ✕
        </button>
      </div>
    )
  }

  return (
    <>
      <Autocomplete<Found>
        value={value}
        onChange={(v) => {
          onChange(v)
          onPick(noPick())
        }}
        onPick={(o) => o.data && onPick({ id: o.data.id, text: '', city: o.data.city })}
        options={names}
        limit={limit}
        autoCapitalize="sentences"
        extra={(q) => (q.trim() ? { label: t('form.newValue', { v: q.trim() }), onPick: () => setCreating(q.trim()) } : null)}
      />
      {value.trim() && <p className="mt-1 text-xs text-red-600">{t('stops.pickOne')}</p>}
      {creating != null && (
        <NewStop
          name={creating}
          city={city}
          groups={live}
          uses={uses}
          onClose={() => setCreating(null)}
          onSaved={(name, p) => {
            setCreating(null)
            onChange(name)
            onPick(p)
          }}
        />
      )}
    </>
  )
}

function NewStop({
  name: initialName,
  city: initialCity,
  groups,
  uses,
  onClose,
  onSaved,
}: {
  name: string
  city: string
  groups: StopGroup[]
  uses?: Map<string, number>
  onClose: () => void
  onSaved: (name: string, p: StopPick) => void
}) {
  const { t } = useTranslation()
  const [city, setCity] = useState(initialCity.trim() || initialName.trim())
  const [name, setName] = useState(initialName)
  const [group, setGroup] = useState<{ id: string | null; text: string }>({ id: null, text: initialName })
  const [saving, setSaving] = useState(false)
  const cities = useMemo(() => {
    const n = new Map<string, Option>()
    for (const g of groups) {
      const c = g.city.trim()
      if (!c) continue
      const o = n.get(low(c)) ?? { value: c, count: 0 }
      o.count++
      n.set(low(c), o)
    }
    return [...n.values()]
  }, [groups])
  // Every stop name once, whatever its group or city, so a common street name needn't be typed again.
  const nameOptions = useMemo(() => {
    const n = new Map<string, Option>()
    for (const g of groups) {
      if (g.deleted) continue
      for (const x of g.names) {
        const o = n.get(low(x.name)) ?? { value: x.name.trim(), count: 0 }
        o.count += uses?.get(g.id) ?? 0
        n.set(low(x.name), o)
      }
    }
    return [...n.values()]
  }, [groups, uses])
  const inCity = useMemo(() => groups.filter((g) => sameText(g.city.trim(), city.trim())), [groups, city])
  const groupOptions = useMemo(
    () =>
      inCity
        .map((g): Option<string> => ({
          value: groupLabel(g),
          label: g.names.filter((n) => low(n.name) !== low(groupLabel(g))).map((n) => n.name).join(', ') || undefined,
          count: uses?.get(g.id) ?? 0,
          data: g.id,
        }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
    [inCity, uses],
  )

  const save = async () => {
    if (!name.trim() || saving) return
    setSaving(true)
    const id = group.id && inCity.some((g) => g.id === group.id) ? group.id : null
    const ref = await createStop(city, name, { id, text: id ? '' : group.text || name })
    setSaving(false)
    if (ref) onSaved(name.trim(), { id: ref.group, text: '', city: city.trim() })
  }

  // Outside the trip form, so Enter or a click in the dialog doesn't reach the form or the field's label.
  return createPortal(
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-3" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('stops.newStop')}
        className="w-full max-w-md space-y-3 rounded-xl bg-white p-4 shadow-xl dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold">{t('stops.newStop')}</h2>
        <Field label={t('field.city')}>
          <Autocomplete value={city} onChange={setCity} options={cities} autoCapitalize="sentences" />
        </Field>
        <Field label={t('stops.name')}>
          {/* Focus leaves the trip form, so Enter there no longer saves the trip. */}
          <Autocomplete value={name} onChange={setName} options={nameOptions} autoCapitalize="sentences" autoFocus />
        </Field>
        <Field label={t('stops.group')}>
          <Autocomplete<string>
            value={group.text}
            onChange={(v) => setGroup({ id: null, text: v })}
            onPick={(o) => setGroup({ id: o.data ?? null, text: o.value })}
            options={groupOptions}
            placeholder={name.trim()}
            autoCapitalize="sentences"
          />
        </Field>
        <div className="flex gap-2">
          <button type="button" className={btnGhostCls} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className={`${btnCls} ml-auto`} disabled={!name.trim() || saving} onClick={() => void save()}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
