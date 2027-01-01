import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../components/Input'
import { btnCls, btnDangerCls, btnGhostCls, Card, Field, inputCls, Section, Segmented } from '../components/ui'
import { deleteCategory, mergeCategory, moveLinesToCategory, saveCategory, type CategoryDraft } from '../db/repo'
import { LEVELS, TRANSIT_POOLS, type Category, type Dataset } from '../db/types'
import { categoryLabel } from '../i18n'
import { categoryColor, categoryMap, categoryUses, sortedCategories } from '../lib/categories'
import { lineRoutes } from '../lib/lines'
import { useBackStep } from '../lib/back'

/** Settings → Kategóriák: the user's service categories. */
export function CategoriesView({ ds, onBack }: { ds: Dataset; onBack: () => void }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<CategoryDraft | null>(null)
  const cats = useMemo(() => sortedCategories(ds.categories, ds.trips, (c) => categoryLabel(c, t)), [ds.categories, ds.trips, t])
  const uses = useMemo(() => categoryUses(ds.trips), [ds.trips])
  useBackStep(!!editing, () => setEditing(null))

  if (editing) return <CategoryEditor key={editing.id ?? 'new'} initial={editing} ds={ds} onClose={() => setEditing(null)} />
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button type="button" className={btnGhostCls} onClick={onBack}>
          ←
        </button>
        <h2 className="text-xl font-semibold">{t('categories.title')}</h2>
      </div>
      <p className="text-sm text-slate-500">{t('categories.hint')}</p>
      <button type="button" className={`${btnCls} w-full`} onClick={() => setEditing({ name: '', pool: 'rail', level: 'suburban' })}>
        + {t('categories.new')}
      </button>
      {LEVELS.map((level) => (
        <Section key={level} title={t(`level.${level}`)}>
          <div className="space-y-2">
            {cats
              .filter((c) => c.level === level)
              .map((c) => (
                <Card key={c.id} onClick={() => setEditing({ ...c, name: categoryLabel(c, t) })}>
                  <div className="flex items-center justify-between gap-3">
                    <span className={`rounded px-2 py-0.5 text-xs font-bold text-white ${categoryColor(c)}`}>{categoryLabel(c, t)}</span>
                    <span className="text-sm text-slate-500">
                      {t(`pool.${c.pool}`)} · {t('categories.uses', { n: uses.get(c.id) ?? 0 })}
                    </span>
                  </div>
                </Card>
              ))}
          </div>
        </Section>
      ))}
    </div>
  )
}

function CategoryEditor({ initial, ds, onClose }: { initial: CategoryDraft; ds: Dataset; onClose: () => void }) {
  const { t } = useTranslation()
  const [d, setD] = useState(initial)
  const [mergeTo, setMergeTo] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const cats = useMemo(() => categoryMap(ds.categories), [ds.categories])
  const used = initial.id ? (categoryUses(ds.trips, ds.lines).has(initial.id) ? 1 : 0) : 0
  const others = useMemo(
    () => sortedCategories(ds.categories, ds.trips, (c) => categoryLabel(c, t)).filter((c) => c.id !== initial.id),
    [ds.categories, ds.trips, initial.id, t],
  )
  // Lines of other categories with the same pool can be moved here.
  const movable = useMemo(
    () => ds.lines.filter((l) => !l.deleted && l.categoryId !== initial.id && cats.get(l.categoryId)?.pool === d.pool),
    [ds.lines, initial.id, cats, d.pool],
  )
  const builtInName = initial.id ? categoryLabel({ id: initial.id, name: '' }, t) : ''

  const save = async () => {
    const name = d.name.trim()
    // A built-in left with its own name keeps following the app's language.
    await saveCategory({ ...d, name: initial.id && (!name || name === builtInName) && !(cats.get(initial.id)?.name) ? '' : name || builtInName })
    onClose()
  }
  const merge = async () => {
    const to = cats.get(mergeTo)
    if (!initial.id || !to) return
    if (!confirm(t('categories.mergeConfirm', { from: d.name, to: categoryLabel(to, t) }))) return
    await mergeCategory(initial.id, to.id)
    onClose()
  }
  const move = async () => {
    if (!initial.id || !picked.length) return
    await moveLinesToCategory(picked, initial.id)
    setPicked([])
  }
  const remove = async () => {
    if (!initial.id) return
    await deleteCategory(initial.id)
    onClose()
  }

  return (
    <div className="space-y-4 pb-24">
      <h2 className="text-xl font-semibold">{d.name || t('categories.new')}</h2>
      <Field label={t('categories.name')}>
        <Input value={d.name} onChange={(v) => setD({ ...d, name: v })} autoCapitalize="sentences" />
      </Field>
      <Field label={t('categories.pool')} group>
        <Segmented value={d.pool} onChange={(v) => setD({ ...d, pool: v })} options={TRANSIT_POOLS.map((p) => ({ value: p, label: t(`pool.${p}`) }))} />
      </Field>
      {initial.id && d.pool !== initial.pool && <p className="text-xs text-slate-500">{t('categories.poolChange')}</p>}
      <Field label={t('categories.level')} group>
        <Segmented value={d.level} onChange={(v) => setD({ ...d, level: v })} options={LEVELS.map((l) => ({ value: l, label: t(`level.${l}`) }))} />
      </Field>

      {initial.id && (
        <Section title={t('categories.mergeInto')}>
          <div className="flex gap-2">
            <select className={`${inputCls} min-w-0 flex-1`} value={mergeTo} onChange={(e) => setMergeTo(e.target.value)}>
              <option value="" />
              {others.map((c: Category) => (
                <option key={c.id} value={c.id}>
                  {categoryLabel(c, t)} · {t(`level.${c.level}`)}
                </option>
              ))}
            </select>
            <button type="button" className={btnGhostCls} disabled={!mergeTo} onClick={() => void merge()}>
              OK
            </button>
          </div>
        </Section>
      )}

      {initial.id && movable.length > 0 && (
        <Section title={t('categories.moveLines')}>
          <p className="text-xs text-slate-500">{t('categories.moveHint')}</p>
          <div className="space-y-1">
            {movable.map((l) => (
              <label key={l.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={picked.includes(l.id)}
                  onChange={(e) => setPicked((p) => (e.target.checked ? [...p, l.id] : p.filter((x) => x !== l.id)))}
                />
                <span>
                  {categoryLabel(cats.get(l.categoryId), t)} {lineRoutes(l).map((r) => r.line).join(', ')}
                  {l.city ? ` · ${l.city}` : ''}
                  {l.company ? ` · ${l.company}` : ''}
                </span>
              </label>
            ))}
          </div>
          <button type="button" className={btnGhostCls} disabled={!picked.length} onClick={() => void move()}>
            {t('categories.move')}
          </button>
        </Section>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-2xl flex-wrap gap-2">
          <button type="button" className={btnGhostCls} onClick={onClose}>
            {t('common.cancel')}
          </button>
          {initial.id && !used && (
            <button type="button" className={btnDangerCls} onClick={() => void remove()}>
              {t('categories.delete')}
            </button>
          )}
          <button type="button" className={`${btnCls} ml-auto`} onClick={() => void save()}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
