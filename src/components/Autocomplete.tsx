import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { filterOptions, type Option } from '../lib/suggest'
import { useFieldButton, type FieldDefault } from '../lib/useFieldButton'
import { FieldButton } from './Input'
import { inputCls } from './ui'

interface ExtraItem {
  label: string
  onPick: () => void
}

interface Props<T> {
  value: string
  onChange: (v: string) => void
  options: Option<T>[]
  onPick?: (o: Option<T>) => void
  placeholder?: string
  inputMode?: 'text' | 'numeric'
  autoCapitalize?: string
  onEnter?: () => void
  /** Keeps the input empty after picking, for multi-selects. */
  clearOnPick?: boolean
  extra?: (query: string) => ExtraItem | ExtraItem[] | null
  /** Replaces the built-in matching, e.g. for large lists with their own index. */
  search?: (query: string) => Option<T>[]
  /** Most suggestions shown at once. */
  limit?: number
  /** Shown greyed and used while the field is empty; see FieldDefault. */
  dflt?: FieldDefault | null
  autoFocus?: boolean
}

/** Text input that suggests previously used values as you type. */
export function Autocomplete<T>({
  value,
  onChange,
  options,
  onPick,
  placeholder,
  inputMode,
  autoCapitalize = 'sentences',
  onEnter,
  clearOnPick,
  extra,
  search,
  limit,
  dflt,
  autoFocus,
}: Props<T>) {
  const field = useFieldButton(value, onChange, dflt, placeholder)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  const box = useRef<HTMLDivElement>(null)
  // The list opens upwards where the room below (above the on-screen keyboard) is too small.
  const [room, setRoom] = useState<{ up: boolean; max: number }>({ up: false, max: 256 })
  useEffect(() => {
    if (!open) return
    const place = () => {
      const r = box.current?.getBoundingClientRect()
      if (!r) return
      // Visible area: the visual viewport (above the keyboard), minus the app's sticky top bar and bottom tabs.
      const vv = window.visualViewport
      const bar = (sel: string) => document.querySelector(sel)?.getBoundingClientRect()
      const top = Math.max(vv?.offsetTop ?? 0, bar('[data-edge="top"]')?.bottom ?? 0) + 8
      const bottom = Math.min(vv ? vv.offsetTop + vv.height : window.innerHeight, bar('[data-edge="bottom"]')?.top ?? Infinity) - 8
      const below = bottom - r.bottom
      const above = r.top - top
      const up = below < 200 && above > below
      setRoom({ up, max: Math.max(48, Math.min(256, up ? above : below)) })
    }
    place()
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.visualViewport?.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])
  const shown = useMemo(() => (search ? search(value) : filterOptions(options, value, limit)), [options, value, search, limit])
  const extras = [extra?.(value) ?? []].flat()
  const items = [
    ...shown.map((o) => ({ key: `o:${o.value}:${o.label ?? ''}`, o, x: null })),
    ...extras.map((x, i) => ({ key: `extra:${i}`, o: null, x })),
  ]

  const pick = (i: number) => {
    const it = items[i]
    if (!it) return
    if (it.o) {
      field.change(clearOnPick ? '' : it.o.value)
      onPick?.(it.o)
    } else it.x?.onPick()
    setOpen(false)
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((a) => Math.min(a + 1, items.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      if (open && items.length && (value || active > 0)) {
        e.preventDefault()
        pick(active)
      } else if (onEnter) {
        e.preventDefault()
        onEnter()
      }
    } else if (e.key === 'Escape') setOpen(false)
  }

  return (
    <div ref={box} className="relative">
      <input
        autoFocus={autoFocus}
        className={`${inputCls} ${field.button ? 'pr-9' : ''}`}
        value={field.value}
        placeholder={field.placeholder}
        inputMode={inputMode}
        autoCapitalize={autoCapitalize}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        onChange={(e) => {
          field.change(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKey}
      />
      <FieldButton button={field.button} />
      {open && items.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          style={{ maxHeight: room.max }}
          className={`absolute z-20 ${room.up ? 'bottom-full mb-1' : 'mt-1'} w-full min-w-48 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-600 dark:bg-slate-800`}
        >
          {items.map((it, i) => (
            <li
              key={it.key}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(i)
              }}
              className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 ${
                i === active ? 'bg-teal-50 dark:bg-slate-700' : ''
              }`}
            >
              {it.o ? (
                <>
                  <span className="min-w-0 break-words">
                    {it.o.value}
                    {it.o.label && <span className="ml-2 text-sm text-slate-500">{it.o.label}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-slate-400">{it.o.hint ?? `${it.o.count}×`}</span>
                </>
              ) : (
                <span className="text-teal-700 dark:text-teal-400">{it.x?.label}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
