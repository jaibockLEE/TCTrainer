// Turns what the speaking screens already have (the character check from lib/speechMatch.ts and the
// tone check from lib/tones) into the plain input of the score calculator (./score.ts). This is the
// ONE place that knows today's engines; a Whisper-style engine replaces `syllablesFromChars` with a
// function that fills `heard` / `wordConfidence` from its own output and nothing else changes.
// Pure: no DOM.
import type { SpeechMatch } from '../speechMatch'
import type { ExpectedSyllable, Shape, SyllableResult } from '../tones/classify'
import { computeSpeechScore, type SpeechScore, type SyllableInput, type ToneVerdict } from './score'
import { charMarks, type MarkResult } from './marks'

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

/** Per syllable, the character check's status (the same pairing as syllablesFromChars); undefined without a check. */
export function charStatusOf(targets: readonly string[], words: SpeechMatch | null): ('heard' | 'sound-alike' | 'missed' | undefined)[] {
  const scored = words ? words.chars.filter((c) => c.status !== null) : []
  if (!scored.length) return targets.map(() => undefined)
  return targets.map((_, i) => {
    const at = scored.length === targets.length ? i : Math.min(scored.length - 1, Math.floor((i * scored.length) / targets.length))
    return scored[at].status ?? undefined
  })
}

/**
 * Per syllable, whether its character only "sounded like it" through an English word the recogniser wrote in its place
 * (SpeechMatch.latin, e.g. "Zero" for 雞肉). Such a syllable gets partial word credit, never full (same pairing as above).
 */
export function latinStandIns(targets: readonly string[], words: SpeechMatch | null): boolean[] {
  const latin = new Set((words?.latin ?? []).flatMap((n) => n.chars))
  if (!words || !latin.size) return targets.map(() => false)
  const scoredIdx = words.chars.map((c, i) => (c.status !== null ? i : -1)).filter((i) => i >= 0)
  if (!scoredIdx.length) return targets.map(() => false)
  return targets.map((_, i) => {
    const at = scoredIdx.length === targets.length ? i : Math.min(scoredIdx.length - 1, Math.floor((i * scoredIdx.length) / targets.length))
    return latin.has(scoredIdx[at])
  })
}

/** Correlation the learner's pitch shape must reach with the model voice's (same syllable) to count as the same tone. */
export const MODEL_AGREE = 0.8

/**
 * Whether the learner's pitch moves like the model voice's on one syllable: the five-point shapes correlate at
 * MODEL_AGREE or more (shape, not height, so a lower or narrower voice still agrees), or both are flat (under 1 semitone).
 */
export function modelAgrees(learner: Shape | null | undefined, model: Shape | null | undefined): boolean {
  if (!learner || !model || learner.length !== model.length || learner.length < 3) return false
  const range = (s: Shape) => Math.max(...s) - Math.min(...s)
  if (range(learner) < 1 && range(model) < 1) return true
  if (range(learner) < 1 || range(model) < 1) return false
  const mean = (s: Shape) => s.reduce((a, b) => a + b, 0) / s.length
  const ml = mean(learner), mm = mean(model)
  let num = 0, dl = 0, dm = 0
  for (let i = 0; i < learner.length; i++) {
    num += (learner[i] - ml) * (model[i] - mm)
    dl += (learner[i] - ml) ** 2
    dm += (model[i] - mm) ** 2
  }
  return dl > 0 && dm > 0 && num / Math.sqrt(dl * dm) >= MODEL_AGREE
}

export interface ToneCall {
  /** What the score uses. */
  verdict: ToneVerdict
  /**
   * The pitch check disagreed but is overruled: show a soft hint (no cross) instead of "sounded ...". Set when the
   * recogniser wrote exactly the target character (or an exact homophone with the same tone), which it rarely does for
   * a clearly wrong tone; the pitch check alone is the noisier of the two.
   */
  hint: boolean
  /**
   * Set (true) when the pitch analysis ran but could not measure this (non-neutral) syllable's tone: the chip stays the
   * grey "·", the character's mark is amber (lib/speech/marks.ts), so "Perfect!" needs every tone confirmed (owner,
   * 2026-12). Never set when no pitch analysis ran for the attempt at all (then the marks judge the words only).
   */
  unclear?: true
}

/**
 * The tone call per syllable, combining the pitch check with the other evidence (owner, 2026-12):
 * 1. the learner's pitch moves like the model voice's on that syllable (modelAgrees): right, with no hint (checked
 *    first: a hint makes the character amber and costs "Perfect!", lib/speech/marks.ts);
 * 2. the recogniser heard the character itself (speechMatch 'heard': the same character or an exact homophone WITH the
 *    same tone): the tone counts as right, at most with a hint; never a cross, never a lower verdict;
 * 3. otherwise the pitch check (toneVerdictOf). A sound-alike (another tone) keeps the pitch check's verdict.
 */
export function toneCalls(
  expected: readonly ExpectedSyllable[],
  words: SpeechMatch | null,
  tones: { syllables: readonly SyllableResult[] } | null,
  model?: { syllables: readonly SyllableResult[] } | null,
): ToneCall[] {
  const status = charStatusOf(expected.map((e) => e.text), words)
  return expected.map((e, i) => {
    if (e.tone === 5) return { verdict: 'unchecked', hint: false }
    const pitch = toneVerdictOf(tones?.syllables[i])
    if (pitch === 'unchecked') return tones ? { verdict: pitch, hint: false, unclear: true } : { verdict: pitch, hint: false }
    if (pitch === 'right') return { verdict: pitch, hint: false }
    if (modelAgrees(tones?.syllables[i]?.shape, model?.syllables[i]?.shape)) return { verdict: 'right', hint: false }
    if (status[i] === 'heard') return { verdict: 'right', hint: true }
    return { verdict: pitch, hint: false }
  })
}

/**
 * The score plus, per syllable, whether its tone shows as a soft hint instead of a cross (see toneCalls), the tone call
 * itself, and the mark of every character of `words.chars` (./marks.ts; null without a word check). speechTier gives
 * "perfect" only when every mark is green.
 */
export type ScoredSpeech = SpeechScore & { toneHints: boolean[]; toneVerdicts: ToneVerdict[]; marks: (MarkResult | null)[] | null }

/**
 * Builds the calculator input from the expected syllables, the (optional) character check, the (optional) tone analysis
 * and (optional) the model voice's analysis of the same word, then scores it.
 */
export function speechScoreFor(
  expected: readonly ExpectedSyllable[],
  words: SpeechMatch | null,
  tones: { syllables: readonly SyllableResult[] } | null,
  opts: { passScore?: number; model?: { syllables: readonly SyllableResult[] } | null } = {},
): ScoredSpeech {
  const targets = expected.map((e) => e.text)
  const heard = syllablesFromChars(targets, words)
  const calls = toneCalls(expected, words, tones, opts.model)
  const standIn = latinStandIns(targets, words)
  const syllables: SyllableInput[] = expected.map((e, i) => ({
    target: e.text,
    heard: heard[i],
    // Heard only as an English sound-alike ("Zero" for 雞肉): half the word credit (score.ts LOW_CONFIDENCE).
    ...(standIn[i] && heard[i] ? { wordConfidence: 0 } : {}),
    // A neutral-tone syllable is never tone-checked.
    toneVerdict: calls[i].verdict,
  }))
  // Without a pitch analysis every call is 'unchecked' and none 'unclear': the marks judge the words alone (green when heard).
  return {
    ...computeSpeechScore({ syllables, passScore: opts.passScore }),
    toneHints: calls.map((c) => c.hint),
    toneVerdicts: calls.map((c) => c.verdict),
    marks: words ? charMarks(words, calls) : null,
  }
}
