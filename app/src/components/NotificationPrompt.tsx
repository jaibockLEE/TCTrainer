import { useEffect, useRef, useState } from 'react'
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
        <h2 id="notify-title">Get study reminders?</h2>
        {error ? (
          <>
            <p id="notify-text">{error}</p>
            <button className="primary wide" onClick={() => setError(null)}>OK</button>
          </>
        ) : (
          <>
            <p id="notify-text">
              One notification a day at {formatTime(reminderTime)}: a reminder if you haven't finished your daily goal,
              or a well-done if you have, and a short progress summary on Sundays. You can change the time or turn them off in Settings.
            </p>
            <button ref={yes} className="primary wide" onClick={turnOn} disabled={busy}>{busy ? 'Turning on…' : 'Turn on reminders'}</button>
            <button className="secondary wide" onClick={() => updateSettings({ notifyAsked: true })} disabled={busy}>Not now</button>
          </>
        )}
      </div>
    </div>
  )
}
