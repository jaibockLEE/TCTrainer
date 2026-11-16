import { useState } from 'react'
import { tr } from '../lib/i18n'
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
    <fieldset className="reminders">
      <legend><h3 className="legend-h">{tr('Reminders', '提醒')}</h3></legend>
      {availability === 'install-first' && (
        <p className="note">
          {tr('On iPhone and iPad, notifications work once the app is on your Home Screen: tap Share, then “Add to Home Screen”, and open the app from there.',
            '在 iPhone 和 iPad 上，要先把 App 加到主畫面才能收到通知：點「分享」，再點「加入主畫面」，然後從主畫面打開 App。')}
        </p>
      )}
      {availability === 'unsupported' && <p className="note">{tr('This browser can’t show notifications.', '這個瀏覽器無法顯示通知。')}</p>}
      {availability === 'blocked' && !notifications && (
        <p className="note">{tr('Notifications are blocked for this app. Allow them in your browser or device settings to turn reminders on.', '這個 App 的通知被封鎖了。請在瀏覽器或裝置設定中允許通知，才能開啟提醒。')}</p>
      )}
      {(availability === 'available' || notifications) && (
        <>
          <label className="radio">
            <input type="checkbox" checked={notifications} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
            {tr('Daily reminder and weekly progress', '每日提醒和每週進度')}
          </label>
          <label className="row">
            {tr('Reminder time', '提醒時間')}
            <input type="time" step={60} value={reminderTime} disabled={!notifications} onChange={(e) => setTime(e.target.value)} />
          </label>
          {message && <p className="note" role="alert">{message}</p>}
          <p className="note small">
            {tr('The daily notification is a reminder if you haven’t finished your daily goal, or a short well-done if you have. On Sundays you get a short progress summary instead. To send them, the app’s server keeps this device’s notification address, time zone, reminder time and the last day you finished your goal, and nothing about you or what you study. The message itself is written on your device.',
              '如果你還沒完成每日目標，每天的通知會提醒你；如果已經完成，就會簡短地誇獎你。星期日則會收到一份簡短的進度摘要。為了傳送通知，App 的伺服器會保存這台裝置的通知地址、時區、提醒時間，以及你最後一次完成目標的日期，不會保存關於你本人或你學習內容的任何資料。通知內容是在你的裝置上產生的。')}
          </p>
        </>
      )}
    </fieldset>
  )
}
