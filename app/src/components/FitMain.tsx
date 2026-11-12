import { useRef, type ReactNode } from 'react'
import { FIT_AREAS, useFit, type FitArea } from '../lib/useFit'

/**
 * A full-screen <main> whose one-screen area (lib/useFit.ts FIT_AREAS, e.g. the practice card) is fitted with useFit.
 * Its own component so the fitting starts when the screen opens, not when the app starts.
 */
export function FitMain({ className, area, children }: { className: string; area: FitArea; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  useFit(ref, (root) => root.querySelector<HTMLElement>(FIT_AREAS[area]))
  return <main className={className} ref={ref}>{children}</main>
}
