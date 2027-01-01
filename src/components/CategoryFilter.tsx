import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { LEVELS, type Category, type Level, type Trip } from '../db/types'
import { categoryLabel } from '../i18n'
import { sortedCategories, type CategoryFilterValue } from '../lib/categories'
import { inputCls } from './ui'

/** Level, then a category of that level. */
export function CategoryFilter({
  value,
  onChange,
  categories,
  trips,
}: {
  value: CategoryFilterValue
  onChange: (v: CategoryFilterValue) => void
  categories: Category[]
  trips: Trip[]
}) {
  const { t } = useTranslation()
  const cats = useMemo(
    () => sortedCategories(categories, trips, (c) => categoryLabel(c, t)).filter((c) => !value.level || c.level === value.level),
    [categories, trips, value.level, t],
  )
  return (
    <>
      <select className={`${inputCls} !w-auto`} value={value.level} onChange={(e) => onChange({ level: e.target.value as Level | '', category: '' })}>
        <option value="">{t('common.allModes')}</option>
        {LEVELS.map((l) => (
          <option key={l} value={l}>
            {t(`level.${l}`)}
          </option>
        ))}
      </select>
      {value.level && (
        <select className={`${inputCls} !w-auto`} value={value.category} onChange={(e) => onChange({ ...value, category: e.target.value })}>
          <option value="">{t('common.all')}</option>
          {cats.map((c) => (
            <option key={c.id} value={c.id}>
              {categoryLabel(c, t)}
            </option>
          ))}
        </select>
      )}
    </>
  )
}
