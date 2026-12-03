import { useTranslation } from 'react-i18next'
import { Card } from './ui'

const COLORS = ['#0f766e', '#f59e0b', '#3b82f6', '#ef4444', '#8b5cf6', '#10b981', '#64748b', '#ec4899']

/** Small pie with a legend of labels, counts and shares; empty slices are left out. */
export function PieChart({
  slices,
  title,
  format = String,
}: {
  slices: { label: string; value: number }[]
  title?: string
  format?: (value: number) => string
}) {
  const { t } = useTranslation()
  const shown = slices.filter((s) => s.value > 0)
  const total = shown.reduce((n, s) => n + s.value, 0)
  const ends = shown.map((_, i) => shown.slice(0, i + 1).reduce((n, s) => n + s.value, 0))
  return (
    <Card className="h-full">
      {title && <div className="mb-2 text-xs text-slate-500">{title}</div>}
      {!total ? (
        <p className="text-sm text-slate-500">{t('stats.none')}</p>
      ) : (
        <div className="flex flex-col items-center gap-2">
          <svg viewBox="-1 -1 2 2" className="h-16 w-16 shrink-0 -rotate-90" role="img" aria-label={title}>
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
          <ul className="w-full min-w-0 space-y-0.5 text-xs">
            {shown.map((s, i) => (
              <li key={s.label} className="flex items-baseline gap-1.5">
                <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                <span className="min-w-0 flex-1 break-words [hyphens:auto]">{s.label}</span>
                <span className="shrink-0 text-slate-500">
                  {format(s.value)} · {Math.round((s.value / total) * 100)}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
