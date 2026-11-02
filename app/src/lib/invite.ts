// Group invite links: `<origin>/#join=<CODE>`. The code lives in the URL fragment, which browsers never send to the
// server (so it is not in server logs or Referer headers). It is read once on load, kept as a "pending invite" so it
// survives the sign-in flow, and removed from the address bar straight away so it is not shared or kept in history.
// Nothing here talks to the network or logs the code.
import { useSyncExternalStore } from 'react'

export const INVITE_KEY = 'tctrainer.invite'
/** A pending invite is forgotten after a week. */
export const INVITE_MAX_AGE_MS = 7 * 86_400_000
/** Same alphabet and length as the Worker's group codes (worker/routes/board.ts). */
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/

/** The code in canonical form (upper case, spaces and dashes dropped), or null when it is not a possible code. */
export function validInviteCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40) return null
  const c = raw.toUpperCase().replace(/[\s-]/g, '')
  return CODE_RE.test(c) ? c : null
}

/** What the fragment says about an invite: absent, present but unusable, or a valid code. */
export type HashInvite = { kind: 'none' } | { kind: 'garbage' } | { kind: 'code'; code: string }

/** Reads `#join=CODE` (alone or among other `&` parameters). Anything else in the fragment is not ours. */
export function parseInviteHash(hash: string): HashInvite {
  const body = hash.startsWith('#') ? hash.slice(1) : hash
  if (!body) return { kind: 'none' }
  let value: string | null = null
  for (const part of body.split('&')) {
    const eq = part.indexOf('=')
    if (eq < 0 || part.slice(0, eq) !== 'join') continue
    try { value = decodeURIComponent(part.slice(eq + 1).replace(/\+/g, ' ')) } catch { value = '' }
  }
  if (value === null) return { kind: 'none' }
  const code = validInviteCode(value)
  return code ? { kind: 'code', code } : { kind: 'garbage' }
}

/** The link an admin shares. Always built from where the app is served, never a fixed host. */
export function inviteLink(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, '')}/#join=${code}`
}

// ---- storage (localStorage, then sessionStorage, then memory: every access may throw) ---------------------------

interface Stored { code: string; at: number }
let memory: Stored | null = null
const listeners = new Set<() => void>()
const notify = () => { for (const l of listeners) l() }

function parseStored(raw: string | null, now: number): Stored | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Partial<Stored> | null
    const code = validInviteCode(o?.code)
    if (!code || typeof o?.at !== 'number' || now - o.at > INVITE_MAX_AGE_MS || o.at > now + 60_000) return null
    return { code, at: o.at }
  } catch { return null }
}

function read(now: number): Stored | null {
  for (const get of [() => localStorage.getItem(INVITE_KEY), () => sessionStorage.getItem(INVITE_KEY)]) {
    try { const s = parseStored(get(), now); if (s) return s } catch { /* storage unavailable: try the next */ }
  }
  return parseStored(memory ? JSON.stringify(memory) : null, now)
}

/** The code waiting to be used, or null. */
export function readPendingInvite(now = Date.now()): string | null {
  return read(now)?.code ?? null
}

export function savePendingInvite(code: string, now = Date.now()): void {
  const c = validInviteCode(code)
  if (!c) return
  memory = { code: c, at: now }
  const v = JSON.stringify(memory)
  try { localStorage.setItem(INVITE_KEY, v) } catch { /* private mode: sessionStorage or memory below */ }
  try { sessionStorage.setItem(INVITE_KEY, v) } catch { /* memory only */ }
  snapshot = c
  notify()
}

/** After joining, dismissing, or a code that did not work. */
export function clearPendingInvite(): void {
  memory = null
  try { localStorage.removeItem(INVITE_KEY) } catch { /* ignore */ }
  try { sessionStorage.removeItem(INVITE_KEY) } catch { /* ignore */ }
  snapshot = null
  notify()
}

/**
 * Looks at the address bar once (and again if the fragment changes while the app is open). A fragment that carries
 * `join=` is always removed from the address bar, valid or not; a valid code becomes the pending invite.
 */
export function captureInvite(loc: Location = window.location, hist: History = window.history, now = Date.now()): HashInvite {
  const found = parseInviteHash(loc.hash)
  if (found.kind === 'none') return found
  try { hist.replaceState(hist.state, '', loc.pathname + loc.search) } catch { /* ignore */ }
  if (found.kind === 'code') savePendingInvite(found.code, now)
  return found
}

/** Call once at startup (main.tsx), before the app renders. */
export function startInvites(): void {
  captureInvite()
  window.addEventListener('hashchange', () => { captureInvite() })
}

// ---- React ----------------------------------------------------------------------------------------------------

let snapshot: string | null | undefined
const getSnapshot = (): string | null => {
  if (snapshot === undefined) snapshot = readPendingInvite()
  return snapshot
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

/** The pending invite code, or null. Updates when one is captured, used or dismissed. */
export function usePendingInvite(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}

export function resetInviteForTests(): void {
  memory = null
  snapshot = undefined
  listeners.clear()
}
