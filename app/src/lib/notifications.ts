// Opt-in notifications: a daily one at the student's chosen time (a reminder
// if today's goal isn't done, a well-done if it is), and a weekly progress
// summary on Sundays.
// The server (worker/index.ts) only stores this device's push subscription,
// time zone, reminder time and the last date the goal was done; it sends a
// bare "daily" or "weekly" signal and the service worker writes the text
// from this device's own records (sw.ts).
import { db, today } from './db'
import { isZh, tr } from './i18n'
import { getSettings, updateSettings } from './settings'
import { DAY_RULE } from './streak'

const API = `${import.meta.env.BASE_URL}api/push/`

/** "h:mm am/pm" for a reminder time like "12:00". */
export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(2026, 0, 1, h, m).toLocaleTimeString(isZh ? 'zh-TW' : [], { hour: 'numeric', minute: '2-digit' })
}

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export type Availability = 'available' | 'install-first' | 'unsupported' | 'blocked'

/** Whether this device can get notifications, and if not, why. */
export function notificationAvailability(): Availability {
  // iPhone and iPad only allow notifications for apps added to the Home Screen.
  if (isIOS() && !isStandalone()) return 'install-first'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  return 'available'
}

function decodeKey(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

const encodeKey = (buf: ArrayBuffer | null) => (buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '')

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

/** Today's date if today's goal is done (the server keeps it with the subscription). */
async function doneDate(): Promise<string | null> {
  const day = await db.days.get(today())
  return day?.rule === DAY_RULE && day.complete ? day.date : null
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

async function subscription(create: boolean): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.ready
  const existing = await registration.pushManager.getSubscription()
  if (!create) return existing
  const { publicKey } = await (await fetch(API + 'key')).json() as { publicKey: string }
  // A subscription made for another server key can't receive our messages.
  if (existing && encodeKey(existing.options.applicationServerKey) === publicKey) return existing
  await existing?.unsubscribe()
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(publicKey) })
}

async function register(sub: PushSubscription): Promise<boolean> {
  const json = sub.toJSON()
  const response = await post('subscribe', {
    endpoint: sub.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth,
    tz: timeZone(), reminder: getSettings().reminderTime, doneDate: await doneDate(),
  })
  return response.ok
}

/** Asks for permission and turns notifications on. Must be called from a tap. */
export async function enableNotifications(): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      return {
        ok: false,
        message: permission === 'denied'
          ? tr('Notifications are blocked for this app. Allow them in your device settings, then try again.', '這個 App 的通知被封鎖了。請在裝置設定中允許通知，然後再試一次。')
          : tr('Notifications weren’t turned on.', '通知沒有開啟。'),
      }
    }
    const sub = await subscription(true)
    if (!sub || !(await register(sub))) throw new Error('register failed')
    updateSettings({ notifications: true })
    return { ok: true }
  } catch {
    return { ok: false, message: tr('Couldn’t turn on notifications. Check your connection and try again.', '無法開啟通知。請檢查網路連線後再試一次。') }
  } finally {
    updateSettings({ notifyAsked: true })
  }
}

export async function disableNotifications(): Promise<void> {
  updateSettings({ notifications: false, notifyAsked: true })
  try {
    const sub = await subscription(false)
    if (sub) {
      await post('unsubscribe', { endpoint: sub.endpoint }).catch(() => {})
      await sub.unsubscribe()
    }
  } catch { /* offline: the server forgets it once the push service reports it gone */ }
}

/**
 * Checks in with the server: time zone, reminder time, and whether today's
 * goal is done (so no reminder is sent). Runs when the app opens, when the
 * goal is completed and when the reminder time changes. Also repairs a lost
 * subscription, and notices notifications being turned off in the system.
 */
export async function syncNotifications(): Promise<void> {
  if (!getSettings().notifications || notificationAvailability() === 'unsupported') return
  try {
    if (Notification.permission !== 'granted') { updateSettings({ notifications: false }); return }
    const sub = await subscription(false) ?? await subscription(true)
    if (!sub) return
    const response = await post('sync', { endpoint: sub.endpoint, tz: timeZone(), reminder: getSettings().reminderTime, doneDate: await doneDate() })
    if (response.ok && !(await response.json() as { subscribed: boolean }).subscribed) await register(sub)
  } catch { /* offline: try again next time */ }
}
