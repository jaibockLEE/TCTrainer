import { useEffect, useRef, useState } from 'react'
import { shouldAutoApply } from '../lib/autoUpdate'
import { changelog, formatChangelogDate } from '../lib/changelog'
import { applyUpdateAutomatically, dismissUpdateFailure, lastApplied, readApplies, usePwaStatus, useUpdatedNote } from '../lib/pwa'
import { getUpdateRoute, idleFor, isTyping, onUpdateRouteChange, trackActivity } from '../lib/updateSafety'

/**
 * Automatic updates. Watches for a downloaded new version and, at a safe moment (see lib/autoUpdate.ts), applies it. While it
 * applies, a modal says so; it goes away by itself when the page reloads. If the switch fails or takes too long, the modal
 * turns into a calm message with Close, and the "Update now" button banner stays as the manual way.
 */
export function UpdateAutomation() {
  const status = usePwaStatus()
  const note = useUpdatedNote()
  // Re-check on events (screen change, back to the foreground, focus changes) and on a short timer while an update waits.
  const ready = status.kind === 'update-ready'
  useEffect(() => {
    if (!ready) return
    const stop = trackActivity()
    const evaluate = () => {
      const route = getUpdateRoute()
      const go = shouldAutoApply({
        status: { kind: 'update-ready' },
        route,
        activeRun: route === 'run',
        typing: isTyping(),
        visibility: document.visibilityState,
        lastApplied: lastApplied(),
        recentApplies: readApplies(),
        idleMs: idleFor(),
        online: navigator.onLine,
      })
      if (go) applyUpdateAutomatically()
    }
    evaluate()
    const timer = setInterval(evaluate, 1500)
    const offRoute = onUpdateRouteChange(evaluate)
    document.addEventListener('visibilitychange', evaluate)
    document.addEventListener('focusout', evaluate)
    window.addEventListener('online', evaluate)
    return () => {
      stop(); clearInterval(timer); offRoute()
      document.removeEventListener('visibilitychange', evaluate)
      document.removeEventListener('focusout', evaluate)
      window.removeEventListener('online', evaluate)
    }
  }, [ready])

  return (
    <>
      {(status.kind === 'applying' || status.kind === 'update-failed') && <UpdateModal failed={status.kind === 'update-failed'} />}
      {note && <UpdatedToast />}
    </>
  )
}

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

function UpdateModal({ failed }: { failed: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  // Focus goes into the dialog, stays there, and goes back where it was when the dialog closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    return () => { if (before?.isConnected) before.focus({ preventScroll: true }) }
  }, [])
  // When the message changes to the failure text, move focus to Close.
  useEffect(() => {
    if (failed) box.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }, [failed])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && failed) { e.stopPropagation(); dismissUpdateFailure(); return }
    if (e.key !== 'Tab') return
    const items = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => !el.hasAttribute('disabled'))
    if (items.length === 0) { e.preventDefault(); box.current?.focus(); return }
    const first = items[0]
    const last = items[items.length - 1]
    const at = document.activeElement
    if (e.shiftKey && (at === first || at === box.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus() }
    else if (!box.current?.contains(at)) { e.preventDefault(); first.focus() }
  }

  return (
    <div className="update-backdrop" data-testid="update-modal">
      <div
        className="update-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-modal-title"
        aria-describedby="update-modal-text"
        tabIndex={-1}
        ref={box}
        onKeyDown={onKeyDown}
      >
        <h2 id="update-modal-title">{failed ? "Couldn't update" : 'Updating TC Trainer'}</h2>
        <div className="update-modal-body" id="update-modal-text" role="status" aria-live="polite">
          {failed
            ? <p>Couldn't update. We'll try again.</p>
            : <><span className="spinner" aria-hidden="true" /><p>Getting the latest version. This takes a few seconds.</p></>}
        </div>
        {failed && <button type="button" className="primary" onClick={dismissUpdateFailure}>Close</button>}
      </div>
    </div>
  )
}

/** A brief confirmation after the page has reloaded into the new version. */
function UpdatedToast() {
  const [latest] = useState(() => changelog[0])
  return (
    <div className="update-toast" role="status" aria-live="polite">
      {latest ? `Updated to the version of ${formatChangelogDate(latest.date)}.` : 'Updated to the latest version.'}
    </div>
  )
}
