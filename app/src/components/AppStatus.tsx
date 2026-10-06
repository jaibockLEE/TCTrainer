import { applyUpdate, retryDownload, usePwaStatus } from '../lib/pwa'

/** Offline download progress and update prompts, shown at the top of every screen. */
export function AppStatus() {
  const status = usePwaStatus()
  if (status.kind === 'idle') return null

  if (status.kind === 'downloading') {
    const pct = Math.floor((status.done / Math.max(1, status.total)) * 100)
    return (
      <div className={`app-status ${status.update ? 'quiet' : 'busy'}`} role="status" aria-live="polite">
        <div className="app-status-row">
          <span className="spinner" aria-hidden="true" />
          <span>
            {status.update
              ? <>Downloading an update… <strong>{pct}%</strong></>
              : <><strong>Saving for offline use… {pct}%</strong><br /><small>Keep this page open until it finishes.</small></>}
          </span>
        </div>
        <div className="app-status-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
      </div>
    )
  }

  if (status.kind === 'update-ready') {
    return (
      <div className="app-status update" role="status" aria-live="polite">
        <div className="app-status-row">
          <span>A new version of TC Trainer is ready.</span>
          <button className="primary small-btn" onClick={applyUpdate}>Update now</button>
        </div>
      </div>
    )
  }

  if (status.kind === 'offline-ready') {
    return (
      <div className="app-status done" role="status" aria-live="polite">
        <div className="app-status-row"><span>✓ Saved. TC Trainer now works offline. Save books for offline audio with ⬇ on the lesson list.</span></div>
      </div>
    )
  }

  return (
    <div className="app-status failed" role="alert">
      <div className="app-status-row">
        <span>{status.update ? "Couldn't download the update." : "Couldn't finish saving for offline use."} Check your connection.</span>
        <button className="secondary small-btn" onClick={retryDownload}>Try again</button>
      </div>
    </div>
  )
}
