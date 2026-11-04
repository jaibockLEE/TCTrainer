import { useState } from 'react'
import { disableNotifications, enableNotifications, notificationAvailability, syncNotifications } from '../lib/notifications'
import { updateSettings, useSettings } from '../lib/settings'

/** Settings → Reminders: turn notifications on or off and pick the reminder time. */
export function NotificationSettings() {
  const { notifications, reminderTime } = useSettings()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const availability = notificationAvailability()

  const toggle = async (on: boolean) => {
    setBusy(true)
    setMessage(null)
    if (on) {
      const result = await enableNotifications()
      if (!result.ok) setMessage(result.message)
    } else {
      await disableNotifications()
    }
    setBusy(false)
  }

  const setTime = (value: string) => {
    if (!/^\d{2}:\d{2}$/.test(value)) return
    updateSettings({ reminderTime: value })
    syncNotifications()
  }

  return (
    <fieldset>
      <legend><h3 className="legend-h">Reminders</h3></legend>
      {availability === 'install-first' && (
        <p className="note">
          On iPhone and iPad, notifications work once the app is on your Home Screen: tap Share, then
          “Add to Home Screen”, and open the app from there.
        </p>
      )}
      {availability === 'unsupported' && <p className="note">This browser can’t show notifications.</p>}
      {availability === 'blocked' && !notifications && (
        <p className="note">Notifications are blocked for this app. Allow them in your browser or device settings to turn reminders on.</p>
      )}
      {(availability === 'available' || notifications) && (
        <>
          <label className="radio">
            <input type="checkbox" checked={notifications} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
            Daily reminder and weekly progress
          </label>
          <label className="row">
            Reminder time
            <input type="time" step={60} value={reminderTime} disabled={!notifications} onChange={(e) => setTime(e.target.value)} />
          </label>
          {message && <p className="note" role="alert">{message}</p>}
          <p className="note small">
            The daily notification is a reminder if you haven’t finished your daily goal, or a short well-done
            if you have. On Sundays you get a short progress summary instead. To send them, the app’s server keeps this device’s notification address,
            time zone, reminder time and the last day you finished your goal, and nothing about you or what you
            study. The message itself is written on your device.
          </p>
        </>
      )}
    </fieldset>
  )
}
