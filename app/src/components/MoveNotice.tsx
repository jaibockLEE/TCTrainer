import { useState } from 'react'
import { downloadBackup } from '../lib/backup'
import { isDismissed, moveContext, moveHeadline, NEW_HOST, NEW_URL, rememberDismissed, shouldShowMoveNotice } from '../lib/moveNotice'

/** A calm heads-up on the old address only (lib/moveNotice.ts decides). Dismissal lasts this session; it returns next launch. */
export function MoveNotice() {
  const [dismissed, setDismissed] = useState(isDismissed)
  const [saved, setSaved] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  const { hostname, now } = moveContext()
  if (!shouldShowMoveNotice({ hostname, dismissed })) return null
  const { title, when } = moveHeadline(now)

  const exportMine = async () => {
    setSaved('busy')
    try { await downloadBackup(); setSaved('done') } catch { setSaved('failed') }
  }

  return (
    <section className="move-notice" role="region" aria-label="TC Trainer has moved">
      <p className="move-title"><strong>{title}</strong> {when}</p>
      <p>
        To keep your progress: sign in (Settings → Account) so it follows you, or tap <strong>Export my data</strong> first,
        then on {NEW_HOST} use Settings → Restore a backup.
      </p>
      <div className="move-actions">
        <a className="primary move-btn" href={NEW_URL + '/'}>Open {NEW_HOST}</a>
        <button className="secondary move-btn" onClick={exportMine} disabled={saved === 'busy'}>Export my data</button>
        <button className="secondary move-btn" onClick={() => { rememberDismissed(); setDismissed(true) }}>Remind me later</button>
      </div>
      <p className="move-status" role="status">
        {saved === 'done' && 'Backup saved. Keep the file safe.'}
        {saved === 'failed' && "Couldn't create the backup. Try again."}
      </p>
      <details className="move-more">
        <summary>More</summary>
        <p>On iPhone, open {NEW_HOST} in Safari and use Share → Add to Home Screen again; turn reminders on again there.</p>
      </details>
    </section>
  )
}
