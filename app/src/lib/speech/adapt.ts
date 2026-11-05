// Turns what the speaking screens already have (the character check from lib/speechMatch.ts and the
// tone check from lib/tones) into the plain input of the score calculator (./score.ts). This is the
// ONE place that knows today's engines; a Whisper-style engine replaces `syllablesFromChars` with a
// function that fills `heard` / `wordConfidence` from its own output and nothing else changes.
// Pure: no DOM.
import type { SpeechMatch } from '../speechMatch'
import type { ExpectedSyllable, SyllableResult } from '../tones/classify'
import { computeSpeechScore, type SpeechScore, type SyllableInput, type ToneVerdict } from './score'

/** A tone miss within this much of being accepted (see SyllableResult.over) counts as 'close'. Tunable. */
export const CLOSE_TONE_OVER = 1

/** The tone check's verdict for one syllable: right, close (just missed), wrong, or unchecked. */
export function toneVerdictOf(s: Pick<SyllableResult, 'correct' | 'over'> | undefined | null): ToneVerdict {
  if (!s || s.correct === null) return 'unchecked'
  if (s.correct) return 'right'
  return s.over !== undefined && s.over <= CLOSE_TONE_OVER ? 'close' : 'wrong'
}

/**
 * Per-syllable `heard` from the character check. A character that was heard, or that sounds the same
 * (speechMatch 'sound-alike' = same toneless pinyin after the Taiwan mergers, i.e. a homophone the
 * recogniser picked), means the syllable's sound was said: heard = the target syllable. A missed
 * character is heard = null. Characters and syllables normally pair one to one; when they do not
 * (digits, 兒-endings) syllable i takes the status of the character at the same relative position.
 */
export function syllablesFromChars(targets: readonly string[], words: SpeechMatch | null): (string | null | undefined)[] {
  if (!words) return targets.map(() => undefined)
  const scored = words.chars.filter((c) => c.status !== null)
  if (!scored.length) return targets.map(() => undefined)
  return targets.map((target, i) => {
    const at = scored.length === targets.length ? i : Math.min(scored.length - 1, Math.floor((i * scored.length) / targets.length))
    return scored[at].status === 'missed' ? null : target
  })
}

/** Builds the calculator input from the expected syllables, the (optional) character check and the (optional) tone analysis. */
export function speechScoreFor(
  expected: readonly ExpectedSyllable[],
  words: SpeechMatch | null,
  tones: { syllables: readonly SyllableResult[] } | null,
  opts: { passScore?: number } = {},
): SpeechScore {
  const targets = expected.map((e) => e.text)
  const heard = syllablesFromChars(targets, words)
  const syllables: SyllableInput[] = expected.map((e, i) => ({
    target: e.text,
    heard: heard[i],
    // A neutral-tone syllable is never tone-checked.
    toneVerdict: e.tone === 5 ? 'unchecked' : toneVerdictOf(tones?.syllables[i]),
  }))
  return computeSpeechScore({ syllables, ...opts })
}
