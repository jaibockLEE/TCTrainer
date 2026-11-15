// User feedback (POST /api/feedback): the categories, limits and the text cleaning the app and the Worker share, so the
// character count the learner sees is exactly what the server measures. The Worker re-validates everything; the app only
// uses this for the live count and to avoid sending what would be refused.

export const FEEDBACK_CATEGORIES = ['bug', 'idea', 'content', 'other'] as const
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]
export const FEEDBACK_MIN_CHARS = 10
export const FEEDBACK_MAX_CHARS = 2000
/** Request bodies larger than this (bytes) are refused before parsing. 2000 CJK characters are ~6 KB of UTF-8. */
export const FEEDBACK_MAX_BODY_BYTES = 8192

export interface FeedbackRequest {
  category: FeedbackCategory
  message: string
  /** The build id the app shows in About (e.g. "2026-11-15 09:30"). Optional. */
  appVersion?: string
  /** The interface language (navigator.language, e.g. "en-GB"). Optional. */
  lang?: string
  /** Honeypot: a hidden field people never fill. A filled one is answered 200 and nothing is stored. */
  website?: string
}

export const isFeedbackCategory = (v: unknown): v is FeedbackCategory => typeof v === 'string' && (FEEDBACK_CATEGORIES as readonly string[]).includes(v)

/** Build ids and similar short version strings: letters, digits, space and . : _ - (at most 32). */
export const APP_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z .:_-]{0,31}$/
/** A BCP 47-like language tag such as "en", "zh-Hant-TW" (at most 35 characters). */
export const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,4}$/
export const validAppVersion = (v: unknown): v is string => typeof v === 'string' && APP_VERSION_RE.test(v)
export const validLang = (v: unknown): v is string => typeof v === 'string' && v.length <= 35 && LANG_RE.test(v)

// Character classes are built from code points so this file stays plain ASCII.
const hex = (n: number) => '\\u' + n.toString(16).padStart(4, '0')
const charClass = (ranges: [number, number][]) => '[' + ranges.map(([a, b]) => (a === b ? hex(a) : hex(a) + '-' + hex(b))).join('') + ']'
/**
 * C0/C1 control characters except tab and newline, plus invisible formatting that can disguise text: LRM/RLM, bidi
 * embeddings/overrides/isolates ("Trojan source"), the word joiner family and the byte order mark.
 */
const STRIP = new RegExp(
  charClass([[0x00, 0x08], [0x0b, 0x1f], [0x7f, 0x9f], [0x200e, 0x200f], [0x202a, 0x202e], [0x2060, 0x2064], [0x2066, 0x2069], [0xfeff, 0xfeff]]),
  'g',
)
/** CRLF, a lone CR, and the Unicode line and paragraph separators (U+2028, U+2029). */
const LINE_BREAK = new RegExp('\\r\\n?|' + charClass([[0x2028, 0x2029]]), 'g')

/**
 * The stored form of a message: NFKC-normalised, line breaks as \n, control and bidi characters removed (tab and
 * newline kept), trailing spaces on each line removed, at most one blank line in a row, and trimmed. Non-strings give ''.
 */
export function cleanFeedback(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .normalize('NFKC')
    .replace(LINE_BREAK, '\n')
    .replace(STRIP, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The message's length as the limits count it (UTF-16 code units, the same unit as a textarea's maxLength). */
export const feedbackLength = (cleaned: string): number => cleaned.length

export type FeedbackCheck = { ok: true; message: string } | { ok: false; reason: 'short' | 'long' }

export function checkFeedbackMessage(raw: unknown): FeedbackCheck {
  const message = cleanFeedback(raw)
  const n = feedbackLength(message)
  if (n < FEEDBACK_MIN_CHARS) return { ok: false, reason: 'short' }
  if (n > FEEDBACK_MAX_CHARS) return { ok: false, reason: 'long' }
  return { ok: true, message }
}

const ALLOWED_KEYS = new Set(['category', 'message', 'appVersion', 'lang', 'website'])

/**
 * Strict validation of a parsed request body: a plain object with only the allowed keys, a known category, a message of
 * 10 to 2000 characters after cleaning, an optional valid appVersion and lang, and an optional string honeypot. Returns
 * the cleaned request, or null for anything else.
 */
export function parseFeedback(body: unknown): FeedbackRequest | null {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype) return null
  const b = body as Record<string, unknown>
  for (const k of Object.keys(b)) if (!ALLOWED_KEYS.has(k)) return null
  if (!isFeedbackCategory(b.category)) return null
  if (typeof b.message !== 'string') return null
  const m = checkFeedbackMessage(b.message)
  if (!m.ok) return null
  if (b.appVersion !== undefined && !validAppVersion(b.appVersion)) return null
  if (b.lang !== undefined && !validLang(b.lang)) return null
  if (b.website !== undefined && (typeof b.website !== 'string' || b.website.length > 200)) return null
  const out: FeedbackRequest = { category: b.category, message: m.message }
  if (b.appVersion !== undefined) out.appVersion = b.appVersion as string
  if (b.lang !== undefined) out.lang = b.lang as string
  if (typeof b.website === 'string' && b.website.trim()) out.website = b.website
  return out
}
