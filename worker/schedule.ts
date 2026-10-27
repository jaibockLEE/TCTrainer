// When each student gets a notification. At most one a day, in the student's
// own time zone, at their reminder time:
//  - Sunday: the weekly progress summary (sent whether or not today is done).
//  - Other days: the daily notification, whether or not today's goal is done.
//    The message is written on the device from its own records: a nudge if the
//    goal isn't done, a well-done if it is (see app/src/lib/digest.ts).
// A notification is only sent within WINDOW_MINUTES after the reminder time,
// so turning reminders on (or changing the time) later in the day doesn't
// send one straight away, and a delay can't send one hours late.
// Students who haven't opened the app for INACTIVE_DAYS get nothing until
// they come back.

export const WINDOW_MINUTES = 180
export const INACTIVE_DAYS = 7

export interface SubState {
  tz: string
  /** Reminder time, minutes after local midnight. */
  remindMin: number
  /** Last local date the app reported today's goal complete. */
  doneDate: string | null
  /** Last local date a notification was sent. */
  sentDate: string | null
  /** When the app last checked in (ms). */
  lastSeen: number
}

export interface LocalTime {
  date: string
  minutes: number
  /** 0 = Sunday. */
  weekday: number
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function localTime(tz: string, now: number): LocalTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
      .formatToParts(new Date(now)).map((p) => [p.type, p.value]),
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    weekday: WEEKDAYS.indexOf(parts.weekday),
  }
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

/** Which notification, if any, is due for this student now. */
export function dueNotification(sub: SubState, now: number): { kind: 'daily' | 'weekly'; date: string } | null {
  if (now - sub.lastSeen > INACTIVE_DAYS * 86_400_000) return null
  const local = localTime(sub.tz, now)
  if (sub.sentDate === local.date) return null
  const sinceReminder = local.minutes - sub.remindMin
  if (sinceReminder < 0 || sinceReminder >= WINDOW_MINUTES) return null
  if (local.weekday === 0) return { kind: 'weekly', date: local.date }
  return { kind: 'daily', date: local.date }
}
