// The app's only server code: opt-in reminder notifications.
// Everything else (the app, audio, stroke data) is static files served from
// app/dist. Requests to /api/* come here first (see wrangler.jsonc).
//
// What's stored, per device that turned notifications on: its push
// subscription (an address the browser's push service gave it), time zone,
// reminder time, the last date it finished its daily goal, and when it last
// opened the app. No names, emails or study data: the notification text is
// written on the device itself from its own records (see app/src/sw.ts).
//
// Free-tier budget: one Durable Object with SQLite storage; the cron runs
// every 5 minutes (288 runs a day) and sends at most SEND_LIMIT messages per
// run, so it stays well inside the free plan's request, row and subrequest limits.
import { DurableObject } from 'cloudflare:workers'
import { dueNotification, isTimeZone } from './schedule'
import { generateVapidKeys, sendPush, unb64url, type VapidKeys } from './webpush'

export interface Env {
  ASSETS: Fetcher
  PUSH: DurableObjectNamespace<PushStore>
  /** The site's address, used as the VAPID contact. */
  SITE_URL: string
  /** Local testing only: an extra push endpoint origin to accept (e.g. http://127.0.0.1:9911). */
  PUSH_TEST_ORIGIN?: string
}

/** Push messages sent per cron run (the free plan allows 50 outgoing requests per run). */
const SEND_LIMIT = 40
/** Devices accepted, to keep storage and cron work bounded. */
const MAX_SUBSCRIPTIONS = 10_000
const MAX_BODY = 4096

/** The push services browsers use. Other addresses are refused. */
const PUSH_HOSTS = [/\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/]

export interface SubscribeInput {
  endpoint: string
  p256dh: string
  auth: string
  tz: string
  remindMin: number
  doneDate: string | null
}

export class PushStore extends DurableObject<Env> {
  private sql: SqlStorage

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS subs (
      endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      tz TEXT NOT NULL, remind_min INTEGER NOT NULL,
      done_date TEXT, sent_date TEXT, last_seen INTEGER NOT NULL, created INTEGER NOT NULL)`)
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  }

  /** The VAPID keys, made the first time they're needed. */
  private async keys(): Promise<VapidKeys> {
    const row = this.sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'vapid'").toArray()[0]
    if (row) return JSON.parse(row.value)
    const keys = await generateVapidKeys()
    this.sql.exec("INSERT OR IGNORE INTO meta (key, value) VALUES ('vapid', ?)", JSON.stringify(keys))
    return JSON.parse(this.sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = 'vapid'").one().value)
  }

  async publicKey(): Promise<string> {
    return (await this.keys()).publicKey
  }

  async subscribe(s: SubscribeInput): Promise<boolean> {
    const exists = this.sql.exec('SELECT 1 FROM subs WHERE endpoint = ?', s.endpoint).toArray().length > 0
    if (!exists && this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM subs').one().n >= MAX_SUBSCRIPTIONS) return false
    const now = Date.now()
    this.sql.exec(
      `INSERT INTO subs (endpoint, p256dh, auth, tz, remind_min, done_date, sent_date, last_seen, created)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, tz = excluded.tz,
         remind_min = excluded.remind_min, done_date = COALESCE(excluded.done_date, subs.done_date), last_seen = excluded.last_seen`,
      s.endpoint, s.p256dh, s.auth, s.tz, s.remindMin, s.doneDate, now, now,
    )
    return true
  }

  /** The app checking in: updates settings and today's progress. False if this device isn't subscribed. */
  async sync(endpoint: string, tz: string, remindMin: number, doneDate: string | null): Promise<boolean> {
    const cursor = this.sql.exec(
      'UPDATE subs SET tz = ?, remind_min = ?, done_date = COALESCE(?, done_date), last_seen = ? WHERE endpoint = ?',
      tz, remindMin, doneDate, Date.now(), endpoint,
    )
    return cursor.rowsWritten > 0
  }

  async unsubscribe(endpoint: string): Promise<void> {
    this.sql.exec('DELETE FROM subs WHERE endpoint = ?', endpoint)
  }

  /** Sends the notifications that are due. Called by the cron every 5 minutes. */
  async tick(now = Date.now()): Promise<{ sent: number; removed: number; failed: number }> {
    const rows = this.sql.exec<{ endpoint: string; p256dh: string; auth: string; tz: string; remind_min: number; done_date: string | null; sent_date: string | null; last_seen: number }>(
      'SELECT endpoint, p256dh, auth, tz, remind_min, done_date, sent_date, last_seen FROM subs',
    ).toArray()
    const due = rows.flatMap((r) => {
      const n = dueNotification({ tz: r.tz, remindMin: r.remind_min, doneDate: r.done_date, sentDate: r.sent_date, lastSeen: r.last_seen }, now)
      return n ? [{ row: r, ...n }] : []
    }).slice(0, SEND_LIMIT)
    if (!due.length) return { sent: 0, removed: 0, failed: 0 }

    const keys = await this.keys()
    let sent = 0, removed = 0, failed = 0
    await Promise.all(due.map(async ({ row, kind, date }) => {
      const payload = JSON.stringify({ type: kind, date })
      try {
        const status = await sendPush({ endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth }, payload, keys, this.env.SITE_URL, {
          ttl: kind === 'daily' ? 6 * 3600 : 24 * 3600,
          // Apple requires a base64url topic: the old 'daily' (5 characters) was rejected with BadWebPushTopic.
          topic: kind === 'daily' ? 'daily-goal' : 'weekly',
        })
        if (status === 404 || status === 410) {
          // The browser dropped this subscription (notifications turned off, app removed).
          this.sql.exec('DELETE FROM subs WHERE endpoint = ?', row.endpoint)
          removed++
        } else if (status >= 200 && status < 300) {
          this.sql.exec('UPDATE subs SET sent_date = ? WHERE endpoint = ?', date, row.endpoint)
          sent++
        } else {
          // Try again on the next run (while still inside the reminder window).
          failed++
        }
      } catch {
        failed++
      }
    }))
    return { sent, removed, failed }
  }
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

function validEndpoint(endpoint: unknown, env: Env): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false
  let url: URL
  try { url = new URL(endpoint) } catch { return false }
  if (env.PUSH_TEST_ORIGIN && url.origin === env.PUSH_TEST_ORIGIN) return true
  return url.protocol === 'https:' && PUSH_HOSTS.some((h) => h.test(url.hostname))
}

function validKey(text: unknown, bytes: number): text is string {
  if (typeof text !== 'string' || text.length > 200 || !/^[A-Za-z0-9_-]+=*$/.test(text)) return false
  try { return unb64url(text).length === bytes } catch { return false }
}

/** "HH:MM" → minutes after midnight, or null. */
function reminderMinutes(text: unknown): number | null {
  const m = typeof text === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text) : null
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

const validDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)

async function api(request: Request, env: Env, path: string): Promise<Response> {
  const store = env.PUSH.get(env.PUSH.idFromName('main'))
  if (path === '/api/push/key' && request.method === 'GET') return json({ publicKey: await store.publicKey() })
  if (request.method !== 'POST') return json({ error: 'Not found' }, 404)

  // Only the app itself may call these.
  const origin = request.headers.get('Origin')
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Forbidden' }, 403)
  const text = await request.text()
  if (text.length > MAX_BODY) return json({ error: 'Too large' }, 413)
  let body: Record<string, unknown>
  try { body = JSON.parse(text) } catch { return json({ error: 'Bad request' }, 400) }
  if (!validEndpoint(body.endpoint, env)) return json({ error: 'Bad endpoint' }, 400)

  if (path === '/api/push/unsubscribe') {
    await store.unsubscribe(body.endpoint)
    return json({ ok: true })
  }

  const remindMin = reminderMinutes(body.reminder)
  const doneDate = validDate(body.doneDate) ? body.doneDate : null
  if (!isTimeZone(body.tz) || remindMin === null) return json({ error: 'Bad request' }, 400)

  if (path === '/api/push/subscribe') {
    if (!validKey(body.p256dh, 65) || !validKey(body.auth, 16)) return json({ error: 'Bad keys' }, 400)
    const ok = await store.subscribe({ endpoint: body.endpoint, p256dh: body.p256dh, auth: body.auth, tz: body.tz, remindMin, doneDate })
    return ok ? json({ ok: true }) : json({ error: 'Full' }, 503)
  }
  if (path === '/api/push/sync') {
    return json({ subscribed: await store.sync(body.endpoint, body.tz, remindMin, doneDate) })
  }
  return json({ error: 'Not found' }, 404)
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/api/push/')) return api(request, env, url.pathname)
    return env.ASSETS.fetch(request)
  },
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(env.PUSH.get(env.PUSH.idFromName('main')).tick())
  },
} satisfies ExportedHandler<Env>
