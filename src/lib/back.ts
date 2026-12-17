import { useEffect, useLayoutEffect, useRef } from 'react'

/** Navigation steps, newest last; the phone's back button undoes them one by one. */
const steps: { id: number; undo: () => void }[] = []
let nextId = 0

/** Records a step that `undo` reverts. Returns a function that forgets it again. */
export function pushBack(undo: () => void): () => void {
  const id = ++nextId
  steps.push({ id, undo })
  return () => {
    const i = steps.findIndex((s) => s.id === id)
    if (i >= 0) steps.splice(i, 1)
  }
}

/** Undoes the latest step; false when there is none. */
export function goBack(): boolean {
  const s = steps.pop()
  if (!s) return false
  s.undo()
  return true
}

/** While `open`, one back press calls `close`. Closing it another way forgets the step. */
export function useBackStep(open: boolean, close: () => void) {
  const ref = useRef(close)
  useLayoutEffect(() => {
    ref.current = close
  })
  useEffect(() => (open ? pushBack(() => ref.current()) : undefined), [open])
}
