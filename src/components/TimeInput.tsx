import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { normalizeTime } from '../lib/duration'
import { useFieldButton } from '../lib/useFieldButton'
import { FieldButton } from './Input'
import { inputCls } from './ui'

/** The native time picker follows the browser locale, so Hungarian gets a 24-hour text field instead. */
export function TimeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { i18n } = useTranslation()
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? value
  const clear = useFieldButton(shown, (v) => {
    setText(null)
    onChange(v)
  }).button
  if (i18n.language !== 'hu') {
    return (
      <div className="relative">
        <input type="time" className={`${inputCls} pr-9`} value={value} onChange={(e) => onChange(e.target.value)} />
        <FieldButton button={clear} />
      </div>
    )
  }
  const invalid = shown.trim() !== '' && normalizeTime(shown) === null
  return (
    <div className="relative">
    <input
      className={`${inputCls} ${clear ? 'pr-9' : ''} ${invalid ? '!border-red-500' : ''}`}
      inputMode="numeric"
      placeholder="óó:pp"
      value={shown}
      onChange={(e) => {
        const v = e.target.value
        setText(v)
        onChange(v.trim() === '' ? '' : (normalizeTime(v) ?? v))
      }}
      onBlur={() => setText(null)}
    />
    <FieldButton button={clear} />
    </div>
  )
}
