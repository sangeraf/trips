import { useId, useMemo, useState, type KeyboardEvent } from 'react'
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
}: Props<T>) {
  const field = useFieldButton(value, onChange, dflt, placeholder)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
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
    <div className="relative">
      <input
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
          className="absolute z-20 mt-1 max-h-64 w-full min-w-48 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-600 dark:bg-slate-800"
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
