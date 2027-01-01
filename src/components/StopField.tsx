import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { noPick, type StopPick } from '../db/repo'
import type { StopGroup } from '../db/types'
import { sameText } from '../lib/lines'
import { groupLabel, groupsWithName } from '../lib/stops'
import type { Option } from '../lib/suggest'
import { Autocomplete } from './Autocomplete'

interface Props {
  city: string
  value: string
  onChange: (v: string) => void
  pick: StopPick
  onPick: (p: StopPick) => void
  options: Option[]
  /** Live stop groups. */
  groups: StopGroup[]
  /** Trips per group, to choose between groups with the same name. */
  uses?: Map<string, number>
  /** The group of this name on the trip's saved line. */
  prefer?: string | null
  limit?: number
}

type Found = { id: string; city: string }

/** A stop name, with its city and stop group in a field that opens under it with ▾. The city is the trip's unless changed there. */
export function StopField({ city: tripCity, value, onChange, pick, onPick, options, groups, uses, prefer, limit }: Props) {
  const { t } = useTranslation()
  const city = pick.city ?? tripCity
  const inCity = useMemo(() => groups.filter((g) => !g.deleted && sameText(g.city.trim(), city.trim())), [groups, city])
  const matches = useMemo(() => (value.trim() ? groupsWithName(inCity, city, value) : []), [inCity, city, value])
  const cities = useMemo(() => {
    const n = new Map<string, Option>()
    for (const g of groups) {
      const c = g.city.trim()
      if (g.deleted || !c) continue
      const o = n.get(c.toLowerCase()) ?? { value: c, count: 0 }
      o.count++
      n.set(c.toLowerCase(), o)
    }
    return [...n.values()]
  }, [groups])
  const picked = pick.id ? inCity.find((g) => g.id === pick.id) : undefined
  const ambiguous = matches.length > 1
  // A name of several groups opens the group field until it is closed.
  const [openState, setOpen] = useState<boolean | null>(null)
  const open = openState ?? (ambiguous || pick.city !== undefined)

  // A name of several groups gets the group on the line, else the most used one.
  useEffect(() => {
    if (!ambiguous || (pick.id && matches.some((g) => g.id === pick.id)) || pick.text) return
    const best = matches.find((g) => g.id === prefer) ?? [...matches].sort((a, b) => (uses?.get(b.id) ?? 0) - (uses?.get(a.id) ?? 0))[0]
    onPick({ id: best.id, text: '', city: pick.city })
  }, [ambiguous, matches, pick.id, pick.text, pick.city, prefer, uses, onPick])

  // A name of the saved line's stop in another city gets that stop, once per typed name and line so a city set by hand stays.
  // A stop picked this way is dropped again when the line changes.
  const onLine = prefer ? groups.find((g) => g.id === prefer && !g.deleted) : undefined
  const lineChecked = useRef(`${prefer}|${value}`)
  const linePicked = useRef<string | null>(null)
  useEffect(() => {
    if (lineChecked.current === `${prefer}|${value}`) return
    lineChecked.current = `${prefer}|${value}`
    const auto = !!pick.id && pick.id === linePicked.current
    linePicked.current = null
    const here = auto ? tripCity : city
    if (
      onLine &&
      (auto || !pick.id) &&
      !pick.text &&
      value.trim() &&
      !sameText(onLine.city.trim(), here.trim()) &&
      groupsWithName([onLine], onLine.city, value).length
    ) {
      linePicked.current = onLine.id
      onPick({ id: onLine.id, text: '', ...(sameText(onLine.city.trim(), tripCity.trim()) ? {} : { city: onLine.city.trim() }) })
    } else if (auto) onPick(noPick())
  }, [onLine, prefer, pick.id, pick.text, value, city, tripCity, onPick])

  const names = useMemo(() => {
    const low = (v: string) => v.trim().toLowerCase()
    const here = new Set(inCity.flatMap((g) => g.names.map((n) => low(n.name))))
    const away = new Set(groups.filter((g) => !g.deleted && !sameText(g.city.trim(), city.trim())).flatMap((g) => g.names.map((n) => low(n.name))))
    // A used name known only in another city is offered with its city below.
    const own = options.filter((o) => here.has(low(o.value)) || !away.has(low(o.value)))
    const seen = new Set(own.map((o) => low(o.value)))
    const more = inCity.flatMap((g) => g.names.filter((n) => n.kind !== 'legacy' && !seen.has(n.name.toLowerCase())).map((n) => ({ value: n.name, count: 0 })))
    // Stops of other cities, with their city.
    const elsewhere = groups
      .filter((g) => !g.deleted && !sameText(g.city.trim(), city.trim()))
      .flatMap((g) => g.names.filter((n) => n.kind !== 'legacy').map((n): Option<Found> => ({ value: n.name, label: g.city.trim() || '—', count: 0, data: { id: g.id, city: g.city.trim() } })))
    return [...own, ...more, ...elsewhere] as Option<Found | undefined>[]
  }, [options, inCity, groups, city])
  const groupOptions = useMemo(
    () =>
      inCity
        .map((g): Option<string> => ({
          value: groupLabel(g),
          label: g.names.filter((n) => n.kind !== 'main').map((n) => n.name).join(', ') || undefined,
          count: uses?.get(g.id) ?? 0,
          data: g.id,
        }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
    [inCity, uses],
  )

  const known = matches.length > 0
  const auto = !picked && !pick.text
  const placeholder = auto ? (known ? groupLabel(matches[0]) : value.trim() ? t('stops.newGroup', { name: value.trim() }) : '') : ''

  return (
    <div className="space-y-1">
      <div className="flex gap-1">
        <div className="min-w-0 flex-1">
          <Autocomplete<Found | undefined>
            value={value}
            onChange={(v) => {
              onChange(v)
              // The city stays; the group is kept only once the group field was opened or a group was picked by hand.
              if (openState !== true) onPick({ ...noPick(), city: pick.city })
            }}
            onPick={(o) => {
              if (!o.data) return
              linePicked.current = null
              onPick({ id: o.data.id, text: '', ...(sameText(o.data.city, tripCity.trim()) ? {} : { city: o.data.city }) })
            }}
            options={names}
            limit={limit}
            autoCapitalize="sentences"
            extra={(q) =>
              q.trim() && !groupsWithName(inCity, city, q).length
                ? [
                    { label: t('stops.asNew'), onPick: () => (onPick({ id: null, text: q.trim(), city: pick.city }), setOpen(true)) },
                    { label: t('stops.toExisting'), onPick: () => (onPick({ ...noPick(), city: pick.city }), setOpen(true)) },
                  ]
                : null
            }
          />
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-label={t('stops.group')}
          title={t('stops.group')}
          onClick={() => setOpen(!open)}
          className={`w-7 shrink-0 rounded-md text-sm ${open ? 'text-teal-700 dark:text-teal-400' : 'text-slate-400'} active:bg-slate-100 dark:active:bg-slate-700`}
        >
          {open ? '▴' : '▾'}
        </button>
      </div>
      {open && (
        <div className="space-y-1 pl-3" aria-label={t('stops.group')}>
          <div aria-label={t('field.city')}>
            <Autocomplete
              value={pick.city ?? ''}
              onChange={(v) => onPick({ id: null, text: pick.text, ...(v ? { city: v } : {}) })}
              options={cities}
              placeholder={tripCity.trim() || t('field.city')}
              autoCapitalize="sentences"
            />
          </div>
          <div>
            <Autocomplete<string>
              value={picked ? groupLabel(picked) : pick.text}
              onChange={(v) => {
                setOpen(true)
                linePicked.current = null
                onPick({ id: null, text: v, city: pick.city })
              }}
              onPick={(o) => {
                setOpen(true)
                linePicked.current = null
                onPick({ id: o.data ?? null, text: '', city: pick.city })
              }}
              options={groupOptions}
              placeholder={placeholder}
              autoCapitalize="sentences"
            />
          </div>
        </div>
      )}
    </div>
  )
}
