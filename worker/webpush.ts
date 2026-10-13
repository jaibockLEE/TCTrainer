// Web Push sending with the Web Crypto API only (works in Cloudflare Workers):
// payload encryption per RFC 8291 (aes128gcm, which every current browser's
// push service accepts, including Apple's) and VAPID per RFC 8292.

export interface Subscription {
  endpoint: string
  /** Base64url: the browser's P-256 public key (65 bytes) and auth secret (16 bytes). */
  p256dh: string
  auth: string
}

export interface VapidKeys {
  /** Private key as a JWK (with x, y and d). */
  privateJwk: JsonWebKey
  /** Public key, base64url of the 65-byte uncompressed point (the app's applicationServerKey). */
  publicKey: string
}

const encoder = new TextEncoder()
const utf8 = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(encoder.encode(text))

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function unb64url(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8))
}

/** A new VAPID key pair, generated once and kept by the server. */
export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey) as JsonWebKey
  const publicKey = b64url(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer)
  return { privateJwk, publicKey }
}

/** The RFC 8291 message body: header (salt, record size, sender key) and the encrypted payload. */
export async function encryptPayload(sub: Subscription, payload: string, salt = crypto.getRandomValues(new Uint8Array(16))): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = unb64url(sub.p256dh)
  const authSecret = unb64url(sub.auth)
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('Bad subscription keys')

  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey) as ArrayBuffer)
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  // The other side's key goes in `public` (the Workers type calls it `$public`).
  const ecdh = { name: 'ECDH', public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm
  const shared = new Uint8Array(await crypto.subtle.deriveBits(ecdh, local.privateKey, 256))

  const ikm = await hkdf(authSecret, shared, concat(utf8('WebPush: info\0'), uaPublic, asPublic), 32)
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12)

  // One record: the payload, then the 0x02 "last record" delimiter.
  const plain = concat(utf8(payload), new Uint8Array([2]))
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain))

  const recordSize = 4096
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length)
  header.set(salt, 0)
  new DataView(header.buffer).setUint32(16, recordSize)
  header[20] = asPublic.length
  header.set(asPublic, 21)
  return concat(header, cipher)
}

/** The VAPID Authorization header value for a push service. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now = Date.now()): Promise<string> {
  const header = b64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  // Valid for 12 hours (the limit is 24).
  const claims = b64url(utf8(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })))
  const signingKey = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, utf8(`${header}.${claims}`))
  return `vapid t=${header}.${claims}.${b64url(signature)}, k=${keys.publicKey}`
}

export interface PushOptions {
  /** Seconds the push service keeps an undelivered message. */
  ttl: number
  /** A newer message with the same topic replaces an undelivered older one. */
  topic?: string
  urgency?: 'very-low' | 'low' | 'normal' | 'high'
}

/** Sends one push message. Returns the push service's HTTP status. */
export async function sendPush(sub: Subscription, payload: string, keys: VapidKeys, subject: string, options: PushOptions): Promise<number> {
  const body = await encryptPayload(sub, payload)
  const headers: Record<string, string> = {
    Authorization: await vapidAuthorization(sub.endpoint, keys, subject),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(options.ttl),
    Urgency: options.urgency ?? 'normal',
  }
  if (options.topic) headers.Topic = options.topic
  const response = await fetch(sub.endpoint, { method: 'POST', headers, body })
  return response.status
}
