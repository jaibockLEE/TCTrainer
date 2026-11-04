// Leaderboard identities: a deterministic friendly nickname + emoji avatar per user, and the validator
// used for custom names (only when ALLOW_CUSTOM_NAMES === '1') and for group names.
import { ADJECTIVES, ANIMALS, AVATARS, fnv1a, isAvatar } from '../../shared'
import { IMPERSONATION_SUBSTRING, IMPERSONATION_WORD, isProfane } from './blocklist'

export { ADJECTIVES, ANIMALS, AVATARS, isAvatar }

/** Avalanche step (murmur3 finaliser): FNV alone leaves similar ids with similar low bits. */
function mix(h: number): number {
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}
const pick = <T,>(list: readonly T[], seed: string): T => list[mix(fnv1a(seed)) % list.length]!

/** 'Quick Panda': the same user id always gives the same nickname. */
export function generateNickname(userId: string): string {
  return `${pick(ADJECTIVES, userId + ':a')} ${pick(ANIMALS, userId + ':n')}`
}

export function generateAvatar(userId: string): string {
  return pick(AVATARS, userId + ':e')
}

// ---------------------------------------------------------------- validation

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '|': 'i' }

/** Lower-case, NFKC, accents removed, leetspeak undone. Letters, digits mapped to letters, and separators remain. */
function fold(s: string): string {
  const base = s.normalize('NFKC').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  return Array.from(base, (c) => LEET[c] ?? c).join('')
}

/** "fuck" -> /f+u+c+k+/: any letter may be stretched ("fuuuck"), but "bob" never matches "boob". */
const stretch = (w: string) => Array.from(w, (c) => c + '+').join('')
const subRe = (list: readonly string[]) => list.map((w) => new RegExp(stretch(w), 'u'))
const wordRe = (list: readonly string[]) => list.map((w) => new RegExp('^' + stretch(w) + '$', 'u'))



const IMP_SUB = subRe(IMPERSONATION_SUBSTRING)
const IMP_WRD = wordRe(IMPERSONATION_WORD)

/** What the matcher sees: whole-word tokens and the same text with every separator removed ("a s s" -> "ass"). */
function views(s: string): { tokens: string[]; joined: string } {
  const f = fold(s)
  return { tokens: f.split(/[^\p{L}]+/u).filter(Boolean), joined: f.replace(/[^\p{L}]+/gu, '') }
}

const hits = (subs: RegExp[], words: RegExp[], s: string) => {
  const { tokens, joined } = views(s)
  return subs.some((r) => r.test(joined)) || words.some((r) => r.test(joined) || tokens.some((t) => r.test(t)))
}

/** True when the shared profanity checker (English, pinyin and other romanisations, homophones, Chinese characters) blocks the text. */
export const isBlocked = (s: string): boolean => isProfane(s)

/** True when the text looks like staff ("Admin", "Mod", "T e a c h e r"). */
export const isImpersonation = (s: string): boolean => hits(IMP_SUB, IMP_WRD, s)

export type NameResult = { ok: true; value: string } | { ok: false; reason: 'length' | 'characters' | 'blocked' | 'reserved' }

export interface NameOptions {
  min?: number
  max?: number
  /** Reject names that look like staff. On for nicknames, off for group names. */
  guardImpersonation?: boolean
}

/**
 * Validates a custom nickname or group name: NFKC-normalised, whitespace collapsed, 2-20 characters (counted as code
 * points) of letters, digits, marks and single spaces (CJK letters are letters), not on the blocklist, not impersonating staff.
 */
export function validateName(raw: unknown, opts: NameOptions = {}): NameResult {
  const { min = 2, max = 20, guardImpersonation = true } = opts
  if (typeof raw !== 'string' || raw.length > 200) return { ok: false, reason: 'length' }
  const value = raw.normalize('NFKC').replace(/\s+/gu, ' ').trim()
  const len = Array.from(value).length
  if (len < min || len > max) return { ok: false, reason: 'length' }
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ]*$/u.test(value)) return { ok: false, reason: 'characters' }
  if (isBlocked(value)) return { ok: false, reason: 'blocked' }
  if (guardImpersonation && isImpersonation(value)) return { ok: false, reason: 'reserved' }
  return { ok: true, value }
}

/** Group names: letters, digits and spaces, up to 30 characters, blocklist applied, staff words allowed ("Teacher Li's class"). */
export const validateGroupName = (raw: unknown): NameResult => validateName(raw, { max: 30, guardImpersonation: false })

/** Longest note a would-be teacher can send with a request (code points). */
export const MAX_NOTE = 300
export type NoteResult = { ok: true; value: string } | { ok: false; reason: 'length' | 'characters' | 'blocked' }

/**
 * Validates the optional note on a teacher-access request: NFKC-normalised, whitespace collapsed, at most 300 code
 * points of letters, digits, marks, spaces and plain punctuation (no control characters, no angle brackets), and not on
 * the blocklist. An empty note is fine (value ''). The note is only ever shown as text, to the owner.
 */
export function validateNote(raw: unknown): NoteResult {
  if (raw === undefined || raw === null) return { ok: true, value: '' }
  if (typeof raw !== 'string' || raw.length > 4 * MAX_NOTE) return { ok: false, reason: 'length' }
  const value = raw.normalize('NFKC').replace(/\s+/gu, ' ').trim()
  if (Array.from(value).length > MAX_NOTE) return { ok: false, reason: 'length' }
  if (!/^[\p{L}\p{M}\p{N} .,;:!?'"()\-’“”/&@%+#*_]*$/u.test(value)) return { ok: false, reason: 'characters' }
  if (value && isBlocked(value)) return { ok: false, reason: 'blocked' }
  return { ok: true, value }
}

export const customNamesAllowed = (env: { ALLOW_CUSTOM_NAMES?: string }) => env.ALLOW_CUSTOM_NAMES === '1'
