import { useEffect, useRef } from 'react'

/**
 * Browser-history entries for nested pages: `depth` 0 is the root, 1 the first page, 2 a page opened from it. Opening a page pushes
 * one entry per level, so the browser's / phone's Back button goes up one level at a time; closing a page in the app (its own Back
 * button, Escape, a tab tap) pops the same entries again so history never fills with duplicates. `onLevel(level)` is called when
 * the browser went back to `level` by itself. The entries are left behind only if the page unmounts first, and then removed.
 */
const levelOf = (key: string): number => Number((history.state as Record<string, number> | null)?.[key]) || 0

export function useDepthHistory(depth: number, onLevel: (level: number) => void, key: string = 'tctFriendsNav') {
  const pushed = useRef(0)
  const depthRef = useRef(depth)
  const onLevelRef = useRef(onLevel)
  useEffect(() => { onLevelRef.current = onLevel; depthRef.current = depth })
  useEffect(() => {
    while (pushed.current < depth) {
      try { history.pushState({ [key]: pushed.current + 1 }, '') } catch { return }
      pushed.current++
    }
    if (pushed.current > depth) {
      const n = pushed.current - depth
      pushed.current = depth
      // Only step back over entries that are ours and on top.
      if (levelOf(key) >= depth + n) history.go(-n)
    }
  }, [depth, key])
  useEffect(() => {
    const onPopState = () => {
      const level = levelOf(key)
      if (pushed.current <= level) return
      pushed.current = level
      if (depthRef.current > level) onLevelRef.current(level)
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('popstate', onPopState)
      const n = pushed.current
      pushed.current = 0
      if (n > 0 && levelOf(key) === n) history.go(-n)
    }
  }, [key])
}
