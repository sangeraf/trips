import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** How long a hidden view keeps its scroll position and state. */
export const VIEW_MEMORY_MS = 5 * 60_000

/**
 * Keeps visited views mounted and remembers each one's scroll position.
 * Coming back within `VIEW_MEMORY_MS` restores it; later the view starts fresh at the top.
 */
export function useViewMemory<V extends string>(view: V | null) {
  const [gens, setGens] = useState<Partial<Record<V, number>>>({})
  const scroll = useRef(new Map<V, { y: number; left: number }>())
  const current = useRef<V | null>(null)

  useEffect(() => {
    const onScroll = () => {
      const v = current.current
      if (v) scroll.current.set(v, { y: window.scrollY, left: 0 })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useLayoutEffect(() => {
    const now = Date.now()
    const prev = current.current
    if (prev) scroll.current.set(prev, { y: scroll.current.get(prev)?.y ?? window.scrollY, left: now })
    current.current = view
    if (!view) return
    const saved = scroll.current.get(view)
    if (saved && now - saved.left < VIEW_MEMORY_MS) {
      window.scrollTo(0, saved.y)
      return
    }
    scroll.current.delete(view)
    window.scrollTo(0, 0)
    setGens((g) => ({ ...g, [view]: g[view] === undefined ? 0 : g[view] + 1 }))
  }, [view])

  return {
    /** Whether to render the view (shown now or kept from an earlier visit). */
    has: (v: V) => v === view || gens[v] !== undefined,
    /** React key; changes when a stale view is reset. */
    key: (v: V) => `${v}:${gens[v] ?? 0}`,
  }
}
