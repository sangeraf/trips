import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../components/Input'
import { btnCls, btnDangerCls, btnGhostCls, Card, Field, Section } from '../components/ui'
import { deleteField, emptyField, saveField, type FieldDraft } from '../db/repo'
import { TRANSIT_POOLS, type Dataset, type ExtraField } from '../db/types'
import { categoryLabel } from '../i18n'
import { categoryMap, sortedCategories } from '../lib/categories'
import { fieldUses, liveFields } from '../lib/extras'
import { lineRoutes } from '../lib/lines'
import { useBackStep } from '../lib/back'

/** Settings → Extra mezők: free-text details logged on the transit trips each field is attached to. */
export function FieldsView({ ds, onBack }: { ds: Dataset; onBack: () => void }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<FieldDraft | null>(null)
  const fields = useMemo(() => liveFields(ds.fields), [ds.fields])
  const uses = useMemo(() => fieldUses(ds.trips), [ds.trips])
  useBackStep(!!editing, () => setEditing(null))

  const where = (f: ExtraField) => {
    if (f.all) return t('fields.everywhere')
    const parts = [
      f.vehicleTypeIds.length && `${t('fields.vehicleTypes')}: ${f.vehicleTypeIds.length}`,
      f.categoryIds.length && `${t('fields.categories')}: ${f.categoryIds.length}`,
      f.lineIds.length && `${t('fields.lines')}: ${f.lineIds.length}`,
    ].filter(Boolean)
    return parts.length ? parts.join(' · ') : t('fields.nowhere')
  }

  if (editing) return <FieldEditor key={editing.id ?? 'new'} initial={editing} ds={ds} uses={editing.id ? (uses.get(editing.id) ?? 0) : 0} onClose={() => setEditing(null)} />
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button type="button" className={btnGhostCls} onClick={onBack}>
          ←
        </button>
        <h2 className="text-xl font-semibold">{t('fields.title')}</h2>
      </div>
      <p className="text-sm text-slate-500">{t('fields.hint')}</p>
      <button type="button" className={`${btnCls} w-full`} onClick={() => setEditing(emptyField())}>
        + {t('fields.new')}
      </button>
      <div className="space-y-2">
        {fields.map((f) => (
          <Card key={f.id} onClick={() => setEditing({ ...f })}>
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">{f.name}</span>
              <span className="text-right text-sm text-slate-500">
                {where(f)} · {t('fields.uses', { n: uses.get(f.id) ?? 0 })}
              </span>
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

function Checks({ title, items, picked, onChange }: { title: string; items: { id: string; label: string }[]; picked: string[]; onChange: (ids: string[]) => void }) {
  if (!items.length) return null
  return (
    <Section title={`${title}${picked.length ? ` (${picked.length})` : ''}`}>
      <div className="max-h-64 space-y-1 overflow-y-auto">
        {items.map((x) => (
          <label key={x.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={picked.includes(x.id)}
              onChange={(e) => onChange(e.target.checked ? [...picked, x.id] : picked.filter((id) => id !== x.id))}
            />
            <span>{x.label}</span>
          </label>
        ))}
      </div>
    </Section>
  )
}

function FieldEditor({ initial, ds, uses, onClose }: { initial: FieldDraft; ds: Dataset; uses: number; onClose: () => void }) {
  const { t } = useTranslation()
  const [d, setD] = useState(initial)
  const cats = useMemo(() => categoryMap(ds.categories), [ds.categories])
  const types = useMemo(
    () =>
      ds.vehicleTypes
        .filter((v) => !v.deleted && (TRANSIT_POOLS as readonly string[]).includes(v.pool))
        .map((v) => ({ id: v.id, label: `${[v.manufacturer, v.model].filter(Boolean).join(' ')} · ${t(`pool.${v.pool}`)}` }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [ds.vehicleTypes, t],
  )
  const categories = useMemo(
    () =>
      sortedCategories(ds.categories, ds.trips, (c) => categoryLabel(c, t)).map((c) => ({ id: c.id, label: `${categoryLabel(c, t)} · ${t(`level.${c.level}`)}` })),
    [ds.categories, ds.trips, t],
  )
  const lines = useMemo(
    () =>
      ds.lines
        .filter((l) => !l.deleted)
        .map((l) => ({
          id: l.id,
          label: [`${categoryLabel(cats.get(l.categoryId), t)} ${lineRoutes(l).map((r) => r.line).join(', ')}`, l.city, l.company].filter(Boolean).join(' · '),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [ds.lines, cats, t],
  )
  const name = d.name.trim()
  const taken = liveFields(ds.fields).some((f) => f.id !== initial.id && f.name.trim().toLowerCase() === name.toLowerCase())

  const save = async () => {
    await saveField(d)
    onClose()
  }
  const remove = async () => {
    if (!initial.id) return
    if (uses && !confirm(t('fields.deleteConfirm', { name: initial.name, n: uses }))) return
    await deleteField(initial.id)
    onClose()
  }

  return (
    <div className="space-y-4 pb-24">
      <h2 className="text-xl font-semibold">{name || t('fields.new')}</h2>
      <Field label={t('fields.name')}>
        <Input value={d.name} onChange={(v) => setD({ ...d, name: v })} autoCapitalize="sentences" />
      </Field>
      {taken && <p className="text-xs text-red-600">{t('fields.taken')}</p>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={d.all} onChange={(e) => setD({ ...d, all: e.target.checked })} />
        <span>{t('fields.all')}</span>
      </label>
      {!d.all && (
        <>
          <p className="text-xs text-slate-500">{t('fields.anyHint')}</p>
          <Checks title={t('fields.vehicleTypes')} items={types} picked={d.vehicleTypeIds} onChange={(ids) => setD({ ...d, vehicleTypeIds: ids })} />
          <Checks title={t('fields.categories')} items={categories} picked={d.categoryIds} onChange={(ids) => setD({ ...d, categoryIds: ids })} />
          <Checks title={t('fields.lines')} items={lines} picked={d.lineIds} onChange={(ids) => setD({ ...d, lineIds: ids })} />
        </>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-2xl flex-wrap gap-2">
          <button type="button" className={btnGhostCls} onClick={onClose}>
            {t('common.cancel')}
          </button>
          {initial.id && (
            <button type="button" className={btnDangerCls} onClick={() => void remove()}>
              {t('fields.delete')}
            </button>
          )}
          <button type="button" className={`${btnCls} ml-auto`} disabled={!name || taken} onClick={() => void save()}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
