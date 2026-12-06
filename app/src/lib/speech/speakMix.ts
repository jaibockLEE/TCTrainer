// Which kind of speaking question a card or a line becomes (owner, 2026-12: more speaking types, visible in Practice ->
// Speaking AND in lessons). PURE apart from the localhost-only test hook.
//
// Practice -> Speaking, a word card (practiceWordMode): by a stable hash of the card (its id and how often it was
// reviewed, so the same word changes kind from one session to the next but never mid-question), roughly
//   40 %  'round'  - the "Say it in Chinese" round (English shown; only with speech recognition, and only when enough
//                    round cards are near the head of the queue; otherwise the card is asked on its own as below),
//   30 %  'say'    - "Say this word out loud" (hanzi shown, components/exercises/Speak.tsx),
//   30 %  'repeat' - "Repeat after me" for the word (its audio plays, one blank per character; components/exercises/SpeakRepeat.tsx).
// Without recognition the round's share is split between 'say' and 'repeat'.
//
// A practice sentence (practiceSentenceMode): a third each of 'repeat' ("Repeat after me": heard, hidden as blanks),
// 'classic' (hanzi + pinyin + English, the line plays) and 'read' ("Read this sentence aloud": hanzi only, pinyin behind a
// free "Show pinyin", the learner may play it first).
//
// A lesson's speak-line slots (speakVariants, in plan order): the first is always classic (the line has just been worked
// with), the last one or two are "Repeat after me" (sentence), and the ones between cycle Read aloud, Repeat after me
// for a new word, classic. The "Say it in Chinese" round is placed apart (lib/lesson/generate.ts).

export type WordMode = 'round' | 'say' | 'repeat'
export type SentenceMode = 'repeat' | 'classic' | 'read'
export type SpeakVariant = 'classic' | 'read' | 'word' | 'repeat'

/** FNV-1a, 32 bits: a small stable hash (the same string always gives the same number). */
export function speakHash(key: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** The kind of question for a practice speaking card. `round`: the round can run (speech recognition available). */
export function practiceWordMode(key: string, { round }: { round: boolean }): WordMode {
  const forced = forcedModes().word
  if (forced) return forced === 'round' && !round ? 'say' : forced
  const h = speakHash(key)
  const b = h % 100
  if (b < 40) return round ? 'round' : (h >>> 8) % 2 === 0 ? 'say' : 'repeat'
  return b < 70 ? 'say' : 'repeat'
}

/** The kind of question for a practice sentence. */
export function practiceSentenceMode(key: string): SentenceMode {
  const forced = forcedModes().sentence
  if (forced) return forced
  return (['repeat', 'classic', 'read'] as const)[speakHash(key) % 3]
}

/** "Repeat after me" sentences among `n` lesson speak-lines: the last 2 of 5+, the last of 2-4, none of 1. */
export function hiddenSpeakCount(n: number): number {
  return n >= 5 ? 2 : n >= 2 ? 1 : 0
}

/**
 * The variant of each of a lesson's `n` speak-line slots, in plan order: classic first, "Repeat after me" last
 * (hiddenSpeakCount), and between them Read aloud, a new word's Repeat after me, classic, in turn.
 */
export function speakVariants(n: number): SpeakVariant[] {
  if (n <= 0) return []
  const out: SpeakVariant[] = Array.from({ length: n }, () => 'classic')
  const hidden = hiddenSpeakCount(n)
  for (let i = n - hidden; i < n; i++) out[i] = 'repeat'
  const middle: SpeakVariant[] = ['read', 'word', 'classic']
  for (let i = 1, k = 0; i < n - hidden; i++, k++) out[i] = middle[k % middle.length]
  return out
}

// ---- Test hook (e2e): window.__TCT_SPEAK_MODE__ = { word?: WordMode, sentence?: SentenceMode }, honoured on local hosts only.
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']
type TestWindow = { __TCT_SPEAK_MODE__?: { word?: WordMode; sentence?: SentenceMode } }
function forcedModes(): { word?: WordMode; sentence?: SentenceMode } {
  try {
    if (typeof window === 'undefined' || !LOCAL_HOSTS.includes(window.location.hostname)) return {}
    return (window as unknown as TestWindow).__TCT_SPEAK_MODE__ ?? {}
  } catch { return {} }
}
