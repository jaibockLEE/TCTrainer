/** Limits and timings shared by the app and the Worker. Plain values only (no DOM or Node imports). */
export const MAX_PUSH_PAGES = 8
export const MAX_PUSH_BYTES = 256 * 1024
export const MAX_PULL_LIMIT = 8
export const CODE_LENGTH = 6
/** A sign-in code is valid this long. */
export const CODE_TTL_MS = 10 * 60 * 1000
export const CODE_TTL_MIN = 10
/** Wrong guesses allowed per code. */
export const CODE_MAX_ATTEMPTS = 5
/** Sessions last this long and slide forward on use. */
export const SESSION_TTL_DAYS = 90
export const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000
export const MAX_EMAIL_LENGTH = 254
/** Name of the header the app must send on every mutating request (CSRF defence). */
export const CSRF_HEADER = 'X-TCT'
export const CSRF_HEADER_VALUE = '1'
/** Bumped when the synced page format changes incompatibly; older clients get 426. */
export const SYNC_SCHEMA = 1
/** The longest text (in characters) the Camera and Handwriting tools send for translation. */
export const TRANSLATE_MAX_CHARS = 300
