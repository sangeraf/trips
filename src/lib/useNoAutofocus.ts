import { useEffect } from 'react'

/** Opening a form must not pop up the keyboard: drops any focus the WebView gives a field without a tap. */
export function useNoAutofocus() {
  useEffect(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    let tapped = false
    const onDown = () => (tapped = true)
    const onFocus = (e: FocusEvent) => {
      if (!tapped) (e.target as HTMLElement).blur()
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('focusin', onFocus, true)
    const stop = setTimeout(() => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('focusin', onFocus, true)
    }, 800)
    return () => {
      clearTimeout(stop)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('focusin', onFocus, true)
    }
  }, [])
}
