import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../components/Input'
import { Card, Empty, MissingBadge } from '../components/ui'
import { FLIGHT_CLASS_LABEL, type Dataset, type Flight } from '../db/types'
import { useFormat } from '../i18n'
import { formatDuration } from '../lib/duration'
import { flightElapsed } from '../lib/flights'
import { flightMissing } from '../lib/missing'
import { clip, normalize } from '../lib/text'

export function FlightList({ ds, onOpen }: { ds: Dataset; onOpen: (f: Flight) => void }) {
  const { t } = useTranslation()
  const f = useFormat()
  const [q, setQ] = useState('')
  const people = useMemo(() => new Map(ds.people.map((p) => [p.id, p.name])), [ds.people])
  const units = useMemo(() => new Map(ds.vehicleUnits.map((u) => [u.id, u])), [ds.vehicleUnits])
  const types = useMemo(() => new Map(ds.vehicleTypes.map((v) => [v.id, v])), [ds.vehicleTypes])

  const list = useMemo(() => {
    const nq = normalize(q)
    return ds.flights
      .filter((x) => !x.deleted)
      .filter((x) => {
        if (!nq) return true
        const unit = x.vehicleUnitId ? units.get(x.vehicleUnitId) : undefined
        const type = unit ? types.get(unit.vehicleTypeId) : undefined
        const hay = [
          x.date, x.from, x.to, x.airline, x.flightNumber, x.seat, x.notes, f.country(x.fromCountry), f.country(x.toCountry),
          unit?.licence, type?.manufacturer, type?.model, ...x.companionIds.map((id) => people.get(id)),
        ].join(' ')
        return normalize(hay).includes(nq)
      })
      .sort((a, b) => b.date.localeCompare(a.date) || (b.utc.schedDep ?? 0) - (a.utc.schedDep ?? 0) || b.createdAt - a.createdAt)
  }, [ds.flights, q, units, types, people, f])

  const groups = useMemo(() => {
    const m = new Map<string, Flight[]>()
    for (const x of list) m.set(x.date, [...(m.get(x.date) ?? []), x])
    return [...m.entries()]
  }, [list])

  return (
    <div className="space-y-3">
      <Input placeholder={t('common.search')} value={q} onChange={setQ} />
      {!list.length && <Empty>{t(ds.flights.some((x) => !x.deleted) ? 'list.noMatch' : 'flight.empty')}</Empty>}
      {groups.map(([date, items]) => (
        <div key={date} className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-500">{f.date(date)}</h3>
          {items.map((x) => {
            const unit = x.vehicleUnitId ? units.get(x.vehicleUnitId) : undefined
            const type = unit ? types.get(unit.vehicleTypeId) : undefined
            const companions = x.companionIds.map((id) => people.get(id)).filter(Boolean)
            const elapsed = flightElapsed(x)
            const details = [
              [x.times.schedDep, x.times.schedArr].filter(Boolean).join('–'),
              elapsed != null && formatDuration(elapsed),
              x.arrDelayMin != null
                ? `${t('field.delay')}: ${f.delay(x.arrDelayMin)}`
                : x.depDelayMin != null && `${t('flight.depDelay')}: ${f.delay(x.depDelayMin)}`,
              x.distanceKm ? f.km(x.distanceKm) : '',
              x.airline,
              [type?.manufacturer, type?.model, unit?.licence && `(${unit.licence})`].filter(Boolean).join(' '),
              [x.travelClass && FLIGHT_CLASS_LABEL[x.travelClass], x.seatType && t(`seatType.${x.seatType}`), x.seat].filter(Boolean).join(' · '),
              companions.length > 0 && `${t('field.companions')}: ${companions.join(', ')}`,
            ]
            const notes = clip(x.notes)
            const missing = flightMissing(x)
            return (
              <Card key={x.id} className="relative" onClick={() => onOpen(x)}>
                {missing && <MissingBadge label={t('list.missing')} />}
                <div className={`flex items-start gap-2 ${missing ? 'pr-6' : ''}`}>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-700 px-2 py-0.5 text-xs font-bold text-white">
                    ✈{x.flightNumber && <span className="rounded bg-white/25 px-1">{x.flightNumber}</span>}
                  </span>
                  <span className="min-w-0 break-words font-medium">
                    {x.from || '?'} → {x.to || '?'}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-slate-500">
                  {details.filter(Boolean).map((e, i) => (
                    <span key={i}>{e}</span>
                  ))}
                  {notes && <span className="min-w-0 break-words italic">{notes}</span>}
                </div>
              </Card>
            )
          })}
        </div>
      ))}
    </div>
  )
}
