import { useTranslation } from 'react-i18next'
import type { Period } from '../lib/usePeriod'
import { Field, inputCls } from './ui'

export function PeriodPicker({ period: p }: { period: Period }) {
  const { t } = useTranslation()
  return (
    <>
      <select className={inputCls} value={p.value} onChange={(e) => p.setValue(e.target.value)} aria-label={t('stats.period')}>
        <option value="all">{t('stats.preset.all')}</option>
        {p.years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
        <option value="custom">{t('stats.preset.custom')}</option>
      </select>
      {p.value === 'custom' && (
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('stats.from')}>
            <input type="date" max="9999-12-31" className={inputCls} value={p.custom.from} onChange={(e) => p.setCustom({ ...p.custom, from: e.target.value })} />
          </Field>
          <Field label={t('stats.to')}>
            <input type="date" max="9999-12-31" className={inputCls} value={p.custom.to} onChange={(e) => p.setCustom({ ...p.custom, to: e.target.value })} />
          </Field>
        </div>
      )}
    </>
  )
}
