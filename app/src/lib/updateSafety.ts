// What the automatic update needs to know about the page right now: which screen is open (App.tsx reports it), whether a text
// field has focus, and how long since the learner last touched the screen. The decision itself is lib/autoUpdate.ts.
import type { UpdateRoute } from './autoUpdate'

let route: UpdateRoute = 'other' // until App says so (Landing, intro, anything unknown): not a safe moment
const listeners = new Set<() => void>()

export function setUpdateRoute(next: UpdateRoute) {
  if (next === route) return
  route = next
  listeners.forEach((l) => l())
}
export const getUpdateRoute = (): UpdateRoute => route
export function onUpdateRouteChange(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** True while a text field, textarea, select or editable area has focus (the learner may be in the middle of typing). */
export function isTyping(doc: Document = document): boolean {
  const el = doc.activeElement as HTMLElement | null
  if (!el) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag !== 'INPUT') return false
  const type = ((el as HTMLInputElement).type || 'text').toLowerCase()
  return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'image', 'color'].includes(type)
}

let lastTouch = Date.now()
export const idleFor = (now = Date.now()) => Math.max(0, now - lastTouch)

/** Starts listening for touches, keys and pointer moves; returns the stop function. */
export function trackActivity(): () => void {
  const touch = () => { lastTouch = Date.now() }
  const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const
  events.forEach((e) => window.addEventListener(e, touch, { passive: true, capture: true }))
  return () => events.forEach((e) => window.removeEventListener(e, touch, { capture: true }))
}
