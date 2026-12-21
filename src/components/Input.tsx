import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { useFieldButton, type FieldButton as Button, type FieldDefault } from '../lib/useFieldButton'
import { inputCls } from './ui'

/** The button at the right end of a field; inputs using it need right padding (`pr-9`). */
export function FieldButton({ button, top = false }: { button: Button | null; top?: boolean }) {
  if (!button) return null
  return (
    <button
      type="button"
      tabIndex={-1}
      title={button.label}
      aria-label={button.label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={button.run}
      className={`absolute right-0 top-0 flex w-9 items-center justify-center text-slate-400 active:text-teal-700 dark:text-slate-500 ${
        top ? 'h-10' : 'h-full'
      } ${button.icon === '↺' ? 'text-teal-700 dark:text-teal-400' : ''}`}
    >
      {button.icon}
    </button>
  )
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string
  onChange: (v: string) => void
  dflt?: FieldDefault | null
  /** Classes of the wrapper, e.g. its width. */
  wrapCls?: string
}

/** A text or number field with a clear button and an optional default. `className` adds to the shared input style. */
export function Input({ value, onChange, dflt, placeholder, className = '', wrapCls = '', ...rest }: InputProps) {
  const f = useFieldButton(value, onChange, dflt, placeholder)
  return (
    <div className={`relative ${wrapCls}`}>
      <input
        {...rest}
        className={`${inputCls} ${f.button ? 'pr-9' : ''} ${className}`}
        value={f.value}
        placeholder={f.placeholder}
        onChange={(e) => f.change(e.target.value)}
      />
      <FieldButton button={f.button} />
    </div>
  )
}

type TextareaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string
  onChange: (v: string) => void
}

export function Textarea({ value, onChange, className = '', ...rest }: TextareaProps) {
  const f = useFieldButton(value, onChange)
  return (
    <div className="relative">
      <textarea {...rest} className={`${inputCls} ${f.button ? 'pr-9' : ''} ${className}`} value={value} onChange={(e) => f.change(e.target.value)} />
      <FieldButton button={f.button} top />
    </div>
  )
}
