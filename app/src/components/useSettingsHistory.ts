import { useEffect, useRef } from 'react'

/**
 * One browser-history entry while a sub-page is open, so the phone's Back button (or the browser's) returns to the list
 * instead of leaving the app. `open` is true while a page (or Help opened from one) is showing; when it turns false by any
 * other route (the Back button, a tab tap) the entry is popped again so history never fills with duplicates.
 *
 * `key` names the entry in `history.state`. Two hooks with different keys can be nested (a Help guide opened from a Settings
 * page): popping the inner entry must not count as a pop of the outer one, and an outer hook that has already closed must not
 * call its `onPop` for a Back it did not cause.
 */
export function useSettingsHistory(open: boolean, onPop: () => void, key: string = 'tctSettings') {
  const pushed = useRef(false)
  const openRef = useRef(open)
  const onPopRef = useRef(onPop)
  useEffect(() => { onPopRef.current = onPop; openRef.current = open })
  useEffect(() => {
    if (open && !pushed.current) {
      try { history.pushState({ [key]: true }, '') } catch { return }
      pushed.current = true
    } else if (!open && pushed.current) {
      pushed.current = false
      if ((history.state as Record<string, boolean> | null)?.[key]) history.back()
    }
  }, [open, key])
  useEffect(() => {
    const onPopState = () => {
      if (!pushed.current) return
      // Our own entry is still the current one: an inner page's entry was popped, not ours.
      if ((history.state as Record<string, boolean> | null)?.[key] && openRef.current) return
      pushed.current = false
      if (openRef.current) onPopRef.current()
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [key])
}
