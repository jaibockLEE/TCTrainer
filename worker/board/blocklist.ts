// Blocklist for leaderboard nicknames and group names.
//
// The profanity checker itself (English, pinyin and other romanisations of Mandarin / Hokkien / Cantonese,
// cross-language homophones and Chinese characters) is shared with the app: engine in shared/profanity.ts,
// word lists in shared/profanity-terms.ts (read the README comment at the top of that file before adding terms).
// Custom nicknames are OFF by default (ALLOW_CUSTOM_NAMES); group names (admins only) always pass through it.
//
// This file keeps what is specific to the leaderboard: words nobody but the owner or a teacher should look like.
// Entries are lower-case letters only; names.ts normalises both sides the same way (leetspeak, spacing, accents).
export { findProfanity, isProfane } from '../../shared/profanity'

/** Staff-like words: blocked even inside a longer string or when spaced out. Checked for nicknames, not group names. */
export const IMPERSONATION_SUBSTRING: readonly string[] = ['admin', 'moderator', 'teacher', 'tctrainer', 'official']
/** Staff-like words: blocked only as whole words. */
export const IMPERSONATION_WORD: readonly string[] = ['mod', 'mods', 'staff', 'owner', 'support', 'system', 'root', 'tutor', 'instructor']
