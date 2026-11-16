import { useEffect, useState } from 'react'
import { tr } from '../lib/i18n'
import { SYSTEM } from '../lib/l10n/system'
import { onMicNotice, type MicNotice } from '../lib/mic'
import { retryDownload, usePwaStatus } from '../lib/pwa'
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
        <button className="secondary small-btn" onClick={() => setNotice(null)}>{SYSTEM.ok}</button>
      </div>
    </div>
  )
}

function PwaStatus() {
  const status = usePwaStatus()
  // 'applying' and 'update-failed' are shown by the update dialog (UpdateModal.tsx), not by this banner.
  // A ready update has no banner or button: it installs by itself at a quiet moment (UpdateModal.tsx).
  if (status.kind === 'idle' || status.kind === 'applying' || status.kind === 'update-failed' || status.kind === 'update-ready') return null

  if (status.kind === 'downloading') {
    const pct = Math.floor((status.done / Math.max(1, status.total)) * 100)
    return (
      <div className={`app-status ${status.update ? 'quiet' : 'busy'}`} role="status" aria-live="polite">
        <div className="app-status-row">
          <span className="spinner" aria-hidden="true" />
          <span>
            {status.update
              ? <>{tr('Downloading an update… ', '正在下載更新… ')}<strong>{pct}%</strong></>
              : <><strong>{tr(`Saving for offline use… ${pct}%`, `正在儲存以便離線使用… ${pct}%`)}</strong><br /><small>{tr('Keep this page open until it finishes.', '完成前請不要關閉這個頁面。')}</small></>}
          </span>
        </div>
        <div className="app-status-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
      </div>
    )
  }

  if (status.kind === 'offline-ready') {
    return (
      <div className="app-status done" role="status" aria-live="polite">
        <div className="app-status-row"><span>{tr('✓ Saved. TC Trainer now works offline. Save books for offline audio with ⬇ on the lesson list.', '✓ 已儲存。TC Trainer 現在可以離線使用了。在課程列表上點 ⬇ 儲存課本，離線也能聽聲音。')}</span></div>
      </div>
    )
  }

  return (
    <div className="app-status failed" role="alert">
      <div className="app-status-row">
        <span>{status.update ? tr("Couldn't download the update.", '無法下載更新。') : tr("Couldn't finish saving for offline use.", '無法完成離線儲存。')} {tr('Check your connection.', '請檢查網路連線。')}</span>
        <button className="secondary small-btn" onClick={retryDownload}>{SYSTEM.tryAgain}</button>
      </div>
    </div>
  )
}
