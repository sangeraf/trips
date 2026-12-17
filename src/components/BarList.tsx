import { useTranslation } from 'react-i18next'
import { rankValue, sortAgg, type Agg, type RankBy } from '../lib/stats'
import { useFormat } from '../i18n'
import { Card, CardRow } from './ui'

export type { RankBy }

/** Ranked list with a proportional bar, used for most-used lines, places, people and so on. */
export function BarList({
  items,
  limit = 5,
  showKm,
  onClick,
  by,
  countOnly,
}: {
  items: Agg[]
  limit?: number
  showKm?: boolean
  onClick?: (a: Agg) => void
  /** The ranking chosen by the user; only its value is shown. Without it the full summary is shown. */
  by?: RankBy
  /** Hide time and always rank by count (e.g. places, where a trip's time belongs to neither end). */
  countOnly?: boolean
}) {
  const { t } = useTranslation()
  const f = useFormat()
  const rank = countOnly || !by ? 'count' : by
  const metric = (a: Agg) => rankValue(a, rank)
  const sorted = rank === 'count' ? items : sortAgg(items, rank)
  const top = sorted.slice(0, limit)
  const max = Math.max(1, ...top.map(metric))
  if (!top.length)
    return (
      <Card className="flex items-center">
        <p className="text-sm text-slate-500">{t('stats.none')}</p>
      </Card>
    )
  return (
    <Card className="space-y-2">
      {top.map((a) => (
        <div key={a.key} onClick={onClick && (() => onClick(a))} className={onClick ? 'cursor-pointer' : ''}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
            <span className="min-w-0 break-words font-medium">{a.label || '—'}</span>
            <span className="ml-auto min-w-0 text-right text-slate-500">
              {countOnly ? `${a.count}×` : by ? f.rank(a, by) : f.agg(a, showKm)}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded bg-slate-100 dark:bg-slate-700">
            <div className="h-1.5 rounded bg-teal-600" style={{ width: `${(metric(a) / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </Card>
  )
}

type TileData = { label: string; value: string }

const Tile = ({ x }: { x: TileData }) => (
  <Card className="text-center">
    <div className="text-lg font-semibold">{x.value}</div>
    <div className="text-xs text-slate-500">{x.label}</div>
  </Card>
)

/** `paired`: every two tiles share one white box per row. */
export function StatTiles({ tiles, paired }: { tiles: TileData[]; paired?: boolean }) {
  if (paired)
    return (
      <div className="space-y-2">
        {tiles
          .filter((_, i) => i % 2 === 0)
          .map((x, i) => (
            <CardRow key={x.label}>
              <Tile x={x} />
              {tiles[i * 2 + 1] && <Tile x={tiles[i * 2 + 1]} />}
            </CardRow>
          ))}
      </div>
    )
  return (
    <div className={`grid gap-2 ${tiles.length === 4 ? 'grid-cols-2' : 'grid-cols-3'}`}>
      {tiles.map((x) => (
        <Tile key={x.label} x={x} />
      ))}
    </div>
  )
}
