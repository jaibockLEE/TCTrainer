// The one event XP writers dispatch (after their DB transaction commits) so the UI can refresh.
export const XP_CHANGED_EVENT = 'tctrainer:xp-changed'

/** Tells listeners lifetime XP may have changed. Never throws. */
export function notifyXpChanged(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(XP_CHANGED_EVENT))
  } catch { /* best effort */ }
}
