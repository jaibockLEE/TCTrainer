// Opt-in reminder notifications (routed from worker/index.ts).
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
import type { Env } from './env'
import { json } from './http'
import { clientIp, ipRateKey } from './ip'
import { dueNotification, isTimeZone } from './schedule'
import { generateVapidKeys, sendPush, unb64url, type VapidKeys } from './webpush'

/** Push messages sent per cron run (the free plan allows 50 outgoing requests per run). */
const SEND_LIMIT = 40
/** Devices accepted, to keep storage and cron work bounded. */
const MAX_SUBSCRIPTIONS = 10_000
const MAX_BODY = 4096
/** New devices accepted per client address (IPv6: per /64) per hour. Generous for a classroom behind one address. */
export const SUBSCRIBE_PER_HOUR = 30
/** Consecutive failed sends (errors, refusals other than "gone") after which a device is forgotten. */
export const MAX_FAILS = 5
/** Devices that haven't opened the app for this long are forgotten (the app registers again when it comes back). */
export const STALE_MS = 60 * 86_400_000
const HOUR_MS = 3_600_000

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
    this.sql.exec('CREATE TABLE IF NOT EXISTS rate (key TEXT PRIMARY KEY, count INTEGER NOT NULL, window_start INTEGER NOT NULL)')
    // Added later: tables made before have no fails column yet.
    const cols = this.sql.exec<{ name: string }>('PRAGMA table_info(subs)').toArray().map((c) => c.name)
    if (!cols.includes('fails')) this.sql.exec('ALTER TABLE subs ADD COLUMN fails INTEGER NOT NULL DEFAULT 0')
  }

  /** Forgets devices that haven't checked in for STALE_MS, and old rate counters. Returns the devices removed. */
  private prune(now: number): number {
    this.sql.exec('DELETE FROM rate WHERE window_start < ?', now - 2 * HOUR_MS)
    return this.sql.exec('DELETE FROM subs WHERE last_seen < ?', now - STALE_MS).rowsWritten
  }

  /** Counts one new-device request from this address bucket; false once over SUBSCRIBE_PER_HOUR this hour. */
  private allowNew(ipKey: string, now: number): boolean {
    const hour = Math.floor(now / HOUR_MS)
    const row = this.sql.exec<{ count: number }>(
      'INSERT INTO rate (key, count, window_start) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = count + 1 RETURNING count',
      'sub:' + ipKey + ':' + hour, hour * HOUR_MS,
    ).one()
    return row.count <= SUBSCRIBE_PER_HOUR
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

  /**
   * Adds or refreshes a device. A device already stored is always refreshed; a new one counts against its
   * address's hourly allowance ('limited') and the overall cap ('full', checked again after forgetting stale devices).
   */
  async subscribe(s: SubscribeInput, ipKey = 'unknown', now = Date.now()): Promise<'ok' | 'limited' | 'full'> {
    const exists = this.sql.exec('SELECT 1 FROM subs WHERE endpoint = ?', s.endpoint).toArray().length > 0
    if (!exists) {
      if (!this.allowNew(ipKey, now)) return 'limited'
      const count = () => this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM subs').one().n
      if (count() >= MAX_SUBSCRIPTIONS) {
        this.prune(now)
        if (count() >= MAX_SUBSCRIPTIONS) return 'full'
      }
    }
    this.sql.exec(
      `INSERT INTO subs (endpoint, p256dh, auth, tz, remind_min, done_date, sent_date, last_seen, created, fails)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 0)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, tz = excluded.tz,
         remind_min = excluded.remind_min, done_date = COALESCE(excluded.done_date, subs.done_date), last_seen = excluded.last_seen, fails = 0`,
      s.endpoint, s.p256dh, s.auth, s.tz, s.remindMin, s.doneDate, now, now,
    )
    return 'ok'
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
    let removed = this.prune(now)
    // Recently active devices first, so a pile of idle or bogus rows can't push them past SEND_LIMIT.
    const rows = this.sql.exec<{ endpoint: string; p256dh: string; auth: string; tz: string; remind_min: number; done_date: string | null; sent_date: string | null; last_seen: number }>(
      'SELECT endpoint, p256dh, auth, tz, remind_min, done_date, sent_date, last_seen FROM subs ORDER BY last_seen DESC',
    ).toArray()
    const due = rows.flatMap((r) => {
      const n = dueNotification({ tz: r.tz, remindMin: r.remind_min, doneDate: r.done_date, sentDate: r.sent_date, lastSeen: r.last_seen }, now)
      return n ? [{ row: r, ...n }] : []
    }).slice(0, SEND_LIMIT)
    if (!due.length) return { sent: 0, removed, failed: 0 }

    const keys = await this.keys()
    let sent = 0, failed = 0
    /** A failed send: tried again next run, but the device is forgotten after MAX_FAILS in a row. */
    const fail = (endpoint: string) => {
      failed++
      const row = this.sql.exec<{ fails: number }>('UPDATE subs SET fails = fails + 1 WHERE endpoint = ? RETURNING fails', endpoint).toArray()[0]
      if (row && row.fails >= MAX_FAILS) {
        this.sql.exec('DELETE FROM subs WHERE endpoint = ?', endpoint)
        removed++
      }
    }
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
          this.sql.exec('UPDATE subs SET sent_date = ?, fails = 0 WHERE endpoint = ?', date, row.endpoint)
          sent++
        } else {
          // Try again on the next run (while still inside the reminder window).
          fail(row.endpoint)
        }
      } catch {
        fail(row.endpoint)
      }
    }))
    return { sent, removed, failed }
  }
}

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

/** A browser's public key: a valid uncompressed P-256 point (65 bytes, on the curve). */
async function validP256(text: unknown): Promise<boolean> {
  if (!validKey(text, 65)) return false
  try {
    await crypto.subtle.importKey('raw', unb64url(text), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
    return true
  } catch {
    return false
  }
}

/** "HH:MM" → minutes after midnight, or null. */
function reminderMinutes(text: unknown): number | null {
  const m = typeof text === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text) : null
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

const validDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)

export async function handlePush(request: Request, env: Env, path: string): Promise<Response> {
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
    const p256dh = body.p256dh
    if (!validKey(body.auth, 16) || typeof p256dh !== 'string' || !(await validP256(p256dh))) return json({ error: 'Bad keys' }, 400)
    const result = await store.subscribe(
      { endpoint: body.endpoint, p256dh, auth: body.auth, tz: body.tz, remindMin, doneDate },
      ipRateKey(clientIp(request)),
    )
    if (result === 'limited') return json({ error: 'Too many requests' }, 429)
    return result === 'ok' ? json({ ok: true }) : json({ error: 'Full' }, 503)
  }
  if (path === '/api/push/sync') {
    return json({ subscribed: await store.sync(body.endpoint, body.tz, remindMin, doneDate) })
  }
  return json({ error: 'Not found' }, 404)
}

/** The cron handler: sends the notifications that are due. */
export function runScheduled(env: Env, ctx: ExecutionContext): void {
  ctx.waitUntil(env.PUSH.get(env.PUSH.idFromName('main')).tick())
}
