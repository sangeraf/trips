import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card } from './ui'

const COLORS = ['#0f766e', '#f59e0b', '#3b82f6', '#ef4444', '#8b5cf6', '#10b981', '#64748b', '#ec4899']

/** Circle column (`w-24`, `w-14`) plus the gap to the legend (`gap-3`), in rem so it follows the text size. */
const COLUMN_REM = { full: 6 + 0.75, side: 3.5 + 0.75 }

/**
 * Pie with a legend of labels, values and shares; empty slices are left out.
 * - `full`: alone on its line; a bigger circle centred in a left column, legend on the right.
 * - `side`: next to another statistic; small circle, legend on the right.
 * - `stacked`: two pies sharing a row; legend under the circle.
 * `full` and `side` fall back to `stacked` when a legend row would not fit on one line.
 */
export function PieChart({
  slices,
  title,
  format = String,
  variant = 'full',
}: {
  slices: { label: string; value: number }[]
  title?: string
  format?: (value: number) => string
  variant?: 'full' | 'side' | 'stacked'
}) {
  const { t } = useTranslation()
  const shown = slices.filter((s) => s.value > 0)
  const total = shown.reduce((n, s) => n + s.value, 0)
  const ends = shown.map((_, i) => shown.slice(0, i + 1).reduce((n, s) => n + s.value, 0))
  const box = useRef<HTMLDivElement>(null)
  const measure = useRef<HTMLUListElement>(null)
  const [fits, setFits] = useState(true)

  const legendKey = shown.map((s) => `${s.label}\t${format(s.value)}`).join('\n')

  useLayoutEffect(() => {
    const el = box.current
    const legend = measure.current
    if (variant === 'stacked' || !el || !legend) return
    const check = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      setFits(el.clientWidth - COLUMN_REM[variant] * rem >= legend.offsetWidth)
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    ro.observe(legend)
    return () => ro.disconnect()
  }, [variant, legendKey])

  const stacked = variant === 'stacked' || !fits
  const rows = (oneLine: boolean) =>
    shown.map((s, i) => (
      <li key={s.label} className={`flex items-baseline ${oneLine ? 'gap-1.5 whitespace-nowrap' : 'flex-wrap gap-x-1.5'}`}>
        <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
        <span className={`min-w-0 flex-1 ${oneLine ? '' : 'break-words [hyphens:auto]'}`}>{s.label}</span>
        <span className="ml-auto shrink-0 pl-3 text-slate-500">
          {format(s.value)} · {Math.round((s.value / total) * 100)}%
        </span>
      </li>
    ))

  const circle = (
    <svg
      viewBox="-1 -1 2 2"
      className={`${variant === 'full' ? 'h-20 w-20' : variant === 'side' ? 'h-14 w-14' : 'h-16 w-16'} shrink-0 -rotate-90`}
      role="img"
      aria-label={title}
    >
      {shown.length === 1 ? (
        <circle r="1" fill={COLORS[0]} />
      ) : (
        shown.map((s, i) => {
          const a0 = ((ends[i] - s.value) / total) * 2 * Math.PI
          const a1 = (ends[i] / total) * 2 * Math.PI
          const large = a1 - a0 > Math.PI ? 1 : 0
          return (
            <path
              key={s.label}
              d={`M 0 0 L ${Math.cos(a0)} ${Math.sin(a0)} A 1 1 0 ${large} 1 ${Math.cos(a1)} ${Math.sin(a1)} Z`}
              fill={COLORS[i % COLORS.length]}
            />
          )
        })
      )}
    </svg>
  )

  return (
    <Card className="h-full">
      {title && <div className="mb-2 text-xs text-slate-500">{title}</div>}
      {!total ? (
        <p className="text-sm text-slate-500">{t('stats.none')}</p>
      ) : (
        <div ref={box} className={`relative flex items-center ${stacked ? 'flex-col gap-2' : 'gap-3'}`}>
          <div className={`flex shrink-0 justify-center ${variant === 'full' && !stacked ? 'w-24' : ''}`}>
            {circle}
          </div>
          <ul className={`min-w-0 space-y-0.5 text-xs ${stacked ? 'w-max max-w-full' : 'flex-1'}`}>{rows(!stacked)}</ul>
          {variant !== 'stacked' && (
            <div aria-hidden="true" className="invisible absolute left-0 top-0 h-0 w-0 overflow-hidden">
              <ul ref={measure} className="w-max space-y-0.5 text-xs">
                {rows(true)}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
