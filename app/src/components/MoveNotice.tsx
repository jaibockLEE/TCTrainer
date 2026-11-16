import { useState } from 'react'
import { downloadBackup } from '../lib/backup'
import { useAuth, useSyncStatus } from '../lib/auth'
import { tr } from '../lib/i18n'
import { SYSTEM } from '../lib/l10n/system'
import {
  compactText, isDismissed, moveContext, moveHeadline, NEW_HOST, NEW_URL, readCompactDismissedAt, rememberCompactDismissed, rememberDismissed,
  shouldShowMoveNotice, variantFor,
} from '../lib/moveNotice'

/**
 * A calm heads-up on the old address only (lib/moveNotice.ts decides). Signed-in learners whose sync is healthy get a compact
 * one-liner (dismissal remembered for 7 days); everyone else gets the full notice (dismissal lasts this session).
 */
export function MoveNotice() {
  const [dismissed, setDismissed] = useState(isDismissed)
  const [compactAt, setCompactAt] = useState(readCompactDismissedAt)
  const [saved, setSaved] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  const auth = useAuth()
  const sync = useSyncStatus()
  const ctx = moveContext()
  const { hostname, now } = ctx
  const variant = variantFor({ authStatus: ctx.authStatus ?? auth.status, syncState: ctx.syncState ?? sync.state })
  if (!shouldShowMoveNotice({ hostname, dismissed, variant, compactDismissedAt: compactAt, now })) return null
  const openNew = tr(`Open ${NEW_HOST}`, `打開 ${NEW_HOST}`)

  if (variant === 'compact') {
    return (
      <section className="move-notice move-compact" role="region" aria-label={tr('TC Trainer is moving', 'TC Trainer 要搬家了')}>
        <p className="move-line">{compactText(now)}</p>
        <div className="move-actions">
          <a className="primary move-btn" href={NEW_URL + '/'}>{openNew}</a>
          <button className="secondary move-btn" aria-label={tr('Dismiss for 7 days', '7 天內不再顯示')} onClick={() => { rememberCompactDismissed(now); setCompactAt(now) }}>{SYSTEM.dismiss}</button>
        </div>
      </section>
    )
  }

  const { title, when } = moveHeadline(now)

  const exportMine = async () => {
    setSaved('busy')
    try { await downloadBackup(); setSaved('done') } catch { setSaved('failed') }
  }

  return (
    <section className="move-notice" role="region" aria-label={tr('TC Trainer has moved', 'TC Trainer 已經搬家')}>
      <p className="move-title"><strong>{title}</strong> {when}</p>
      <p>
        {tr(<>
        To keep your progress: sign in (Settings → Account) so it follows you, or tap <strong>Export my data</strong> first,
        then on {NEW_HOST} use Settings → Restore a backup.
        </>, <>要保留你的進度：請登入（設定 → 帳號），進度就會跟著你；或是先點<strong>{SYSTEM.exportMyData}</strong>，再到 {NEW_HOST} 使用「設定 → 從備份還原」。</>)}
      </p>
      <div className="move-actions">
        <a className="primary move-btn" href={NEW_URL + '/'}>{openNew}</a>
        <button className="secondary move-btn" onClick={exportMine} disabled={saved === 'busy'}>{SYSTEM.exportMyData}</button>
        <button className="secondary move-btn" onClick={() => { rememberDismissed(); setDismissed(true) }}>{tr('Remind me later', '稍後提醒我')}</button>
      </div>
      <p className="move-status" role="status">
        {saved === 'done' && tr('Backup saved. Keep the file safe.', '備份已儲存。請好好保管這個檔案。')}
        {saved === 'failed' && tr("Couldn't create the backup. Try again.", '無法建立備份。請再試一次。')}
      </p>
      <details className="move-more">
        <summary>{tr('More', '更多')}</summary>
        <p>{tr(`On iPhone, open ${NEW_HOST} in Safari and use Share → Add to Home Screen again; turn reminders on again there.`, `在 iPhone 上，請用 Safari 打開 ${NEW_HOST}，再用「分享 → 加入主畫面」重新加入；在那裡也要重新開啟提醒。`)}</p>
      </details>
    </section>
  )
}
