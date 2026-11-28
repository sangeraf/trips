import { useTranslation } from 'react-i18next'
import { SORTS, type SortBy } from '../lib/stats'
import { Segmented } from './ui'

export function SortToggle<T extends string = SortBy>({
  value,
  onChange,
  options = SORTS as readonly string[] as readonly T[],
}: {
  value: T
  onChange: (v: T) => void
  options?: readonly T[]
}) {
  const { t } = useTranslation()
  return <Segmented value={value} onChange={onChange} options={options.map((v) => ({ value: v, label: t(`vehicles.sort.${v}` as 'vehicles.sort.abc') }))} />
}
