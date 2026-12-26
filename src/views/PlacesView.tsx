import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AddressInput } from '../components/AddressInput'
import { Input } from '../components/Input'
import { btnCls, btnDangerCls, btnGhostCls, Card, Empty, Field } from '../components/ui'
import { alive, deletePlace, savePlace, type PlaceDraft } from '../db/repo'
import type { Dataset, Place } from '../db/types'
import { useFormat } from '../i18n'
import { addressOf, addressText, emptyAddress, usedAddresses } from '../lib/address'
import { useBackStep } from '../lib/back'
import { useSettings } from '../store/settings'

/** Helyeim: saved places that car trips link to; editing one changes every trip using it. */
export function PlacesView({ ds }: { ds: Dataset }) {
  const { t } = useTranslation()
  const f = useFormat()
  const defaultCountry = useSettings((s) => s.defaultCountry)
  const [editing, setEditing] = useState<PlaceDraft | null>(null)
  useBackStep(!!editing, () => setEditing(null))
  const places = useMemo(() => ds.places.filter((p) => !p.deleted).sort((a, b) => a.name.localeCompare(b.name)), [ds.places])
  const uses = useMemo(() => {
    const m = new Map<string, number>()
    for (const tr of ds.trips) {
      if (!alive(tr) || tr.mode !== 'car') continue
      for (const id of new Set([tr.startPlaceId, tr.endPlaceId])) if (id) m.set(id, (m.get(id) ?? 0) + 1)
    }
    return m
  }, [ds.trips])

  if (editing) return <PlaceForm ds={ds} initial={editing} uses={editing.id ? uses.get(editing.id) ?? 0 : 0} onClose={() => setEditing(null)} />

  return (
    <div className="space-y-3">
      <button type="button" className={`${btnCls} w-full`} onClick={() => setEditing({ name: '', ...emptyAddress(), country: defaultCountry })}>
        + {t('places.new')}
      </button>
      {!places.length && <Empty>{t('places.empty')}</Empty>}
      {places.map((p) => (
        <Card key={p.id}>
          <button type="button" className="block w-full text-left" onClick={() => setEditing(toDraft(p))}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 break-words font-medium">📍 {p.name}</span>
              <span className="shrink-0 text-xs text-slate-500">{t('places.uses', { count: uses.get(p.id) ?? 0 })}</span>
            </div>
            <div className="break-words text-sm text-slate-600 dark:text-slate-300">{addressText(p, f.country, defaultCountry) || '—'}</div>
          </button>
        </Card>
      ))}
    </div>
  )
}

const toDraft = (p: Place): PlaceDraft => ({ id: p.id, createdAt: p.createdAt, name: p.name, ...addressOf(p) })

function PlaceForm({ ds, initial, uses, onClose }: { ds: Dataset; initial: PlaceDraft; uses: number; onClose: () => void }) {
  const { t } = useTranslation()
  const [d, setD] = useState(initial)
  const carEnds = useMemo(() => ds.trips.flatMap((x) => (alive(x) && x.mode === 'car' ? [x.start, x.end] : [])), [ds.trips])
  const cities = useMemo(() => usedAddresses(carEnds), [carEnds])
  const used = useMemo(
    () => usedAddresses([...carEnds, ...ds.places.filter((p) => !p.deleted)]),
    [carEnds, ds.places],
  )
  const save = async () => {
    await savePlace(d)
    onClose()
  }
  const remove = async () => {
    if (d.id && confirm(t('places.confirmDelete', { count: uses }))) {
      await deletePlace(d.id)
      onClose()
    }
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (d.name.trim()) void save()
      }}
    >
      <h1 className="text-xl font-semibold">{t(d.id ? 'places.edit' : 'places.new')}</h1>
      <Field label={t('places.name')}>
        <Input value={d.name} onChange={(v) => setD((s) => ({ ...s, name: v }))} autoCapitalize="sentences" />
      </Field>
      <AddressInput label={t('places.address')} value={addressOf(d)} onChange={(a) => setD((s) => ({ ...s, ...a }))} used={used} cities={cities} />
      {!!uses && <p className="text-xs text-slate-500 dark:text-slate-400">{t('places.editHint', { count: uses })}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnCls} disabled={!d.name.trim()}>
          {t('common.save')}
        </button>
        <button type="button" className={btnGhostCls} onClick={onClose}>
          {t('common.cancel')}
        </button>
        {d.id && (
          <button type="button" className={`${btnDangerCls} ml-auto`} onClick={remove}>
            {t('common.delete')}
          </button>
        )}
      </div>
    </form>
  )
}
