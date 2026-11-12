// The hook side of lib/fit.ts: keeps the data-fit level of a one-screen area right as its content and size change.
import { useLayoutEffect, type RefObject } from 'react'
import { fitLevel, FIT_LEVELS } from './fit'

/** The one-screen area of each full-screen view that App fits (components/FitMain.tsx). */
export const FIT_AREAS = {
  practice: '.review > .card',
  sentences: '.guided > .gl-body',
} as const
export type FitArea = keyof typeof FIT_AREAS

/**
 * Watches `ref` (a stable element) and fits the area `pick` finds inside it (default: the element itself) after every
 * change of size or content: a new step or card, a feedback sheet appearing, a rotated phone.
 */
export function useFit(ref: RefObject<HTMLElement | null>, pick: (root: HTMLElement) => HTMLElement | null = (r) => r) {
  useLayoutEffect(() => {
    const root = ref.current
    if (!root || typeof ResizeObserver === 'undefined') return
    let raf = 0
    let target: HTMLElement | null = null
    const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fit) }
    const ro = new ResizeObserver(later)
    function fit() {
      const t = pick(root!)
      if (t !== target) {
        if (target) ro.unobserve(target)
        target = t
        if (t) ro.observe(t)
      }
      if (t) fitLevel(t, FIT_LEVELS)
    }
    fit()
    ro.observe(root)
    const mo = new MutationObserver(later)
    // Classes and hidden/open change what shows (a result panel, an opened details); inline styles (meters) are left out.
    mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] })
    return () => { ro.disconnect(); mo.disconnect(); cancelAnimationFrame(raf) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
