import { todayIso } from './text'

export type Preset = 'all' | 'year' | 'month' | 'd30' | 'custom'

export function presetRange(p: Preset): { from: string; to: string } {
  const now = new Date()
  const today = todayIso(now)
  if (p === 'year') return { from: `${now.getFullYear()}-01-01`, to: today }
  if (p === 'month') return { from: today.slice(0, 8) + '01', to: today }
  if (p === 'd30') return { from: todayIso(new Date(now.getTime() - 29 * 86400000)), to: today }
  return { from: '', to: '' }
}
