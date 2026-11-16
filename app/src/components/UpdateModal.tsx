import { useEffect, useRef, useState } from 'react'
import { shouldAutoApply, updateProgress, type UpdateProgress } from '../lib/autoUpdate'
import { changelog, formatChangelogDate } from '../lib/changelog'
import { tr } from '../lib/i18n'
import { SYSTEM } from '../lib/l10n/system'
import { applyUpdateAutomatically, dismissUpdateFailure, lastApplied, readApplies, usePwaStatus, useUpdatedNote } from '../lib/pwa'
import { getUpdateRoute, idleFor, isTyping, onUpdateRouteChange, trackActivity } from '../lib/updateSafety'

/**
 * Automatic updates. Watches for a downloaded new version and, at a safe moment (see lib/autoUpdate.ts), applies it. While it
 * applies, a full-screen dialog with a progress bar says so (no Close, Escape does nothing); it goes away by itself when the page
 * reloads. If the switch fails or takes too long it turns into a calm message with Close (the only time it can be closed).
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
      {status.kind === 'applying' && <UpdateModal progress={updateProgress(status)} />}
      {status.kind === 'update-failed' && <UpdateModal progress={null} />}
      {note && <UpdatedToast />}
    </>
  )
}

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

function UpdateModal({ progress }: { progress: UpdateProgress | null }) {
  const failed = progress === null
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

  // Focus never leaves the dialog (a tap on the backdrop must not move it to the page behind).
  useEffect(() => {
    const back = (e: FocusEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) (box.current.querySelector<HTMLElement>('button') ?? box.current).focus({ preventScroll: true })
    }
    document.addEventListener('focusin', back)
    return () => document.removeEventListener('focusin', back)
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      // Only the failure message can be closed; while updating, Escape does nothing.
      e.preventDefault(); e.stopPropagation()
      if (failed) dismissUpdateFailure()
      return
    }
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
        <h2 id="update-modal-title">{failed ? tr("Couldn't update", '無法更新') : tr('Updating TC Trainer', '正在更新 TC Trainer')}</h2>
        <div className="update-modal-body" id="update-modal-text">
          {progress ? (
            <>
              <div
                className={`update-bar${progress.percent === null ? ' indeterminate' : ''}`}
                role="progressbar"
                aria-label={tr('Update progress', '更新進度')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.percent ?? undefined}
                aria-valuetext={progress.label}
              >
                <span style={progress.percent === null ? undefined : { width: `${progress.percent}%` }} />
              </div>
              <p className="update-label" role="status" aria-live="polite">{progress.label}</p>
              <p className="update-sub">{tr('Please keep this window open. Your progress is saved.', '請不要關閉這個視窗。你的進度已經儲存。')}</p>
            </>
          ) : (
            <p role="status" aria-live="polite">{tr("Couldn't update. We'll try again.", '無法更新。我們稍後會再試一次。')}</p>
          )}
        </div>
        {failed && <button type="button" className="primary" onClick={dismissUpdateFailure}>{SYSTEM.close}</button>}
      </div>
    </div>
  )
}

/** A brief confirmation after the page has reloaded into the new version. */
function UpdatedToast() {
  const [latest] = useState(() => changelog[0])
  return (
    <div className="update-toast" role="status" aria-live="polite">
      {latest
        ? tr(`Updated to the version of ${formatChangelogDate(latest.date)}.`, `已更新到 ${formatChangelogDate(latest.date)} 的版本。`)
        : tr('Updated to the latest version.', '已更新到最新版本。')}
    </div>
  )
}
