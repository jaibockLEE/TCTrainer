// WebCrypto helpers for sign-in codes, tokens and hashing. No external dependencies.
import type { Env } from '../env'

/** Thrown when AUTH_SECRET is missing or too short: a deployment problem, so auth fails closed. */
export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthConfigError'
  }
}

export const MIN_SECRET_LENGTH = 32
const enc = new TextEncoder()

export function requireAuthSecret(env: Pick<Env, 'AUTH_SECRET'>): string {
  const s = env.AUTH_SECRET
  if (!s || s.length < MIN_SECRET_LENGTH) {
    throw new AuthConfigError(`AUTH_SECRET must be set (a secret of at least ${MIN_SECRET_LENGTH} characters).`)
  }
  return s
}

const toHex = (buf: ArrayBuffer | Uint8Array) =>
  Array.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')

export function base64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A uniformly random 6-digit code ("000000".."999999"), by rejection sampling (no modulo bias). */
export function randomCode(length = 6): string {
  const range = 10 ** length
  const limit = Math.floor(0x1_0000_0000 / range) * range
  const buf = new Uint32Array(1)
  for (;;) {
    crypto.getRandomValues(buf)
    if (buf[0]! < limit) return String(buf[0]! % range).padStart(length, '0')
  }
}

/** 32 random bytes as base64url (43 characters). */
export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)))
}

/** HMAC-SHA256 (hex) of `message`, keyed by AUTH_SECRET followed by `extraKey`. Throws AuthConfigError without a good secret. */
export async function hmacHex(env: Pick<Env, 'AUTH_SECRET'>, message: string, extraKey = ''): Promise<string> {
  const secret = requireAuthSecret(env)
  const key = await crypto.subtle.importKey('raw', enc.encode(secret + extraKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)))
}

/** Constant-time string comparison (the length is not secret). */
export function timingSafeEqual(a: string, b: string): boolean {
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  const n = Math.max(x.length, y.length)
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}
