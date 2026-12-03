import type { ReactNode } from 'react'
import { Card, CardRow } from './ui'

export function Tile({ value, label }: { value: string; label: string }) {
  return (
    <Card className="flex h-full flex-col justify-center px-1 text-center">
      <div className="text-lg font-semibold">{value}</div>
      <div className="text-xs text-slate-500 [hyphens:auto] [overflow-wrap:anywhere]">{label}</div>
    </Card>
  )
}

export function Small({ rows }: { rows: string[] }) {
  return (
    <Card className="flex h-full flex-col justify-center space-y-0.5 text-xs text-slate-500">
      {rows.map((r) => (
        <div key={r}>{r}</div>
      ))}
    </Card>
  )
}

/** Two statistics side by side; `narrow` gives the first one a fixed small column, `merged` puts both in one white box. */
export const Pair = ({ children, narrow, merged }: { children: ReactNode; narrow?: boolean; merged?: boolean }) => {
  const cols = narrow ? 'grid-cols-[6rem_minmax(0,1fr)]' : 'grid-cols-2'
  return merged ? <CardRow className={cols}>{children}</CardRow> : <div className={`grid gap-2 ${cols}`}>{children}</div>
}
