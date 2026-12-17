import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { emptyAgg, type Agg } from '../lib/stats'
import { Card } from './ui'

const PLOT_H = 110
const TOP = 8
const LABEL_H = 16
const PAD = 10
const STEPS = [1, 2, 5, 10, 20, 25, 50]

/**
 * A line chart of yearly values that stays readable over many decades: missing years count as zero, only every
 * few years is labelled, and tapping or hovering shows one year's value.
 */
export function YearChart({ years, value, format }: { years: Agg[]; value: (a: Agg) => number; format: (a: Agg) => string }) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(320)
  const [picked, setSel] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const known = new Map(years.map((y) => [Number(y.key), y]))
  const nums = [...known.keys()].filter(Number.isFinite)
  if (!nums.length) return null
  const [first, last] = [Math.min(...nums), Math.max(...nums)]
  const all = Array.from({ length: last - first + 1 }, (_, i) => known.get(first + i) ?? emptyAgg(String(first + i), String(first + i)))
  const vals = all.map(value)
  const max = Math.max(1, ...vals)
  const peak = all[vals.indexOf(Math.max(...vals))]
  const n = all.length
  const x = (i: number) => (n === 1 ? width / 2 : PAD + (i * (width - 2 * PAD)) / (n - 1))
  const y = (v: number) => TOP + (1 - v / max) * PLOT_H
  const base = TOP + PLOT_H
  const step = STEPS.find((s) => Math.ceil(n / s) <= Math.max(1, Math.floor(width / 40))) ?? 100
  const ticks = all.flatMap((_, i) => ((first + i) % step === 0 || (n === 1 && i === 0) ? [i] : []))
  const line = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const area = `${line}L${x(n - 1).toFixed(1)},${base}L${x(0).toFixed(1)},${base}Z`
  const pick = (clientX: number) => {
    const r = box.current?.getBoundingClientRect()
    if (!r || n === 1) return setSel(0)
    const i = Math.round(((clientX - r.left - PAD) / (width - 2 * PAD)) * (n - 1))
    setSel(Math.min(n - 1, Math.max(0, i)))
  }
  // A narrower period can leave the picked year out of range; then the peak shows again.
  const sel = picked !== null && picked < n ? picked : null
  const shown = sel === null ? peak : all[sel]

  return (
    <Card className="min-w-0">
      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
        <span className="text-slate-500">{sel === null ? t('chart.peak') : ''}</span>
        <span className="tabular-nums">
          <span className="font-semibold">{shown.key}</span>
          <span className="text-slate-500"> · </span>
          {format(shown)}
        </span>
      </div>
      <div ref={box} className="min-w-0 touch-pan-y select-none">
        <svg
          width="100%"
          height={base + LABEL_H}
          viewBox={`0 0 ${width} ${base + LABEL_H}`}
          className="block overflow-visible"
          role="img"
          aria-label={all.map((a) => `${a.key}: ${format(a)}`).join(', ')}
          onPointerDown={(e) => pick(e.clientX)}
          onPointerMove={(e) => (e.pointerType === 'mouse' || e.buttons) && pick(e.clientX)}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setSel(null)}
        >
          <line x1={0} x2={width} y1={TOP} y2={TOP} className="stroke-slate-200 dark:stroke-slate-700" strokeDasharray="3 3" />
          <line x1={0} x2={width} y1={base} y2={base} className="stroke-slate-300 dark:stroke-slate-600" />
          {ticks.map((i) => (
            <g key={i}>
              <line x1={x(i)} x2={x(i)} y1={base} y2={base + 3} className="stroke-slate-400" />
              <text x={x(i)} y={base + LABEL_H - 2} textAnchor="middle" className="fill-slate-500 text-[10px]">
                {first + i}
              </text>
            </g>
          ))}
          <path d={area} className="fill-teal-600/15" />
          <path d={line} fill="none" className="stroke-teal-600" strokeWidth={2} strokeLinejoin="round" />
          {width / n >= 8 && vals.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={2} className="fill-teal-600" />)}
          {sel !== null && (
            <>
              <line x1={x(sel)} x2={x(sel)} y1={TOP} y2={base} className="stroke-slate-400" />
              <circle cx={x(sel)} cy={y(vals[sel])} r={4} className="fill-white stroke-teal-700" strokeWidth={2} />
            </>
          )}
        </svg>
      </div>
    </Card>
  )
}
