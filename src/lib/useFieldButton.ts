import { useTranslation } from 'react-i18next'

/**
 * A value a field falls back to. While `on` it is used: greyed on a new record, as plain text (`plain`) on a saved one.
 * ✕ turns it off, leaving the field empty on purpose, and ↺ turns it back on.
 */
export interface FieldDefault {
  text: string
  on: boolean
  setOn: (on: boolean) => void
  plain?: boolean
}

export interface FieldButton {
  icon: string
  label: string
  run: () => void
}

/**
 * Wires a field to its one button: ✕ while it shows anything, ↺ when it is empty and has a default.
 * Typing turns the default off; deleting the typed text leaves the field empty on purpose.
 */
export function useFieldButton(value: string, onChange: (v: string) => void, dflt?: FieldDefault | null, placeholder?: string) {
  const { t } = useTranslation()
  const on = !!dflt?.on
  const plain = on && !!dflt?.plain
  const change = (v: string) => {
    onChange(v)
    dflt?.setOn(false)
  }
  const reset = (to: boolean) => () => {
    onChange('')
    dflt?.setOn(to)
  }
  const shown = on ? dflt!.text : value
  const button: FieldButton | null = shown
    ? { icon: '✕', label: t('common.clear'), run: dflt ? reset(false) : () => onChange('') }
    : dflt
    ? { icon: '↺', label: t('common.useDefault', { value: dflt.text }), run: reset(true) }
    : null
  return { value: on ? (plain ? dflt!.text : '') : value, placeholder: on && !plain ? dflt!.text : placeholder, change, button }
}
