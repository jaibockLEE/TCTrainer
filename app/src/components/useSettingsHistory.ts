import { useEffect, useRef } from 'react'

/**
 * One browser-history entry while a Settings page is open, so the phone's Back button (or the browser's) returns to the
 * Settings list instead of leaving the app. `open` is true while a page (or Help opened from one) is showing; when it turns
 * false by any other route (the Back button, a tab tap) the entry is popped again so history never fills with duplicates.
 */
export function useSettingsHistory(open: boolean, onPop: () => void) {
  const pushed = useRef(false)
  const onPopRef = useRef(onPop)
  useEffect(() => { onPopRef.current = onPop })
  useEffect(() => {
    if (open && !pushed.current) {
      try { history.pushState({ tctSettings: true }, '') } catch { return }
      pushed.current = true
    } else if (!open && pushed.current) {
      pushed.current = false
      if ((history.state as { tctSettings?: boolean } | null)?.tctSettings) history.back()
    }
  }, [open])
  useEffect(() => {
    const onPopState = () => {
      if (!pushed.current) return
      pushed.current = false
      onPopRef.current()
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])
}
