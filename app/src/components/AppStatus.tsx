import { useEffect, useState } from 'react'
import { onMicNotice, type MicNotice } from '../lib/mic'
import { applyUpdate, retryDownload, usePwaStatus } from '../lib/pwa'
import { UpdateAutomation } from './UpdateModal'

/** Offline download progress and update prompts, shown at the top of every screen. Also the microphone notes. */
export function AppStatus() {
  return (
    <>
      <MicNoticeBar />
      <PwaStatus />
      <UpdateAutomation />
    </>
  )
}

/** One short, dismissible note when the microphone is first needed in a launch (iPhone asks once per launch), or is blocked. */
function MicNoticeBar() {
  const [notice, setNotice] = useState<MicNotice | null>(null)
  useEffect(() => onMicNotice(setNotice), [])
  useEffect(() => {
    if (!notice || notice.kind === 'denied') return
    const t = setTimeout(() => setNotice(null), 9000)
    return () => clearTimeout(t)
  }, [notice])
  if (!notice) return null
  return (
    <div className="app-status update mic-notice" role="status" aria-live="polite">
      <div className="app-status-row">
        <span>{notice.text}</span>
        <button className="secondary small-btn" onClick={() => setNotice(null)}>OK</button>
      </div>
    </div>
  )
}

function PwaStatus() {
  const status = usePwaStatus()
  // 'applying' and 'update-failed' are shown by the update dialog (UpdateModal.tsx), not by this banner.
  if (status.kind === 'idle' || status.kind === 'applying' || status.kind === 'update-failed') return null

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
          <span>A new version of TC Trainer is ready. It installs by itself when you are not in the middle of something.</span>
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
