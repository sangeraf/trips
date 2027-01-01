import { useEffect, useMemo, useState } from 'react'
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

/** A city stop name, with its stop group in a field that opens under it with ▾. */
export function StopField({ city, value, onChange, pick, onPick, options, groups, uses, prefer, limit }: Props) {
  const { t } = useTranslation()
  const inCity = useMemo(() => groups.filter((g) => !g.deleted && sameText(g.city.trim(), city.trim())), [groups, city])
  const matches = useMemo(() => (value.trim() ? groupsWithName(inCity, city, value) : []), [inCity, city, value])
  const picked = pick.id ? inCity.find((g) => g.id === pick.id) : undefined
  const ambiguous = matches.length > 1
  // A name of several groups opens the group field until it is closed.
  const [openState, setOpen] = useState<boolean | null>(null)
  const open = openState ?? ambiguous

  // A name of several groups gets the group on the line, else the most used one.
  useEffect(() => {
    if (!ambiguous || (pick.id && matches.some((g) => g.id === pick.id)) || pick.text) return
    const best = matches.find((g) => g.id === prefer) ?? [...matches].sort((a, b) => (uses?.get(b.id) ?? 0) - (uses?.get(a.id) ?? 0))[0]
    onPick({ id: best.id, text: '' })
  }, [ambiguous, matches, pick.id, pick.text, prefer, uses, onPick])

  const names = useMemo(() => {
    const seen = new Set(options.map((o) => o.value.trim().toLowerCase()))
    const more = inCity.flatMap((g) => g.names.filter((n) => n.kind !== 'legacy' && !seen.has(n.name.toLowerCase())).map((n) => ({ value: n.name, count: 0 })))
    return [...options, ...more]
  }, [options, inCity])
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
          <Autocomplete
            value={value}
            onChange={(v) => {
              onChange(v)
              if (!open) onPick(noPick())
            }}
            options={names}
            limit={limit}
            autoCapitalize="sentences"
            extra={(q) =>
              q.trim() && !groupsWithName(inCity, city, q).length
                ? [
                    { label: t('stops.asNew'), onPick: () => (onPick({ id: null, text: q.trim() }), setOpen(true)) },
                    { label: t('stops.toExisting'), onPick: () => (onPick(noPick()), setOpen(true)) },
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
        <div className="flex items-center gap-1" aria-label={t('stops.group')}>
          <span className="shrink-0 text-xs text-slate-500" aria-hidden>
            ⤷
          </span>
          <div className="min-w-0 flex-1">
            <Autocomplete<string>
              value={picked ? groupLabel(picked) : pick.text}
              onChange={(v) => onPick({ id: null, text: v })}
              onPick={(o) => onPick({ id: o.data ?? null, text: '' })}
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
