import { useTranslation } from 'react-i18next'

/** A value a field falls back to. While `on` it shows greyed and is used; ✕ turns it off, leaving the field empty, and ↺ turns it back on. */
export interface FieldDefault {
  text: string
  on: boolean
  setOn: (on: boolean) => void
}

export interface FieldButton {
  icon: string
  label: string
  run: () => void
}

/**
 * Wires a field to its one button: ✕ empties it, or with a default, ✕ turns the shown default off and ↺ brings it back.
 * Typing turns the default off; deleting the typed text brings it back.
 */
export function useFieldButton(value: string, onChange: (v: string) => void, dflt?: FieldDefault | null, placeholder?: string) {
  const { t } = useTranslation()
  const on = !!dflt?.on
  const change = (v: string) => {
    onChange(v)
    dflt?.setOn(v === '')
  }
  const reset = (to: boolean) => () => {
    onChange('')
    dflt?.setOn(to)
  }
  const button: FieldButton | null = dflt
    ? on
      ? { icon: '✕', label: t('common.clear'), run: reset(false) }
      : { icon: '↺', label: t('common.useDefault', { value: dflt.text }), run: reset(true) }
    : value
    ? { icon: '✕', label: t('common.clear'), run: () => onChange('') }
    : null
  return { value: on ? '' : value, placeholder: on ? dflt!.text : placeholder, change, button }
}
