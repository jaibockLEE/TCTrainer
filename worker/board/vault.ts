// Encrypts a group's join code at rest so an admin can re-reveal the invite link. AES-GCM (random 96-bit IV per
// encryption), key = HKDF-SHA256(AUTH_SECRET, info "group-code/v1"), and the group id is bound in as additional
// authenticated data, so a ciphertext copied onto another group (or tampered with) fails to decrypt.
// Stored as "v1.<iv>.<ciphertext+tag>" (base64url). The version prefix leaves room to change algorithm or key later.
// Nothing here logs; a missing/short AUTH_SECRET throws AuthConfigError (callers treat that as "no encrypted copy").
import { base64url, requireAuthSecret } from '../auth/crypto'
import type { Env } from '../env'

const enc = new TextEncoder()
const dec = new TextDecoder()
const VERSION = 'v1'

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}

async function key(env: Pick<Env, 'AUTH_SECRET'>): Promise<CryptoKey> {
  const secret = requireAuthSecret(env)
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('tctrainer'), info: enc.encode(`group-code/${VERSION}`) },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
}

export async function encryptCode(env: Pick<Env, 'AUTH_SECRET'>, groupId: string, code: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(groupId) }, await key(env), enc.encode(code))
  return `${VERSION}.${base64url(iv)}.${base64url(new Uint8Array(ct))}`
}

/** The plain code, or null when the value is missing, malformed, of an unknown version, tampered with, or the secret changed. */
export async function decryptCode(env: Pick<Env, 'AUTH_SECRET'>, groupId: string, stored: string | null): Promise<string | null> {
  if (!stored) return null
  const parts = stored.split('.')
  if (parts.length !== 3 || parts[0] !== VERSION) return null
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64url(parts[1]!), additionalData: enc.encode(groupId) }, await key(env), fromB64url(parts[2]!),
    )
    return dec.decode(pt)
  } catch {
    return null
  }
}
