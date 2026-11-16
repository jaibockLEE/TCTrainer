import { useEffect, useRef, useState } from 'react'
import { tr } from '../lib/i18n'
import { SYSTEM } from '../lib/l10n/system'
import { enableNotifications, formatTime, isStandalone, notificationAvailability } from '../lib/notifications'
import { updateSettings, useSettings } from '../lib/settings'

/**
 * Offered once, the first time the app is opened from the Home Screen (or as
 * an installed app). Notifications stay off unless the student says yes.
 */
export function NotificationPrompt() {
  const { notifyAsked, notifications, reminderTime } = useSettings()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const yes = useRef<HTMLButtonElement>(null)
  const show = !notifyAsked && !notifications && isStandalone() && notificationAvailability() === 'available'

  useEffect(() => { if (show) yes.current?.focus() }, [show])
  if (!show && !error) return null

  const turnOn = async () => {
    setBusy(true)
    const result = await enableNotifications()
    setBusy(false)
    if (!result.ok) setError(result.message)
  }

  return (
    <div className="modal-backdrop">
      <div
        className="modal panel" role="dialog" aria-modal="true" aria-labelledby="notify-title" aria-describedby="notify-text"
        onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { setError(null); updateSettings({ notifyAsked: true }) } }}
      >
        <div className="modal-icon" aria-hidden="true">🔔</div>
        <h2 id="notify-title">{tr('Get study reminders?', '要接收學習提醒嗎？')}</h2>
        {error ? (
          <>
            <p id="notify-text">{error}</p>
            <button className="primary wide" onClick={() => setError(null)}>{SYSTEM.ok}</button>
          </>
        ) : (
          <>
            <p id="notify-text">
              {tr(`One notification a day at ${formatTime(reminderTime)}: a reminder if you haven't finished your daily goal, or a well-done if you have, and a short progress summary on Sundays. You can change the time or turn them off in Settings.`,
                `每天 ${formatTime(reminderTime)} 一則通知：還沒完成每日目標就提醒你，完成了就誇獎你，星期日還有一份簡短的進度摘要。你可以在「設定」中更改時間或關閉通知。`)}
            </p>
            <button ref={yes} className="primary wide" onClick={turnOn} disabled={busy}>{busy ? tr('Turning on…', '開啟中…') : tr('Turn on reminders', '開啟提醒')}</button>
            <button className="secondary wide" onClick={() => updateSettings({ notifyAsked: true })} disabled={busy}>{SYSTEM.notNow}</button>
          </>
        )}
      </div>
    </div>
  )
}
