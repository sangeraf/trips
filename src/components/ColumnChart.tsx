import type { Agg } from '../lib/stats'
import { useFormat } from '../i18n'
import { Card } from './ui'

export interface Bar {
  agg: Agg
  label: string
  /** Second label line, e.g. the year under a month; '' keeps the space. */
  sub?: string
}

/** Vertical bars scaled to the largest value, with the formatted value above each bar. */
export function ColumnChart({ bars, value, format }: { bars: Bar[]; value: (a: Agg) => number; format: (a: Agg) => string }) {
  const f = useFormat()
  const max = Math.max(1, ...bars.map((b) => value(b.agg)))
  return (
    <Card>
      <div className="flex items-end gap-[3px] overflow-x-auto">
        {bars.map(({ agg, label, sub }) => (
          <div key={agg.key} className="flex min-w-[20px] flex-1 flex-col items-center justify-end gap-1" title={f.agg(agg, true)}>
            <span className="w-full text-center text-[9px] tracking-tighter [overflow-wrap:anywhere] leading-tight text-slate-500">{format(agg)}</span>
            <div className="w-full rounded-t bg-teal-600" style={{ height: `${(value(agg) / max) * 100}px` }} />
            <span className="whitespace-nowrap text-[10px] text-slate-500">{label}</span>
            {sub !== undefined && <span className="h-3 text-[10px] leading-3 text-slate-400">{sub}</span>}
          </div>
        ))}
      </div>
    </Card>
  )
}
