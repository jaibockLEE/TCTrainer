// Passing-score calculator for speaking, with partial credit. PURE and engine-agnostic: no DOM, no
// browser speech API, no ts-fsrs. Inputs are plain pinyin syllables plus whatever an engine can say
// about each one; where the words come from (today the browser recogniser through lib/speechMatch,
// later a Whisper-style engine) does not matter. Design notes: research/speech-score-design.md.
//
//   score = 100 x (WORD_WEIGHT x words + TONE_WEIGHT x tones)        both parts 0-1
//   words = mean over word-checked syllables of 1 | 0.5 | 0           (tones are NOT part of the word check)
//   tones = mean over tone-checked syllables of 1 | 0.5 | 0           (right | close | wrong)
//
// When only one part was checked the score is that part alone (renormalised), and `used` says which.
// When neither was checked `used` is 'none' and the caller falls back to asking the learner.
//
// Taiwan Mandarin mergers always count as the same sound (see foldSyllable): zh/z, ch/c, sh/s,
// -eng/-en, -ing/-in, n/l/r. Nothing beyond those is folded. (lib/speechMatch.ts looseSound, which
// matches characters, folds only the first five; n/l/r is added here at the owner's request and
// applies to this calculator only.)
//
// Forgiving pass and verdict tiers (owner, 2026-12: "accept close enough, like Duolingo", which passes a line once most
// of its words came through and fails only clearly wrong speech):
//   - PERFECT: a pass with score >= BAND_GREAT (90) and every word-checked syllable heard (words 100, or words not
//     checked). A homophone / sound-alike the recogniser wrote counts as heard (lib/speech/adapt.ts). E.g. words 100 and
//     tones 75 = 90 is perfect.
//   - PASS: score >= PASS_SCORE (70), OR the "words came through" rule: words and tones were both checked, the words part
//     reaches WORDS_PASS_RATIO (70%; all of it for a 1-2 syllable word, the same rule as lib/speechMatch.ts PASS_RATIO) and
//     the tones part reaches TONE_FLOOR (40%). Such an answer is lifted to exactly PASS_SCORE (`forgiven: true`), so the
//     rating, XP and mastery mappings below need no special case. Reason: a recogniser only writes the right characters
//     when the speech was understandable (it uses the tones itself), while our pitch check on a whole sentence is noisy.
//     Before: words 100 + tones 25 passed (70) but words 75 + tones 50 did not (65). After: both pass.
//   - NOT QUITE: everything else; partial credit from PARTIAL_MIN as before. Words alone never pass with tones below the
//     floor (words 100 + tones 0 stays 60: clearly wrong tones), and tones alone never pass with the words missed.
//
// Everything the owner may want to tune is exported from this file: the weights, PASS_SCORE,
// PARTIAL_MIN, the band thresholds, the rating cut-offs, and the partial-XP rule.

// ---------------------------------------------------------------------------------------------
// Tunable constants

/** Share of the score that comes from the words. */
export const WORD_WEIGHT = 0.6
/** Share of the score that comes from the tones. WORD_WEIGHT + TONE_WEIGHT must be 1. */
export const TONE_WEIGHT = 0.4
/** Score (0-100) that counts as a pass. */
export const PASS_SCORE = 70
/** Lowest score that earns partial credit. Below it nothing is credited. */
export const PARTIAL_MIN = 40
/** Bands: great >= BAND_GREAT, good >= PASS_SCORE, close >= BAND_CLOSE, else keep-trying. */
export const BAND_GREAT = 90
export const BAND_CLOSE = 50
/** Credit for a syllable whose final (rhyme) matches but whose initial does not, or a near-homophone. */
export const PARTIAL_WORD_CREDIT = 0.5
/** Credit for a tone that was close to right. */
export const CLOSE_TONE_CREDIT = 0.5
/** An engine confidence below this lowers a full word match to PARTIAL_WORD_CREDIT. */
export const LOW_CONFIDENCE = 0.4
/** Forgiving pass (see the header): share of the words part, and of the tones part, that lifts an answer to the pass mark. */
export const WORDS_PASS_RATIO = 0.7
export const TONE_FLOOR = 0.4
/** Speaking-card rating: below this score is Again; from here to just under the pass mark is Hard; the pass mark and up is Good. */
export const RATING_HARD_FROM = 50

// ---------------------------------------------------------------------------------------------
// Types

export type ToneVerdict = 'right' | 'close' | 'wrong' | 'unchecked'
export type ScoreBand = 'great' | 'good' | 'close' | 'keep-trying'
export type ScoreUse = 'both' | 'words' | 'tones' | 'none'
/** How one syllable's word part was decided. */
export type WordMatch = 'match' | 'final' | 'close' | 'miss'
export type SpeakRating = 'again' | 'hard' | 'good'
/** How a measured answer is shown: perfect, a pass, or not quite (see the header). */
export type SpeechTier = 'perfect' | 'pass' | 'not-quite'

export interface SyllableInput {
  /** The pinyin syllable the learner should say (tone marks or digits are ignored for the word part). */
  target: string
  /**
   * What the engine heard for this syllable, as pinyin. undefined = words were not checked for this
   * syllable (excluded); null = they were checked and nothing matching was heard (counts as a miss).
   */
  heard?: string | null
  /** Engine confidence 0-1 for the heard syllable, if it gives one. Below LOW_CONFIDENCE a full match counts half. */
  wordConfidence?: number | null
  /** The engine heard a different syllable it knows is a near-homophone of the target (credit PARTIAL_WORD_CREDIT). */
  nearHomophone?: boolean
  /** Result of the tone check. undefined = unchecked. */
  toneVerdict?: ToneVerdict
}

export interface SpeechScoreInput {
  syllables: readonly SyllableInput[]
  weights?: { word: number; tone: number }
  passScore?: number
}

export interface SyllableScore {
  target: string
  /** 0, 0.5 or 1; null when the word part was not checked for this syllable. */
  word: number | null
  wordMatch: WordMatch | null
  /** 0, 0.5 or 1; null when the tone was not checked. */
  tone: number | null
  toneVerdict: ToneVerdict
}

export interface SpeechScore {
  /** 0-100 integer. 0 when `used` is 'none' (check `used` first). */
  score: number
  /** 0-100 integer, null when the words were not checked. */
  wordScore: number | null
  /** 0-100 integer, null when the tones were not checked. */
  toneScore: number | null
  used: ScoreUse
  passed: boolean
  band: ScoreBand
  perSyllable: SyllableScore[]
  /** One plain sentence saying how the score came about. */
  explanation: string
  /** True when the "words came through" rule lifted the score to the pass mark (see the header). */
  forgiven?: true
}

// ---------------------------------------------------------------------------------------------
// Sound folding

const TONE_MARKS: Record<string, string> = {
  ā: 'a', á: 'a', ǎ: 'a', à: 'a', ē: 'e', é: 'e', ě: 'e', è: 'e', ī: 'i', í: 'i', ǐ: 'i', ì: 'i',
  ō: 'o', ó: 'o', ǒ: 'o', ò: 'o', ū: 'u', ú: 'u', ǔ: 'u', ù: 'u', ǖ: 'ü', ǘ: 'ü', ǚ: 'ü', ǜ: 'ü',
}

/** Lower-case toneless letters of a syllable (tone marks and digits removed, v = ü). */
export function toneless(s: string): string {
  return [...s.normalize('NFC').toLowerCase()]
    .map((c) => TONE_MARKS[c] ?? (c === 'v' ? 'ü' : c))
    .filter((c) => /[a-zü]/.test(c))
    .join('')
}

/** y- and w- spellings back to the vowel they stand for, so "yin" and "in" share a final. */
function unspell(b: string): string {
  if (/^yu/.test(b)) return 'ü' + b.slice(2)
  if (b === 'you') return 'iu'
  if (/^yi/.test(b)) return b.slice(1)
  if (/^y/.test(b)) return 'i' + b.slice(1)
  if (b === 'wu') return 'u'
  if (b === 'wei') return 'ui'
  if (b === 'wen') return 'un'
  if (b === 'weng') return 'ong'
  if (/^w/.test(b)) return 'u' + b.slice(1)
  return b
}

const INITIALS = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's']

/** Initial and final of a toneless syllable (initial '' for a zero-initial syllable). */
export function splitSyllable(base: string): { initial: string; final: string } {
  for (const i of INITIALS) if (base.startsWith(i) && base.length > i.length) return { initial: i, final: base.slice(i.length) }
  return { initial: '', final: unspell(base) }
}

/**
 * The Taiwan Mandarin sound mergers, applied to an initial: retroflex = dental (zh/z, ch/c, sh/s) and
 * n = l = r (r is said l- or z-like; l is chosen as the shared form). This is the owner's list; nothing else is folded.
 */
export function foldInitial(initial: string): string {
  if (initial === 'zh') return 'z'
  if (initial === 'ch') return 'c'
  if (initial === 'sh') return 's'
  if (initial === 'n' || initial === 'r') return 'l'
  return initial
}

/** -eng = -en and -ing = -in. */
export function foldFinal(final: string): string {
  return final.replace(/(e|i)ng$/, '$1n')
}

/** A syllable reduced to its merger-folded initial and final. */
export function foldSyllable(syllable: string): { initial: string; final: string } {
  const { initial, final } = splitSyllable(toneless(syllable))
  return { initial: foldInitial(initial), final: foldFinal(final) }
}

/** How one syllable's word part was decided, and its credit 0-1; null when the words were not checked for it. */
export function wordCredit(s: SyllableInput): { credit: number; match: WordMatch } | null {
  if (s.heard === undefined) return null
  if (s.heard === null || !toneless(s.heard)) return { credit: 0, match: 'miss' }
  const t = foldSyllable(s.target)
  const h = foldSyllable(s.heard)
  if (t.initial === h.initial && t.final === h.final) {
    const low = s.wordConfidence != null && s.wordConfidence < LOW_CONFIDENCE
    return low ? { credit: PARTIAL_WORD_CREDIT, match: 'close' } : { credit: 1, match: 'match' }
  }
  if (t.final === h.final) return { credit: PARTIAL_WORD_CREDIT, match: 'final' }
  if (s.nearHomophone) return { credit: PARTIAL_WORD_CREDIT, match: 'close' }
  return { credit: 0, match: 'miss' }
}

export const toneCredit = (v: ToneVerdict | undefined): number | null =>
  v === 'right' ? 1 : v === 'close' ? CLOSE_TONE_CREDIT : v === 'wrong' ? 0 : null

// ---------------------------------------------------------------------------------------------
// Calculator

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length
const pct = (x: number): number => Math.round(Math.max(0, Math.min(1, x)) * 100)

export function bandFor(score: number, passScore = PASS_SCORE): ScoreBand {
  if (score >= Math.max(BAND_GREAT, passScore)) return 'great'
  if (score >= passScore) return 'good'
  if (score >= Math.min(BAND_CLOSE, passScore)) return 'close'
  return 'keep-trying'
}

export function computeSpeechScore(input: SpeechScoreInput): SpeechScore {
  const passScore = input.passScore ?? PASS_SCORE
  const w = input.weights?.word ?? WORD_WEIGHT
  const t = input.weights?.tone ?? TONE_WEIGHT
  const perSyllable: SyllableScore[] = input.syllables.map((s) => {
    const word = wordCredit(s)
    const tone = toneCredit(s.toneVerdict)
    return {
      target: s.target,
      word: word ? word.credit : null,
      wordMatch: word ? word.match : null,
      tone,
      toneVerdict: tone === null ? 'unchecked' : (s.toneVerdict as ToneVerdict),
    }
  })
  const words = perSyllable.flatMap((s) => (s.word === null ? [] : [s.word]))
  const tones = perSyllable.flatMap((s) => (s.tone === null ? [] : [s.tone]))
  const wordRaw = words.length ? mean(words) : null
  const toneRaw = tones.length ? mean(tones) : null
  const wordScore = wordRaw === null ? null : pct(wordRaw)
  const toneScore = toneRaw === null ? null : pct(toneRaw)

  let used: ScoreUse = 'none'
  let raw = 0
  if (wordRaw !== null && toneRaw !== null) {
    used = 'both'
    // Weights are renormalised so a custom pair that does not sum to 1 still gives 0-100.
    const sum = w + t
    raw = sum > 0 ? (w * wordRaw + t * toneRaw) / sum : (wordRaw + toneRaw) / 2
  } else if (wordRaw !== null) { used = 'words'; raw = wordRaw }
  else if (toneRaw !== null) { used = 'tones'; raw = toneRaw }

  const measured = used === 'none' ? 0 : pct(raw)
  // The "words came through" rule (see the header): most of the words heard and the tones not clearly wrong.
  const forgiven = used === 'both' && measured < passScore && wordRaw !== null && toneRaw !== null
    && wordRaw >= (words.length <= 2 ? 1 : WORDS_PASS_RATIO) - 1e-9 && toneRaw >= TONE_FLOOR - 1e-9
  const score = forgiven ? passScore : measured
  const passed = used !== 'none' && score >= passScore
  const band = used === 'none' ? 'keep-trying' : bandFor(score, passScore)
  const explanation = explain(used, measured, wordScore, toneScore, w, t) + (forgiven ? ` The words came through, so it counts as a pass (${passScore}).` : '')
  return { score, wordScore, toneScore, used, passed, band, perSyllable, explanation, ...(forgiven ? { forgiven: true as const } : {}) }
}

/**
 * Perfect / pass / not quite for a measured answer (see the header). Nothing measured is 'not-quite' (callers ask the
 * learner then). With the characters' marks (./marks.ts, from adapt.ts speechScoreFor), "perfect" also needs every
 * character green: an amber tone tip or sound-alike next to a "Perfect!" badge would contradict it (owner, 2026-12).
 */
export function speechTier(r: Pick<SpeechScore, 'score' | 'passed' | 'wordScore' | 'used'> & { marks?: readonly ({ mark: string } | null)[] | null }): SpeechTier {
  if (r.used === 'none' || !r.passed) return 'not-quite'
  const great = r.score >= BAND_GREAT && (r.wordScore === null || r.wordScore === 100)
  // (Checked here rather than with marks.ts allGood: this file stays free of imports, the service worker's db types use it.)
  return great && (!r.marks || r.marks.every((m) => m === null || m.mark === 'good')) ? 'perfect' : 'pass'
}

function explain(used: ScoreUse, score: number, wordScore: number | null, toneScore: number | null, w: number, t: number): string {
  switch (used) {
    case 'none': return 'Nothing could be measured, so there is no score.'
    case 'words': return `Only the words were checked, so the score is the words score (${wordScore}).`
    case 'tones': return `Only the tones were checked, so the score is the tones score (${toneScore}).`
    case 'both': {
      const sum = w + t || 1
      return `Words ${wordScore} counts ${Math.round((100 * w) / sum)}% and tones ${toneScore} counts ${Math.round((100 * t) / sum)}%, giving ${score}.`
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Mappings used by the screens

/** Whether a score earns partial credit: below the pass mark but at least PARTIAL_MIN. */
export const isPartial = (score: number, passScore = PASS_SCORE): boolean => score >= PARTIAL_MIN && score < passScore

/**
 * (a) FSRS rating for a speaking card: Again < 50, Hard 50-69, Good >= PASS_SCORE. Never Easy.
 * The existing cap (needing the pronunciation shown, or a second try, lowers Good to Hard) is capRating.
 */
export function ratingFor(score: number, passScore = PASS_SCORE): SpeakRating {
  if (score >= passScore) return 'good'
  return score >= Math.min(RATING_HARD_FROM, passScore) ? 'hard' : 'again'
}

/** The existing speaking cap from lib/grading.ts gradeSpeaking: a hint or a second recording lowers Good to Hard. */
export function capRating(r: SpeakRating, o: { usedHint?: boolean; attempts?: number }): SpeakRating {
  return r === 'good' && (o.usedHint || (o.attempts ?? 1) > 1) ? 'hard' : r
}

/**
 * (b) XP for a speak-line step whose full award is `fullXp`: the full award at a pass, proportional
 * (fullXp x score / 100, rounded) from PARTIAL_MIN up to just below the pass mark, nothing below.
 * The repeat-day taper and the daily quiet cap are applied afterwards by lib/xp as for any XP.
 */
export function xpForScore(score: number, fullXp: number, passScore = PASS_SCORE): number {
  if (score >= passScore) return fullXp
  if (score >= PARTIAL_MIN) return Math.round((fullXp * score) / 100)
  return 0
}

/**
 * (c) Mastery evidence: only a pass counts, exactly like today's correct speak. Partial credit does
 * not move a word towards a higher mastery level.
 */
export const countsForMastery = (score: number, passScore = PASS_SCORE): boolean => score >= passScore

// ---------------------------------------------------------------------------------------------
// Words for the screens (calm, never shaming)

/** 'Score 78 · Pass', 'Score 62 · Almost there', 'Score 35 · Keep practising'. */
export function scoreHeadline(r: Pick<SpeechScore, 'score' | 'passed'>): string {
  const label = r.passed ? 'Pass' : r.score >= PARTIAL_MIN ? 'Almost there' : 'Keep practising'
  return `Score ${r.score} · ${label}`
}

/** 'Words 85 · Tones 68', only the parts that were checked; '' when none. */
export function scoreParts(r: Pick<SpeechScore, 'wordScore' | 'toneScore'>): string {
  return [r.wordScore === null ? '' : `Words ${r.wordScore}`, r.toneScore === null ? '' : `Tones ${r.toneScore}`].filter(Boolean).join(' · ')
}

/** What a screen reader hears: no middle dots, the scale and the parts spelled out. */
export function scoreAnnouncement(r: Pick<SpeechScore, 'score' | 'passed' | 'wordScore' | 'toneScore' | 'used'>): string {
  if (r.used === 'none') return ''
  const verdict = r.passed ? 'Pass.' : r.score >= PARTIAL_MIN ? 'Almost there.' : 'Keep practising.'
  const parts = [r.wordScore === null ? '' : `Words ${r.wordScore}.`, r.toneScore === null ? '' : `Tones ${r.toneScore}.`].filter(Boolean).join(' ')
  return `Score ${r.score} out of 100. ${verdict} ${parts}`.trim()
}

/** One short coaching line under the score. */
export function scoreCoach(r: Pick<SpeechScore, 'passed' | 'wordScore' | 'toneScore' | 'used'>): string {
  if (r.used === 'none') return ''
  if (r.passed) {
    return (r.toneScore ?? 100) < 100 || (r.wordScore ?? 100) < 100 ? 'Nicely said. A few sounds can still be sharper.' : 'Nicely said.'
  }
  const wordsOk = r.wordScore !== null && r.wordScore >= PASS_SCORE
  const tonesOk = r.toneScore !== null && r.toneScore >= PASS_SCORE
  if (wordsOk && r.toneScore !== null) return 'The words came through. Work on the tones: listen again and try once more.'
  if (tonesOk && r.wordScore !== null) return 'Your tones sound good. Some words were not recognised: try again, a bit slower.'
  if (r.used === 'tones') return 'Work on the tones: listen again and try once more.'
  if (r.used === 'words') return 'Some words were not recognised: try again, a bit slower.'
  return 'Listen to the line again and try once more, a little slower.'
}
