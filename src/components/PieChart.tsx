import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardRow } from './ui'

const COLORS = ['#0f766e', '#f59e0b', '#3b82f6', '#ef4444', '#8b5cf6', '#10b981', '#64748b', '#ec4899']

/** Sizes in rem, matching the classes below: card padding `p-3`, legend gap `gap-3`, row gap `gap-2`, circle columns `w-24` / `w-14`. */
const PAD = 0.75 * 2
const GAP = 0.75
const ROW_GAP = 0.5
const COLUMN = { full: 6, small: 3.5 }
/** Width of the number box beside a pie that doesn't fit in thirds (as `Pair narrow`). */
const NARROW_LEAD = 6

type Layout = 'half' | 'column' | 'stacked'

/**
 * Pie with a legend of labels, values and shares; empty slices are left out.
 * The legend sits beside the circle when every row fits on one line, otherwise under it; only the box width decides.
 * - `full`: alone on its line; a bigger circle, and a 50-50 circle/legend split when it fits.
 * - `lead`: a statistic shown in the same row; number · circle · legend in thirds when it fits, else a narrow number box and the pie beside it.
 */
export function PieChart({
  slices,
  title,
  format = String,
  full = false,
  lead,
}: {
  slices: { label: string; value: number }[]
  title?: string
  format?: (value: number) => string
  full?: boolean
  lead?: ReactNode
}) {
  const { t } = useTranslation()
  const shown = slices.filter((s) => s.value > 0)
  const total = shown.reduce((n, s) => n + s.value, 0)
  const ends = shown.map((_, i) => shown.slice(0, i + 1).reduce((n, s) => n + s.value, 0))
  const wrap = useRef<HTMLDivElement>(null)
  const measure = useRef<HTMLUListElement>(null)
  const [layout, setLayout] = useState<Layout>('column')
  const hasLead = lead != null
  const legendKey = shown.map((s) => `${s.label}\t${format(s.value)}`).join('\n')

  useLayoutEffect(() => {
    const el = wrap.current
    const legend = measure.current
    if (!el || !legend) return
    const check = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      const need = legend.offsetWidth
      if (hasLead) {
        // `wrap` is the whole row; the pie card spans two of its three columns.
        const card = ((el.clientWidth - 2 * ROW_GAP * rem) * 2) / 3 + ROW_GAP * rem
        if ((card - PAD * rem - GAP * rem) / 2 >= need) return setLayout('half')
        const narrow = el.clientWidth - (NARROW_LEAD + ROW_GAP + PAD) * rem
        setLayout(narrow - (COLUMN.small + GAP) * rem >= need ? 'column' : 'stacked')
        return
      }
      // `wrap` is the card's content box, whose width does not depend on the layout.
      const w = el.clientWidth
      if (full && (w - GAP * rem) / 2 >= need) setLayout('half')
      else if (w - (COLUMN[full ? 'full' : 'small'] + GAP) * rem >= need) setLayout('column')
      else setLayout('stacked')
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    ro.observe(legend)
    return () => ro.disconnect()
  }, [full, hasLead, legendKey, total])

  const rows = (oneLine: boolean) =>
    shown.map((s, i) => (
      <li key={s.label} className={`flex items-baseline ${oneLine ? 'gap-1.5 whitespace-nowrap' : 'flex-wrap gap-x-1.5'}`}>
        <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
        <span className={`min-w-0 ${oneLine ? 'flex-1' : 'flex-auto break-words [hyphens:auto]'}`}>{s.label}</span>
        <span className="ml-auto shrink-0 pl-3 text-slate-500">
          {format(s.value)} · {Math.round((s.value / total) * 100)}%
        </span>
      </li>
    ))

  const big = layout === 'half' || (full && layout === 'column')
  const circle = (
    <svg
      viewBox="-1 -1 2 2"
      className={`${big ? 'h-20 w-20' : layout === 'stacked' ? 'h-16 w-16' : 'h-14 w-14'} shrink-0 -rotate-90`}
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

  const stacked = layout === 'stacked'
  const arrangement =
    layout === 'half' ? 'grid grid-cols-2 items-center gap-3' : stacked ? 'flex flex-col items-center gap-2' : 'flex items-center gap-3'
  const body = !total ? (
    <p className="text-sm text-slate-500">{t('stats.none')}</p>
  ) : (
    <div ref={lead ? undefined : wrap} className={`relative ${arrangement}`}>
      <div className={`flex shrink-0 justify-center ${layout === 'column' ? (full ? 'w-24' : 'w-14') : ''}`}>{circle}</div>
      <ul className={`min-w-0 space-y-0.5 text-xs ${stacked ? 'w-max max-w-full' : layout === 'column' ? 'flex-1' : ''}`}>{rows(!stacked)}</ul>
      <div aria-hidden="true" className="invisible absolute left-0 top-0 h-0 w-0 overflow-hidden">
        <ul ref={measure} className="w-max space-y-0.5 text-xs">
          {rows(true)}
        </ul>
      </div>
    </div>
  )
  const card = (
    <Card className={`h-full ${lead && layout === 'half' ? 'col-span-2' : ''}`}>
      {title && <div className="mb-2 text-xs text-slate-500">{title}</div>}
      {body}
    </Card>
  )
  if (!lead) return card
  return (
    <div ref={wrap}>
      <CardRow className={layout === 'half' ? 'grid-cols-3' : 'grid-cols-[6rem_minmax(0,1fr)]'}>
        {lead}
        {card}
      </CardRow>
    </div>
  )
}
