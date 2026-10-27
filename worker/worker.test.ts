import { createECDH, createPublicKey, randomBytes, verify } from 'node:crypto'
// The reference aes128gcm implementation used by the web-push libraries.
import ece from 'http_ece'
import { describe, expect, it } from 'vitest'
import { dueNotification, isTimeZone, localTime, type SubState } from './schedule'
import { b64url, encryptPayload, generateVapidKeys, unb64url, vapidAuthorization } from './webpush'

/** A browser-side subscription: its key pair and auth secret, like PushManager makes. */
function browserSubscription() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = randomBytes(16)
  return { ecdh, auth, sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: b64url(ecdh.getPublicKey()), auth: b64url(auth) } }
}

describe('web push encryption (RFC 8291)', () => {
  it('produces messages the reference implementation decrypts', async () => {
    const { ecdh, auth, sub } = browserSubscription()
    const payload = JSON.stringify({ type: 'daily', date: '2026-10-14', note: '你好 ✓' })
    const body = await encryptPayload(sub, payload)
    const plain = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: ecdh, authSecret: auth })
    expect(plain.toString('utf8')).toBe(payload)
  })

  it('uses a fresh key and salt for every message', async () => {
    const { sub } = browserSubscription()
    const [a, b] = await Promise.all([encryptPayload(sub, 'x'), encryptPayload(sub, 'x')])
    expect(b64url(a.slice(0, 86))).not.toBe(b64url(b.slice(0, 86)))
  })

  it('refuses malformed subscription keys', async () => {
    await expect(encryptPayload({ endpoint: 'https://x.googleapis.com/', p256dh: b64url(new Uint8Array(10)), auth: b64url(new Uint8Array(16)) }, 'x')).rejects.toThrow()
  })
})

describe('VAPID (RFC 8292)', () => {
  it('signs a token the push service can verify with the public key', async () => {
    const keys = await generateVapidKeys()
    expect(unb64url(keys.publicKey)).toHaveLength(65)
    const now = Date.UTC(2026, 9, 14, 12)
    const header = await vapidAuthorization('https://web.push.apple.com/abc/def', keys, 'https://tctrainer.jaibock.workers.dev', now)
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!
    expect(m[4]).toBe(keys.publicKey)
    const claims = JSON.parse(Buffer.from(unb64url(m[2])).toString())
    expect(claims).toEqual({ aud: 'https://web.push.apple.com', exp: now / 1000 + 12 * 3600, sub: 'https://tctrainer.jaibock.workers.dev' })
    const publicKey = createPublicKey({ key: { ...keys.privateJwk, d: undefined }, format: 'jwk' })
    const ok = verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(unb64url(m[3])))
    expect(ok).toBe(true)
  })
})

describe('notification schedule', () => {
  // Wednesday 14 October 2026 and Sunday 18 October 2026, noon in New York (UTC-4).
  const wed = (h: number, m = 0) => Date.UTC(2026, 9, 14, h + 4, m)
  const sun = (h: number, m = 0) => Date.UTC(2026, 9, 18, h + 4, m)
  const base: SubState = { tz: 'America/New_York', remindMin: 12 * 60, doneDate: null, sentDate: null, lastSeen: wed(9) }

  it('reads local time in the student\'s time zone', () => {
    expect(localTime('America/New_York', wed(12, 30))).toEqual({ date: '2026-10-14', minutes: 750, weekday: 3 })
    expect(localTime('Asia/Taipei', wed(12, 30))).toEqual({ date: '2026-10-15', minutes: 30, weekday: 4 })
  })

  it('sends the daily notification at the reminder time', () => {
    expect(dueNotification(base, wed(11, 55))).toBeNull()
    expect(dueNotification(base, wed(12, 0))).toEqual({ kind: 'daily', date: '2026-10-14' })
  })

  it('still sends it when today\'s goal is done (the device writes a well-done message)', () => {
    expect(dueNotification({ ...base, doneDate: '2026-10-14' }, wed(12, 0))).toEqual({ kind: 'daily', date: '2026-10-14' })
  })

  it('sends at most one a day', () => {
    expect(dueNotification({ ...base, sentDate: '2026-10-14' }, wed(13))).toBeNull()
  })

  it('only sends within three hours of the reminder time', () => {
    expect(dueNotification(base, wed(14, 59))).not.toBeNull()
    expect(dueNotification(base, wed(15, 0))).toBeNull()
  })

  it('sends the weekly summary on Sunday instead, even if today is done', () => {
    const s = { ...base, lastSeen: sun(9), doneDate: '2026-10-18' }
    expect(dueNotification(s, sun(12, 5))).toEqual({ kind: 'weekly', date: '2026-10-18' })
  })

  it('goes quiet after a week without opening the app', () => {
    expect(dueNotification({ ...base, lastSeen: wed(12) - 8 * 86_400_000 }, wed(12))).toBeNull()
  })

  it('checks time zones', () => {
    expect(isTimeZone('Asia/Taipei')).toBe(true)
    expect(isTimeZone('Not/AZone')).toBe(false)
    expect(isTimeZone(42)).toBe(false)
  })
})
