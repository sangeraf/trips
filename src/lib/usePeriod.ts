import { useMemo, useState } from 'react'

export type Period = ReturnType<typeof usePeriod>

/** All / one calendar year that has records / custom range, as a from–to date filter. */
export function usePeriod(dates: string[]) {
  const [picked, setValue] = useState('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const years = useMemo(() => [...new Set(dates.filter((d) => /^\d{4}/.test(d)).map((d) => d.slice(0, 4)))].sort().reverse(), [dates])
  const value = picked === 'all' || picked === 'custom' || years.includes(picked) ? picked : 'all'
  const { from, to } = value === 'custom' ? custom : value === 'all' ? { from: '', to: '' } : { from: `${value}-01-01`, to: `${value}-12-31` }
  return { value, setValue, custom, setCustom, years, from, to }
}
