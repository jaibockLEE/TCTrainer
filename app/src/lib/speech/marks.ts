// The one mark under each character of a judged speaking attempt (owner, 2026-12): it combines what the recogniser
// made of the character (lib/speechMatch.ts status) with the tone call for its syllable (./adapt.ts toneCalls), so the
// characters and the tone chips under the pitch chart tell the same story. Pure: no DOM.
//
//   good  (green ✓)  heard, and the tone right (or not judged at all: a neutral tone, or no pitch analysis for the attempt)
//   close (amber ≈)  a sound-alike, an English stand-in ("Zero" for 雞肉), or heard with a tone tip / a tone just missed,
//                    or heard but its pitch could not be measured (owner, 2026-12: "Perfect!" needs every tone confirmed)
//   bad   (red ✗)    not heard, or a sound-alike whose tone was clearly wrong (a homophone with another tone)
//
// The shapes (✓ ≈ ✗) and the underline styles differ too, so colour is never the only signal.
import type { SpeechMatch } from '../speechMatch'
import type { ToneVerdict } from './score'

export type CharMark = 'good' | 'close' | 'bad'
/** Why a character got its mark (what a screen reader hears for it). */
export type MarkReason = 'right' | 'sound-alike' | 'latin' | 'tone-tip' | 'tone-close' | 'tone-unclear' | 'missed' | 'tone-wrong'
export interface MarkResult { mark: CharMark; reason: MarkReason }

export interface MarkInput {
  /** The character check's status. */
  status: 'heard' | 'sound-alike' | 'missed'
  /** Only "heard" through an English word the recogniser wrote in its place. */
  latin?: boolean
  /** The tone call for the character's syllable (toneCalls verdict); undefined = no tone check. */
  tone?: ToneVerdict
  /** The pitch check disagreed but was overruled (toneCalls hint): shown as a tip. */
  hint?: boolean
  /**
   * The pitch analysis ran but could not measure this syllable's tone (the grey "·" chip): a heard character is amber
   * then, not green. Never set for a neutral tone or when no pitch analysis ran for the attempt (words only: green).
   */
  unclear?: boolean
}

/** The mark for one character (see the header). */
export function charMark({ status, latin = false, tone, hint = false, unclear = false }: MarkInput): MarkResult {
  if (status === 'missed') return { mark: 'bad', reason: 'missed' }
  if (latin) return { mark: 'close', reason: 'latin' }
  if (status === 'sound-alike') return tone === 'wrong' ? { mark: 'bad', reason: 'tone-wrong' } : { mark: 'close', reason: 'sound-alike' }
  // Heard: the recogniser wrote the character itself, so the tone is never shown as clearly wrong (at most a tip).
  if (hint) return { mark: 'close', reason: 'tone-tip' }
  if (tone === 'close' || tone === 'wrong') return { mark: 'close', reason: 'tone-close' }
  if (unclear && (tone === undefined || tone === 'unchecked')) return { mark: 'close', reason: 'tone-unclear' }
  return { mark: 'good', reason: 'right' }
}

/** Per scored character, the syllables paired with it (adapt.ts syllablesFromChars' pairing, inverted). */
function pairing(nChars: number, nSyl: number): number[][] {
  const ofChar = Array.from({ length: nChars }, () => [] as number[])
  for (let i = 0; i < nSyl && nChars > 0; i++) {
    const at = nChars === nSyl ? i : Math.min(nChars - 1, Math.floor((i * nChars) / nSyl))
    ofChar[at].push(i)
  }
  return ofChar
}

const RANK: Record<CharMark, number> = { good: 0, close: 1, bad: 2 }

/**
 * The mark of every character of `words.chars` (null for punctuation), from the tone call of the syllable(s) each pairs
 * with. A character paired with several syllables takes the worst of them; one with none (more characters than
 * syllables) is judged on the word check alone. `tones` may be empty (no pitch check): then only the word check counts. A call marked `unclear` (the
 * pitch analysis ran but found no clear pitch for that syllable) makes a heard character amber.
 */
export function charMarks(words: SpeechMatch, tones: readonly { verdict: ToneVerdict; hint: boolean; unclear?: boolean }[]): (MarkResult | null)[] {
  const latin = new Set((words.latin ?? []).flatMap((n) => n.chars))
  const scoredIdx = words.chars.map((c, i) => (c.status !== null ? i : -1)).filter((i) => i >= 0)
  const syl = pairing(scoredIdx.length, tones.length)
  const out: (MarkResult | null)[] = words.chars.map(() => null)
  scoredIdx.forEach((ci, k) => {
    const status = words.chars[ci].status!
    const calls = syl[k]
    const results = calls.length
      ? calls.map((i) => charMark({ status, latin: latin.has(ci), tone: tones[i].verdict, hint: tones[i].hint, unclear: tones[i].unclear }))
      : [charMark({ status, latin: latin.has(ci) })]
    out[ci] = results.reduce((a, b) => (RANK[b.mark] > RANK[a.mark] ? b : a))
  })
  return out
}

/** Every character green (nothing amber or red). An empty list is not "all good". */
export const allGood = (marks: readonly (MarkResult | null)[]): boolean => {
  const scored = marks.filter((m): m is MarkResult => m !== null)
  return scored.length > 0 && scored.every((m) => m.mark === 'good')
}
