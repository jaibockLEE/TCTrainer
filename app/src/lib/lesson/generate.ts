// Builds the step list for one guided-lesson run: pure, seeded, no DOM.
// Exports: PlanContext, buildPlan(lesson, ctx), reshuffle(step, rng).
// Same lesson + same rng seed gives the same plan. Steps that cannot be built
// (no segmentation, too few distractors, ...) are skipped rather than faked, so a
// lesson file with only metadata still yields a vocab-only plan.
import type { MasteryRecord } from '../db.ts'
import { LESSON_STEP } from '../l10n/lesson.ts'
import { displayPinyin } from '../distractors.ts'
import { wordWeight } from '../mastery.ts'
import type { Word } from '../vocab.ts'
import {
  buildBank, clozeOptions, hanziLength, hanziOptions, hanziText, lineDistractors, meaningChoices, pinyinTileChoices,
  type DistractCtx,
} from './distract.ts'
import { MAX_LINE_SYLLABLES, syllablesOf } from '../pinyinPick.ts'
import { freeTileGroups } from './freeOrder.ts'
import { isPunctText } from './grade.ts'
import { shuffle, type Rng } from './rng.ts'
import { hiddenSpeakCount, speakVariants } from '../speech/speakMix.ts'
import type { ExerciseStep, PlanStep, VocabMode } from './steps.ts'
import { selectWriteChars, writeRepsFor, type WriteCandidates } from './writeSelect.ts'
import type { Block, ClipRef, Dialogue, DialogueLine, FreeGroup, GrammarNote, LessonFile, Seg } from './types.ts'

export interface PlanContext {
  /** words.json (or a test list). Lesson words are found by book + lesson; other books/lessons supply distractors. */
  words: readonly Word[]
  rng: Rng
  /** The browser can record; false leaves out speak-line steps. */
  speakAvailable: boolean
  /**
   * Speech recognition can run (the browser has it and word checking is on). With speakAvailable it adds the one
   * "Say it in Chinese" round (speak-words) after the vocabulary part, in place of one speak-line.
   */
  recognizeAvailable?: boolean
  /** Overrides lesson.generate.maxExercises. */
  maxExercises?: number
  /** Word ids already in review: they get quiz steps but no intro card. */
  knownWordIds?: ReadonlySet<string>
  /** Dialogue line ids used by the previous run of this lesson: sentence steps prefer other lines (repeat runs feel different). */
  avoidLines?: ReadonlySet<string>
  /** Inputs for the handwriting block: profiles, characters with stroke data, the setting. Absent = no write steps. */
  writeCandidates?: WriteCandidates
  /** Cross-run mastery rows by key ('w:<wordId>', as useMastery returns). Biases which words get an extra quiz and the order. */
  mastery?: ReadonlyMap<string, MasteryRecord>
  /** Word ids whose card is in State.Review: with mastery level >= 3 the intro card is skipped (as for knownWordIds). */
  reviewWordIds?: ReadonlySet<string>
  /** Word ids with a card below 80% retrievability / missed in a recent run: heavier in wordWeight. */
  refreshWordIds?: ReadonlySet<string>
  missedWordIds?: ReadonlySet<string>
}

type Ex<T extends ExerciseStep['type']> = Extract<ExerciseStep, { type: T }>

const DEFAULT_FLOW: Block[] = ['vocab', 'write', 'dialogue', 'grammar', 'speak']
/** Mastered-enough words skip the intro card when they are also in Review. */
const INTRO_SKIP_LEVEL = 3
/** wordWeight at or above which a word earns an extra quiz step. */
const EXTRA_QUIZ_WEIGHT = 2.2
/** Every question mode a word can be quizzed in; each run draws them in a fresh random order. */
const QUIZ_MODES: VocabMode[] = ['hanzi-meaning', 'audio-meaning', 'hanzi-pinyin', 'meaning-hanzi', 'audio-pinyin', 'audio-hanzi']
/**
 * A new word is drilled on its own right after its intro card with ONE question: see the hanzi and build the pinyin.
 * Everything before the first match-pairs is drill, so the words are known one by one before they are paired. A word whose
 * pinyin cannot be asked that way (more than MAX_LINE_SYLLABLES syllables) is drilled with its meaning instead.
 */
const DRILL_MODE: VocabMode = 'hanzi-pinyin'
const DRILL_FALLBACK: VocabMode = 'hanzi-meaning'
/**
 * Most new words drilled after ONE intro card. Only matters when `generate.introBatch` is large (the default card
 * holds 4): the words over the cap wait and are drilled after the NEXT card (or at the end of the vocab block, which
 * drains the rest), and stay out of match-pairs until they have been drilled.
 */
export const DRILL_MAX_PER_BLOCK = 8
const lc = (x: string) => x.toLowerCase()
const MAX_TILES = 12
/** Speak-line steps in a run when the lesson has enough short lines (GenerateConfig.speakLines overrides). */
export const SPEAK_LINES = 6
/** Longest line (hanzi) to say in the first half of a run, and in the second half / the wrap-up. */
const MAX_SPEAK_SYLLABLES = 8
const MAX_SPEAK_SYLLABLES_LATE = 10
/**
 * A lesson with fewer than the wanted number of lines that short (later books) raises both limits in steps of 2, by at
 * most this much (so 14 / 16 hanzi), before it settles for fewer speak-line steps.
 */
const SPEAK_STRETCH_MAX = 6
/** A line or grammar example the learner may be asked to say (lineId of an example: "<noteId>-ex<i>"). */
interface SpeakCand { lineId: string; hanzi: string; pinyin: string; english: string; audio?: ClipRef; tts?: string; note?: string; segs?: Seg[] }
/** Words in the "Say it in Chinese" round, and the fewest that make one (lib/speech/wordRound.ts). */
export const SPEAK_ROUND_WORDS = 5
const SPEAK_ROUND_MIN = 3
/** A word the round can ask: hanzi only (no Latin, no marks), at most 4 characters. */
const ROUND_WORD = /^\p{Script=Han}{1,4}$/u
/** Of the speak-line steps placed, how many are "Repeat after me" sentences (lib/speech/speakMix.ts). */
export { hiddenSpeakCount }
const TEACH = new Set<PlanStep['type']>(['intro-vocab', 'intro-text', 'intro-grammar', 'dialogue'])
const isTeach = (s: PlanStep) => TEACH.has(s.type)
const isWrite = (s: PlanStep) => s.type === 'write-word'
/** A new word's drill step: fixed in place and exempt from trimming and from the exercise budget (see trim). */
const isDrill = (s: PlanStep) => s.type === 'vocab-choice' && s.drill === true
const isPunct = (s: Seg) => s.p === ''
const clip = (l: { audio?: ClipRef; tts?: string }) => ({
  ...(l.audio ? { audio: { ...l.audio } } : {}),
  ...(l.tts ? { tts: l.tts } : {}),
})

/** Spoken, so it breaks up a run of silent questions. */
function isAudioStep(s: PlanStep): boolean {
  if (s.type === 'listen-pick' || s.type === 'speak-line' || s.type === 'speak-words') return true
  if (s.type === 'vocab-choice') return s.mode.startsWith('audio-')
  if (s.type === 'word-order') return 'audio' in s.prompt
  return false
}

/** Marks written doubled in Chinese (⋯⋯, ──) that the lesson data stores as one segment per half: one tile. */
const DOUBLED = new Set(['⋯', '…', '─', '—'])

/**
 * The tiles a word-order sentence is built from, punctuation included (it is part of the answer). A space between two
 * words joins them into one tile ("Gloria Lee"), other spaces are dropped, and a doubled mark (⋯⋯) is one tile.
 */
export function sentenceTiles(segs: readonly Seg[]): Seg[] {
  return tilesOf(segs).tiles
}

/** sentenceTiles plus, per seg, the index of the tile that holds it (-1 for a dropped space). */
function tilesOf(segs: readonly Seg[]): { tiles: Seg[]; tileOf: number[] } {
  const out: Seg[] = []
  const tileOf: number[] = []
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    const prev = out[out.length - 1]
    if (s.h.trim() === '') {
      const next = segs[i + 1]
      if (prev && next && !isPunctText(prev.h) && !isPunctText(next.h) && next.h.trim() !== '') {
        out[out.length - 1] = { h: `${prev.h}${s.h}${next.h}`, p: [prev.p, next.p].filter(Boolean).join(' ') }
        tileOf.push(out.length - 1, out.length - 1)
        i++
      } else tileOf.push(-1)
      continue
    }
    if (prev && DOUBLED.has(s.h) && [...prev.h].every((c) => c === s.h)) { out[out.length - 1] = { ...prev, h: prev.h + s.h }; tileOf.push(out.length - 1); continue }
    out.push({ ...s })
    tileOf.push(out.length - 1)
  }
  return { tiles: out, tileOf }
}

/**
 * A word-order step for one sentence (null with fewer than 2 or more than MAX_TILES word tiles). Used by the plan below and
 * by the standalone Sentences drill (lib/sentenceBuild.ts), so both build the same question. `free` (the line's groups over
 * its segs, types.ts FreeGroup) is carried onto the answer's tiles, but only for an English prompt: "in the order you heard
 * them" (an audio prompt) must follow the recording, so there one order is right.
 */
export function buildWordOrderStep(
  id: string, phase: Block, dc: DistractCtx, lesson: LessonFile, segs: readonly Seg[], prompt: Ex<'word-order'>['prompt'], lineId?: string,
  free?: readonly FreeGroup[],
): Ex<'word-order'> | null {
  const { tiles: answer, tileOf } = tilesOf(segs)
  const words = answer.filter((s) => !isPunctText(s.h)).length
  if (words < 2 || words > MAX_TILES) return null
  const groups = 'english' in prompt ? freeTileGroups(free, tileOf) : []
  return {
    id, type: 'word-order', phase, attempt: 0, ...(lineId ? { lineId } : {}), prompt, answer, bank: buildBank(dc, lesson, answer),
    ...(groups.length ? { free: groups } : {}),
  }
}

export function buildPlan(lesson: LessonFile, ctx: PlanContext): PlanStep[] {
  const cfg = lesson.generate ?? {}
  const rng = ctx.rng
  const flow = cfg.flow ?? DEFAULT_FLOW
  const max = ctx.maxExercises ?? cfg.maxExercises ?? 36
  const batchSize = Math.max(1, cfg.introBatch ?? 4)
  const dc: DistractCtx = { rng, pool: ctx.words.filter((w) => !w.repeatOf), never: new Set(cfg.neverDistract ?? []) }
  const lessonWords = ctx.words.filter((w) => w.book === lesson.book && w.lesson === lesson.lesson).sort((a, b) => a.order - b.order)

  // Authored steps are copied once; the copies are never dropped by trimming.
  const authored = new Set<PlanStep>()
  const authoredSteps = (lesson.steps ?? []).map((s) => {
    const copy = { ...s }
    authored.add(copy)
    return copy
  })
  const taken = new Set(authoredSteps.map((s) => s.id))
  const uid = (id: string) => {
    let x = id
    for (let n = 2; taken.has(x); n++) x = `${id}~${n}`
    taken.add(x)
    return x
  }
  const authoredIn = (phase: Block) => authoredSteps.filter((s) => s.phase === phase)

  /** Builds up to n steps from candidates, unused ones first, skipping candidates that cannot make a step. */
  const usedLines = new Set<string>()
  const avoid = ctx.avoidLines ?? new Set<string>()
  /** n, or n + 1 half the time: the exercise count varies a little between runs. */
  const more = (n: number) => n + (rng() < 0.5 ? 1 : 0)
  function take<T extends { id: string }, S extends PlanStep>(cands: T[], n: number, build: (c: T) => S | null): S[] {
    const fresh = cands.filter((c) => !usedLines.has(c.id))
    const order = [
      ...shuffle(rng, fresh.filter((c) => !avoid.has(c.id))), ...shuffle(rng, fresh.filter((c) => avoid.has(c.id))),
      ...shuffle(rng, cands.filter((c) => usedLines.has(c.id))),
    ]
    const out: S[] = []
    for (const c of order) {
      if (out.length >= n) break
      const s = build(c)
      if (s) {
        out.push(s)
        usedLines.add(c.id)
      }
    }
    return out
  }

  // ---------------------------------------------------------------- vocab
  function vocabChoice(w: Word, mode: VocabMode, drill = false): Ex<'vocab-choice'> | null {
    const kind = mode.endsWith('meaning') ? 'meaning' : mode.endsWith('pinyin') ? 'pinyin' : 'hanzi'
    const answer = kind === 'meaning' ? w.english : kind === 'pinyin' ? displayPinyin(w) : hanziText(w)
    const options = kind === 'meaning' ? meaningChoices(dc, w) : kind === 'pinyin' ? pinyinTileChoices(dc, w) : hanziOptions(dc, w)
    if (!answer) return null
    if (kind === 'pinyin') {
      // Built from tiles: the bank must hold every syllable of the word (a repeated one as often as it occurs). A word of
      // more than MAX_LINE_SYLLABLES syllables (the answer line would not fit a phone) or without pinyin gets no such question.
      const need = syllablesOf(answer.split('/')[0]).map((x) => x.plain)
      if (!need.length || need.length > MAX_LINE_SYLLABLES || need.some((p) => options.filter((o) => o === p).length < need.filter((q) => q === p).length)) return null
    } else if (options.length < 2 || options.filter((o) => o === answer).length !== 1) return null
    // Heard hanzi: another option that sounds the same would make two answers.
    if (mode === 'audio-hanzi' && dc.pool.some((x) => x.id !== w.id && options.includes(hanziText(x)) && lc(displayPinyin(x)) === lc(displayPinyin(w)))) return null
    return {
      id: uid(`vocab-choice:${w.id}:${drill ? 'drill-' : ''}${mode}`), type: 'vocab-choice', phase: 'vocab', attempt: 0, wordId: w.id, mode, options, answer,
      ...(kind === 'pinyin' ? { pick: 'tiles' as const } : {}), ...(drill ? { drill: true as const } : {}),
    }
  }

  /** Draws question modes from a reshuffled deck: spread across modes, avoiding the word's earlier modes and the previous question's mode. */
  let deck: VocabMode[] = []
  let lastMode: VocabMode | null = null
  const modesOf = new Map<string, Set<VocabMode>>()
  function quizOne(w: Word): Ex<'vocab-choice'> | null {
    const used = modesOf.get(w.id) ?? new Set<VocabMode>()
    modesOf.set(w.id, used)
    for (let round = 0; round < 2; round++) {
      if (deck.length < 3) deck = [...deck, ...shuffle(rng, QUIZ_MODES)]
      const rank = (m: VocabMode) => (used.has(m) ? 2 : 0) + (m === lastMode ? 1 : 0)
      const order = deck.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i)
      for (const { m, i } of order) {
        if (used.has(m) && round === 0) continue
        const s = vocabChoice(w, m)
        if (!s) continue
        deck.splice(i, 1)
        used.add(m)
        lastMode = m
        return s
      }
    }
    return null
  }

  function matchPairs(words: Word[], rightKind: 'pinyin' | 'english'): Ex<'match-pairs'> | null {
    const lefts = new Set<string>(), rights = new Set<string>()
    const pairs: Ex<'match-pairs'>['pairs'] = []
    for (const w of shuffle(rng, words)) {
      const left = hanziText(w), right = rightKind === 'pinyin' ? displayPinyin(w) : w.english
      if (!left || !right || lefts.has(left) || rights.has(right)) continue
      lefts.add(left)
      rights.add(right)
      pairs.push({ id: w.id, left, right })
    }
    const n = Math.min(pairs.length, 4 + (rng() < 0.5 ? 1 : 0))
    if (n < 3) return null
    const chosen = pairs.slice(0, n)
    return { id: uid(`match-pairs:${chosen[0].id}`), type: 'match-pairs', phase: 'vocab', attempt: 0, pairs: chosen, rightKind }
  }

  /** Words the student already has cards for (a repeat counts through its original). */
  const baseId = (w: Word) => w.repeatOf ?? w.id
  const levelOf = (w: Word) => ctx.mastery?.get(`w:${baseId(w)}`)?.level ?? 0
  const weightOf = (w: Word) => wordWeight(levelOf(w), { needsRefresh: ctx.refreshWordIds?.has(baseId(w)), missed: ctx.missedWordIds?.has(baseId(w)) })
  const isKnown = (w: Word) =>
    (!!ctx.knownWordIds && (ctx.knownWordIds.has(w.id) || (!!w.repeatOf && ctx.knownWordIds.has(w.repeatOf))))
    || (levelOf(w) >= INTRO_SKIP_LEVEL && !!ctx.reviewWordIds?.has(baseId(w)))
  /** Heaviest first; equal weights keep their (already shuffled) order. Without mastery data nothing changes. */
  const byWeight = (ws: Word[]) => (ctx.mastery ? ws.map((w, i) => ({ w, i })).sort((a, b) => weightOf(b.w) - weightOf(a.w) || a.i - b.i).map((x) => x.w) : ws)
  const wordKey = (w: Word) => `${w.hanzi}|${w.english}`
  const wordById = new Map(ctx.words.map((w) => [w.id, w]))
  /** Keys of words introduced (by an intro card) earlier in this plan. */
  const introduced = new Set<string>()
  /** A word may be quizzed in a sentence step only after its intro card, or when already known. */
  const quizzable = (wordId: string | undefined): boolean => {
    if (!wordId) return false
    if (!flow.includes('vocab')) return true
    const w = wordById.get(wordId)
    return !!w && (isKnown(w) || introduced.has(wordKey(w)))
  }

  function vocabBlock(): PlanStep[] {
    const out: PlanStep[] = []
    const quizzed = new Set<string>()
    const twice = lessonWords.length <= 8
    let matchCount = rng() < 0.5 ? 1 : 0, sinceMatch: Word[] = [], batchesSinceMatch = 0
    /** New words waiting for their one-by-one drill (those over DRILL_MAX_PER_BLOCK after a card). */
    let waiting: Word[] = []
    /** The drill: for each word in order, its two drill questions. The words then count for the next match-pairs. */
    const drillWords = (ws: Word[]) => {
      for (const w of ws) {
        const s = vocabChoice(w, DRILL_MODE, true) ?? vocabChoice(w, DRILL_FALLBACK, true)
        if (!s) continue
        out.push(s)
        modesOf.set(w.id, (modesOf.get(w.id) ?? new Set<VocabMode>()).add(s.mode))
      }
      sinceMatch.push(...ws)
    }
    const flushMatch = () => {
      const m = matchPairs(sinceMatch, matchCount % 2 === 0 ? 'english' : 'pinyin')
      if (m) {
        out.push(m)
        matchCount++
      }
      sinceMatch = []
      batchesSinceMatch = 0
    }
    for (let start = 0; start < lessonWords.length; start += batchSize) {
      const batch = lessonWords.slice(start, start + batchSize)
      // Every word is introduced before it is quizzed, unless the student already knows it
      // (a repeat of an earlier-book word counts as new until that card exists). A word listed twice is introduced once.
      const fresh: Word[] = []
      for (const w of batch) {
        if (isKnown(w) || introduced.has(wordKey(w))) continue
        introduced.add(wordKey(w))
        fresh.push(w)
      }
      if (fresh.length) out.push({ id: uid(`intro-vocab:${fresh[0].id}`), type: 'intro-vocab', phase: 'vocab', attempt: 0, wordIds: fresh.map((w) => w.id) })
      // New words are drilled one by one right away (the drill is their first question); words over the cap wait.
      waiting = [...waiting, ...fresh]
      const drillNow = waiting.slice(0, DRILL_MAX_PER_BLOCK)
      waiting = waiting.slice(DRILL_MAX_PER_BLOCK)
      drillWords(drillNow)
      const drilled = new Set(drillNow.map((w) => w.id))
      const undrilled = new Set(waiting.map((w) => w.id))
      // A word listed twice (same hanzi and meaning) is quizzed once.
      const quiz = batch.filter((w) => {
        const key = `${w.hanzi}|${w.english}`
        if (quizzed.has(key)) return false
        quizzed.add(key)
        return true
      }).filter((w) => !undrilled.has(w.id))
      // Then the usual quiz pass (the drill's two questions are already used up in each new word's modes).
      for (const w of byWeight(shuffle(rng, quiz))) {
        const s = quizOne(w)
        if (s) out.push(s)
      }
      if (twice) {
        for (const w of byWeight(shuffle(rng, quiz))) {
          const s = quizOne(w)
          if (s) out.push(s)
        }
      } else if (ctx.mastery) {
        // Long lessons: one extra pass for the batch's heaviest word (low level, due for a refresh or missed), if it earns one.
        const seen = (w: Word) => ctx.mastery!.has(`w:${baseId(w)}`) || !!ctx.refreshWordIds?.has(baseId(w)) || !!ctx.missedWordIds?.has(baseId(w))
        const heavy = byWeight(quiz.filter((w) => seen(w) && weightOf(w) >= EXTRA_QUIZ_WEIGHT))[0]
        const s = heavy ? quizOne(heavy) : null
        if (s) out.push(s)
      }
      sinceMatch.push(...quiz.filter((x) => !drilled.has(x.id)))
      if (++batchesSinceMatch >= 2) flushMatch()
    }
    // Words still waiting (only after very large cards) are drilled now, before the last match-pairs.
    drillWords(waiting)
    if (batchesSinceMatch > 0 || waiting.length) flushMatch()
    out.push(...authoredIn('vocab'))
    return out
  }

  // ------------------------------------------------------------- sentences
  const copySegs = (segs: readonly Seg[]) => segs.map((s) => ({ ...s }))

  function cloze(ref: string, phase: Block, segs: readonly Seg[], blank: number, english: string, media: { audio?: ClipRef; tts?: string }, lineId?: string): Ex<'cloze'> | null {
    const options = clozeOptions(dc, lesson, lessonWords, segs, blank)
    if (options.length < 2) return null
    return {
      id: uid(`cloze:${ref}`), type: 'cloze', phase, attempt: 0, ...(lineId ? { lineId } : {}),
      segs: copySegs(segs), blank, options, english, ...clip(media),
    }
  }

  function wordOrder(ref: string, phase: Block, segs: readonly Seg[], prompt: Ex<'word-order'>['prompt'], lineId?: string, free?: readonly FreeGroup[]): Ex<'word-order'> | null {
    return buildWordOrderStep(uid(`word-order:${ref}`), phase, dc, lesson, segs, prompt, lineId, free)
  }

  function listenPick(l: DialogueLine, ask: 'line' | 'translation'): Ex<'listen-pick'> | null {
    const wrong = lineDistractors(dc, lesson, l, 2, ask === 'line' ? 'hanzi' : 'english')
    if (!wrong.length) return null
    const options = shuffle(rng, [l, ...wrong]).map((x) => ({ hanzi: x.hanzi, pinyin: x.pinyin, english: x.english }))
    return {
      id: uid(`listen-pick:${l.id}:${ask}`), type: 'listen-pick', phase: 'dialogue', attempt: 0, lineId: l.id, ...clip(l), ask,
      options, answerIndex: options.findIndex((o) => o.hanzi === l.hanzi),
    }
  }

  function translateChoice(l: DialogueLine): Ex<'translate-choice'> | null {
    const wrong = lineDistractors(dc, lesson, l, 2, 'english')
    if (!wrong.length) return null
    return {
      id: uid(`translate-choice:${l.id}`), type: 'translate-choice', phase: 'dialogue', attempt: 0, lineId: l.id, hanzi: l.hanzi, pinyin: l.pinyin,
      options: shuffle(rng, [l.english, ...wrong.map((x) => x.english)]), answer: l.english,
    }
  }

  function whoSaid(d: Dialogue, l: DialogueLine): Ex<'comprehension'> | null {
    // The Narrator (stage directions, only practice:false lines) is neither an answer nor a question.
    const narrators = new Set(d.lines.filter((x) => x.practice === false).map((x) => x.speaker))
    for (const x of d.lines) if (x.practice !== false) narrators.delete(x.speaker)
    for (const [key, sp] of Object.entries(d.speakers)) if (/^narrator$/i.test(sp.name.en) || sp.name.zh === '旁白') narrators.add(key)
    if (narrators.has(l.speaker) || l.practice === false) return null
    const names = Object.entries(d.speakers).filter(([key]) => !narrators.has(key)).map(([key, s]) => ({ key, en: s.name.en }))
    if (names.length < 2 || new Set(names.map((n) => n.en)).size !== names.length) return null
    const me = names.find((n) => n.key === l.speaker)
    // If another speaker says the same words the question has two answers.
    if (!me || d.lines.some((x) => x.speaker !== l.speaker && x.hanzi === l.hanzi)) return null
    const options = shuffle(rng, [me, ...shuffle(rng, names.filter((n) => n !== me)).slice(0, 3)])
    return {
      id: uid(`comprehension:who-${l.id}`), type: 'comprehension', phase: 'dialogue', attempt: 0, dialogueId: d.id,
      question: LESSON_STEP.whoSaid(l.hanzi), options: options.map((n) => n.en), answerIndex: options.indexOf(me), lineRefs: [l.id],
    }
  }

  /** The goals card(s) and the full dialogue: the first thing a student sees, before any word is taught. */
  function introBlock(): PlanStep[] {
    const out: PlanStep[] = []
    lesson.intro.forEach((c, i) => {
      if (c.kind === 'text') out.push({ id: uid(`intro-text:${i}`), type: 'intro-text', phase: 'dialogue', attempt: 0, title: c.title, body: [...c.body], ...(c.image ? { image: c.image } : {}) })
    })
    for (const d of lesson.dialogues) out.push({ id: uid(`dialogue:${d.id}`), type: 'dialogue', phase: 'dialogue', attempt: 0, dialogueId: d.id })
    return out
  }

  function dialogueBlock(): PlanStep[] {
    const out: PlanStep[] = []
    const lines = lesson.dialogues.flatMap((d) => d.lines.filter((l) => l.practice !== false).map((l) => ({ id: l.id, d, l })))
    let nListen = rng() < 0.5 ? 0 : 1
    const segd = lines.filter((x) => x.l.segs && x.l.segs.length)
    const queues = {
      listen: take(lines, more(2), (x) => listenPick(x.l, nListen++ % 2 === 0 ? 'line' : 'translation')),
      cloze: take(
        segd.filter((x) => x.l.segs!.some((s) => !isPunct(s) && quizzable(s.wordId))),
        more(3),
        (x) => {
          const blanks = x.l.segs!.flatMap((s, i) => (!isPunct(s) && quizzable(s.wordId) ? [i] : []))
          return cloze(x.l.id, 'dialogue', x.l.segs!, blanks[Math.floor(rng() * blanks.length)], x.l.english, x.l, x.l.id)
        },
      ),
      order: take(segd, more(2), (x) => wordOrder(x.l.id, 'dialogue', x.l.segs!, { english: x.l.english }, x.l.id, x.l.free)),
      orderAudio: take(segd.filter((x) => x.l.audio), 1, (x) => wordOrder(`${x.l.id}:audio`, 'dialogue', x.l.segs!, { audio: { ...x.l.audio! }, ...(x.l.tts ? { tts: x.l.tts } : {}) }, x.l.id)),
      translate: take(lines, more(2), (x) => translateChoice(x.l)),
      comp: [] as PlanStep[],
    }
    const authoredComp = authoredIn('dialogue').filter((s) => s.type === 'comprehension')
    const generatedComp = take(lines, Math.max(0, 2 - authoredComp.length), (x) => whoSaid(x.d, x.l))
    queues.comp = [...authoredComp, ...generatedComp]

    const sequence: (keyof typeof queues)[] = ['listen', 'cloze', 'order', 'comp', 'translate', 'listen', 'cloze', 'orderAudio', 'comp', 'cloze', 'translate', 'order']
    for (const k of sequence) {
      const s = (queues[k] as PlanStep[]).shift()
      if (s) out.push(s)
    }
    // Leftovers (the counts vary per run) go round-robin so one type does not come in a block.
    const rest = (['listen', 'cloze', 'order', 'comp', 'translate', 'orderAudio'] as const).map((k) => queues[k] as PlanStep[])
    while (rest.some((q) => q.length)) for (const q of rest) { const s = q.shift(); if (s) out.push(s) }
    out.push(...authoredIn('dialogue').filter((s) => s.type !== 'comprehension'))
    return out
  }

  // --------------------------------------------------------------- grammar
  function grammarBlock(): PlanStep[] {
    const out: PlanStep[] = []
    const claimed = new Set<PlanStep>()
    const authoredG = authoredIn('grammar')
    const byId = new Map(lesson.dialogues.flatMap((d) => d.lines).map((l) => [l.id, l]))
    for (const note of lesson.grammar) {
      out.push({ id: uid(`intro-grammar:${note.id}`), type: 'intro-grammar', phase: 'grammar', attempt: 0, grammarId: note.id })
      for (const s of authoredG) {
        const ref = s.id.slice(s.id.indexOf(':') + 1)
        if (!claimed.has(s) && (ref === note.id || ref.startsWith(`${note.id}-`) || ref.startsWith(`${note.id}:`))) {
          claimed.add(s)
          out.push(s)
        }
      }
      out.push(...grammarDrills(note, byId))
    }
    out.push(...authoredG.filter((s) => !claimed.has(s)))
    return out
  }

  function grammarDrills(note: GrammarNote, byId: Map<string, DialogueLine>): PlanStep[] {
    const out: PlanStep[] = []
    note.examples.slice(0, 2).forEach((ex, i) => {
      const line = ex.lineRef ? byId.get(ex.lineRef) : undefined
      if (line?.practice === false) return
      const segs = ex.segs ?? line?.segs
      if (!segs?.length) return
      const media = { audio: ex.audio ?? line?.audio, tts: line?.tts }
      const ref = `${note.id}-ex${i}`
      // The pattern keyword: a chunk of the example that also appears in the pattern formula.
      const keys = segs.flatMap((s, k) => (!isPunct(s) && note.pattern.includes(s.h) ? [k] : []))
      if (keys.length) {
        const c = cloze(ref, 'grammar', segs, keys[Math.floor(rng() * keys.length)], ex.english, media, line?.id)
        if (c) out.push(c)
      }
      if (i === 0) {
        const w = wordOrder(ref, 'grammar', segs, { english: ex.english }, line?.id, ex.segs ? ex.free : line?.free)
        if (w) out.push(w)
      }
    })
    return out
  }

  // ----------------------------------------------------------------- write
  /** One write-word step per selected word (its characters written together, whole-word reps) (none without writeCandidates or when the setting is off). Uses no rng. */
  function writeBlock(): PlanStep[] {
    if (!ctx.writeCandidates) return []
    const seenKeys = new Set<string>()
    const items = lessonWords.filter((w) => {
      if (seenKeys.has(wordKey(w))) return false
      seenKeys.add(wordKey(w))
      return true
    }).map((word) => ({ word, isNew: !isKnown(word) }))
    return selectWriteChars(items, ctx.writeCandidates).map((c) => ({
      id: uid(`write-word:${c.wordId}`), type: 'write-word' as const, phase: 'write' as const, attempt: 0,
      wordId: c.wordId, chars: c.chars, reps: writeRepsFor(c.chars.length),
      ...(c.fixed?.length ? { form: c.form, fixed: c.fixed } : {}),
    }))
  }

  // ----------------------------------------------------------------- speak
  /** Authored speak steps only: the generated speak-line steps are placed through the lesson afterwards (placeSpeak). */
  function speakBlock(): PlanStep[] {
    return authoredIn('speak')
  }

  /**
   * Lines the learner can be asked to say: practice-able dialogue lines and (when the grammar block runs) the first two
   * examples of each grammar note (said with TTS, as on the grammar card), at least 2 hanzi. An example that is a
   * dialogue line (lineRef, or the same words) is that line; two lines with the same words are one. Uses no rng.
   */
  function speakCands(): SpeakCand[] {
    const out: SpeakCand[] = []
    const said = new Set<string>()
    for (const d of lesson.dialogues) {
      for (const l of d.lines) {
        if (l.practice === false || hanziLength(l.hanzi) < 2 || said.has(l.hanzi)) continue
        said.add(l.hanzi)
        out.push({ lineId: l.id, hanzi: l.hanzi, pinyin: l.pinyin, english: l.english, ...clip(l), ...(l.segs?.length ? { segs: l.segs } : {}) })
      }
    }
    if (flow.includes('grammar')) {
      for (const d of lesson.dialogues) for (const l of d.lines) said.add(l.hanzi)
      for (const note of lesson.grammar) {
        note.examples.slice(0, 2).forEach((ex, i) => {
          if (ex.lineRef || said.has(ex.hanzi) || !ex.pinyin || hanziLength(ex.hanzi) < 2) return
          said.add(ex.hanzi)
          out.push({ lineId: `${note.id}-ex${i}`, hanzi: ex.hanzi, pinyin: ex.pinyin, english: ex.english, ...clip(ex), note: note.id, ...(ex.segs?.length ? { segs: ex.segs } : {}) })
        })
      }
    }
    return out
  }

  /** How far both length limits are raised so `want` lines fit (0 when enough short ones exist; see SPEAK_STRETCH_MAX). */
  function speakStretch(cands: SpeakCand[], want: number): number {
    let extra = 0
    while (extra < SPEAK_STRETCH_MAX && cands.filter((c) => hanziLength(c.hanzi) <= MAX_SPEAK_SYLLABLES_LATE + extra).length < want) extra += 2
    return extra
  }

  /**
   * Puts the speak-line steps through the finished plan (after trimming and reordering, so nothing moves them again):
   * each right after the first step that works with its line (for a grammar example: its first drill, else its grammar
   * card), spread over the run, plus one or two near the end as a wrap-up. Never two in a row, never before the line was
   * heard (the whole dialogue plays first; a step that uses a line comes after it). Lines the last run used, and longer
   * lines in the first half, are drawn last.
   */
  function placeSpeak(plan: PlanStep[], cands: SpeakCand[], n: number, extra: number, round: Ex<'speak-words'> | null = null): PlanStep[] {
    if (n <= 0 || !cands.length) return plan
    const isRef = (s: PlanStep, ref: string) => s.id === ref || s.id.startsWith(`${ref}~`)
    const anchorOf = (c: SpeakCand): number => {
      if (c.note) {
        const ref = c.lineId
        const drill = plan.findIndex((s) => isRef(s, `cloze:${ref}`) || isRef(s, `word-order:${ref}`))
        return drill >= 0 ? drill : plan.findIndex((s) => s.type === 'intro-grammar' && s.grammarId === c.note)
      }
      return plan.findIndex((s) => !isTeach(s) && s.type !== 'speak-line'
        && (('lineId' in s && s.lineId === c.lineId) || (s.type === 'comprehension' && !!s.lineRefs?.includes(c.lineId))))
    }
    // Shorter lines first; which of the short ones is drawn changes each run, and lines the last run used come last.
    const ranked = [...shuffle(rng, cands.filter((c) => !avoid.has(c.lineId))), ...shuffle(rng, cands.filter((c) => avoid.has(c.lineId)))]
      .map((c) => ({ c, a: anchorOf(c), len: hanziLength(c.hanzi), k: hanziLength(c.hanzi) + (rng() - 0.5) * 3 + (avoid.has(c.lineId) ? 100 : 0) }))
      .sort((x, y) => x.k - y.k)
    // The second half of the sentence work (from the first step that uses a line to the end) allows longer lines.
    const used = ranked.filter((r) => r.a >= 0).map((r) => r.a)
    const half = ((used.length ? Math.min(...used) : 0) + plan.length) / 2
    type R = (typeof ranked)[number]
    /** In the first half a line over the short limit is drawn only when its part of the lesson has nothing shorter. */
    const cost = (r: R) => r.k + (r.a < half && r.len > MAX_SPEAK_SYLLABLES + extra ? 6 : 0)
    const chosen = new Map<R, number>()
    const free = (r: R) => !chosen.has(r)
    const wrapN = n >= 5 ? 2 : n >= 2 ? 1 : 0
    const spreadN = n - wrapN
    // Spread: the run from the first to the last anchored line is cut into spreadN equal parts, one line from each.
    const anchored = ranked.filter((r) => r.a >= 0).sort((x, y) => cost(x) - cost(y))
    if (anchored.length && spreadN > 0) {
      const lo = Math.min(...anchored.map((r) => r.a)), hi = Math.max(...anchored.map((r) => r.a)) + 1
      for (let p = 0; p < spreadN; p++) {
        const from = lo + ((hi - lo) * p) / spreadN, to = lo + ((hi - lo) * (p + 1)) / spreadN
        const r = anchored.find((x) => free(x) && !avoid.has(x.c.lineId) && x.a >= from && x.a < to)
        if (r) chosen.set(r, r.a)
      }
      // Parts with no line of their own: the best lines left, anywhere.
      for (const r of anchored) if (chosen.size < spreadN && free(r)) chosen.set(r, r.a)
    }
    // Wrap-up near the end (the last one after the last step), from what is left: lines already worked with first.
    const late = (r: R) => (avoid.has(r.c.lineId) ? 2 : 0) + (r.a < 0 ? 1 : 0)
    const wraps = ranked.filter(free).sort((x, y) => late(x) - late(y))
    wraps.slice(0, n - chosen.size).forEach((r, j, all) => chosen.set(r, Math.max(r.a, plan.length - 1 - 2 * (all.length - 1 - j))))
    // Steps after their anchor, in plan order (ids are given in that order, so they do not depend on draw order).
    const at = new Map<number, R[]>()
    for (const [r, i] of [...chosen].sort((x, y) => x[1] - y[1])) at.set(i, [...(at.get(i) ?? []), r])
    const out: PlanStep[] = []
    const pending: R[] = []
    const step = (c: SpeakCand): PlanStep => ({
      id: uid(`speak-line:${c.lineId}`), type: 'speak-line', phase: 'speak', attempt: 0,
      lineId: c.lineId, hanzi: c.hanzi, pinyin: c.pinyin, english: c.english, ...clip(c),
    })
    const isSpeak = (s: PlanStep | undefined) => s?.type === 'speak-line' || s?.type === 'speak-words'
    // Neighbours as the learner meets questions: a teaching card between two speaking questions does not separate them.
    const prevEx = (list: PlanStep[], at: number) => { for (let k = at; k >= 0; k--) if (!isTeach(list[k])) return list[k]; return undefined }
    const nextEx = (list: PlanStep[], at: number) => { for (let k = at; k < list.length; k++) if (!isTeach(list[k])) return list[k]; return undefined }
    plan.forEach((s, i) => {
      out.push(s)
      pending.push(...(at.get(i) ?? []))
      // One at a time, never next to another speaking question; the rest wait for the next step.
      if (pending.length && !isSpeak(prevEx(out, out.length - 1)) && !isSpeak(nextEx(plan, i + 1))) out.push(step(pending.shift()!.c))
    })
    // Still waiting at the end: the latest gap between two other steps after the line's anchor, else after the line was
    // first heard (its grammar card, the whole dialogue). With no such gap (a lesson that ends on that card) it is left out.
    const heard = (c: SpeakCand) => (c.note
      ? out.findIndex((s) => s.type === 'intro-grammar' && s.grammarId === c.note)
      : out.findIndex((s) => s.type === 'dialogue' && lesson.dialogues.some((d) => d.id === s.dialogueId && d.lines.some((l) => l.id === c.lineId))))
    // Strict: no speaking question on either side even across a teaching card; loose (only when strict finds nothing): not
    // right next to one.
    const gap = (after: number, strict: boolean) => {
      let g = out.length
      while (g >= after && (strict ? isSpeak(prevEx(out, g - 1)) || isSpeak(nextEx(out, g)) : isSpeak(out[g - 1]) || isSpeak(out[g]))) g--
      return g >= after ? g : -1
    }
    for (const r of pending) {
      const h = heard(r.c)
      const from = r.a >= 0 ? out.indexOf(plan[r.a]) + 1 : 0
      const g = [gap(from, true), h >= 0 ? gap(h + 1, true) : -1, gap(from, false), h >= 0 ? gap(h + 1, false) : -1].find((x) => x >= 0)
      if (g !== undefined) out.splice(g, 0, step(r.c))
    }
    // The kinds of speaking question (lib/speech/speakMix.ts speakVariants): classic first, "Repeat after me" last, and
    // between them "Read this sentence aloud" (hanzi only), "Repeat after me" for a word introduced earlier in the run, classic.
    const lines = out.filter((s): s is Ex<'speak-line'> => s.type === 'speak-line' && !authored.has(s))
    const variants = speakVariants(lines.length)
    const taken = new Set<string>(round?.words.map((w) => w.hanzi) ?? [])
    lines.forEach((s, k) => {
      const v = variants[k]
      if (v === 'repeat') {
        const c = cands.find((x) => x.lineId === s.lineId)
        s.hidden = true
        if (c?.segs) s.segs = copySegs(c.segs)
      } else if (v === 'read') {
        s.read = true
      } else if (v === 'word') {
        const at = out.indexOf(s)
        const w = wordBefore(out, at, taken)
        if (!w) { s.read = true; return }
        taken.add(hanziText(w))
        out[at] = {
          id: uid(`speak-line:word-${w.id}`), type: 'speak-line', phase: 'speak', attempt: 0, lineId: `word:${w.id}`,
          wordId: w.id, hanzi: hanziText(w), pinyin: displayPinyin(w), english: w.english, hidden: true,
        }
      }
    })
    return out
  }

  /**
   * A word for "Repeat after me" (word) at plan position `at`: the latest word introduced by an intro card before it
   * that the round can ask too (hanzi only, 1-4 characters) and is not already used (`taken`: hanzi); a word the last run
   * asked (avoidLines holds its `word:<id>`) only when there is no other. null when none.
   */
  function wordBefore(plan: PlanStep[], at: number, taken: ReadonlySet<string>): Word | null {
    for (const fresh of [true, false]) {
      for (let k = at - 1; k >= 0; k--) {
        const s = plan[k]
        if (s.type !== 'intro-vocab') continue
        for (const id of [...s.wordIds].reverse()) {
          const w = wordById.get(id)
          if (!w || !ROUND_WORD.test(hanziText(w)) || !w.english.trim() || taken.has(hanziText(w))) continue
          if (fresh && avoid.has(`word:${w.id}`)) continue
          return w
        }
      }
    }
    return null
  }

  /**
   * The "Say it in Chinese" round: up to SPEAK_ROUND_WORDS of the lesson's words, the ones introduced in this run first
   * (then the lesson's other words), one per written form; null with fewer than SPEAK_ROUND_MIN.
   */
  function speakRound(): Ex<'speak-words'> | null {
    const seen = new Set<string>()
    const ok = lessonWords.filter((w) => {
      const h = hanziText(w)
      if (!ROUND_WORD.test(h) || !w.english.trim() || seen.has(h)) return false
      seen.add(h)
      return true
    })
    const fresh = ok.filter((w) => introduced.has(wordKey(w)))
    const pick = [...shuffle(rng, fresh), ...shuffle(rng, ok.filter((w) => !introduced.has(wordKey(w))))].slice(0, SPEAK_ROUND_WORDS)
    if (pick.length < SPEAK_ROUND_MIN) return null
    return {
      id: uid(`speak-words:${pick[0].id}`), type: 'speak-words', phase: 'vocab', attempt: 0,
      words: pick.map((w) => ({ wordId: w.id, hanzi: hanziText(w), pinyin: displayPinyin(w), english: w.english })),
    }
  }

  /** Puts the round right after the vocabulary part (its last step); left out when the plan has none. */
  function placeRound(plan: PlanStep[], round: Ex<'speak-words'> | null): PlanStep[] {
    if (!round) return plan
    let last = -1
    plan.forEach((s, i) => { if (s.phase === 'vocab') last = i })
    if (last < 0) return plan
    return [...plan.slice(0, last + 1), round, ...plan.slice(last + 1)]
  }

  const builders: Record<Block, () => PlanStep[]> = { vocab: vocabBlock, write: writeBlock, dialogue: dialogueBlock, grammar: grammarBlock, speak: speakBlock }
  // Blocks are built in the default order (not flow order) so the rng stream does not depend on flow.
  const built = {} as Record<Block, PlanStep[]>
  // The dialogue is always heard first (goals card, then the whole conversation), whatever the flow.
  const lead = flow.includes('dialogue') ? introBlock() : []
  for (const b of DEFAULT_FLOW) built[b] = flow.includes(b) ? builders[b]() : []
  let plan = [...lead, ...flow.flatMap((b) => built[b])]
  // A repeated block name in flow must not repeat its steps (ids are unique within a plan).
  plan = plan.filter((s, i) => plan.findIndex((x) => x.id === s.id) === i)

  // Speak-line steps are part of the exercise budget: room is kept for them, and they are placed last.
  const wantAll = ctx.speakAvailable && flow.includes('speak') ? Math.max(0, cfg.speakLines ?? SPEAK_LINES) : 0
  // One of the speaking questions is the "Say it in Chinese" round (only with speech recognition and a vocabulary part).
  const round = wantAll > 0 && ctx.recognizeAvailable && flow.includes('vocab') && plan.some((s) => s.phase === 'vocab') ? speakRound() : null
  const want = Math.max(0, wantAll - (round ? 1 : 0))
  const allCands = want ? speakCands() : []
  const extra = speakStretch(allCands, want)
  const cands = allCands.filter((c) => hanziLength(c.hanzi) <= MAX_SPEAK_SYLLABLES_LATE + extra)
  const nSpeak = Math.min(want, cands.length)
  plan = trim(plan, Math.max(0, max - nSpeak - (round ? 1 : 0)), authored, rng)
  plan = separate(plan)
  plan = spreadAudio(plan)
  return placeSpeak(placeRound(plan, round), cands, nSpeak, extra, round)
}

// ------------------------------------------------------------ post-processing

/** Trim bucket: audio word-order is counted apart from text word-order so listening survives. */
function bucket(s: PlanStep): string {
  return s.type === 'word-order' && 'audio' in s.prompt ? 'word-order-audio' : s.type
}

/** Fewest steps of a type that a trim leaves (when the plan has that many). Unlisted types: 1. */
const TRIM_FLOOR: Record<string, number> = {
  'vocab-choice': 4, 'listen-pick': 2, comprehension: 2, 'word-order-audio': 1, 'word-order': 2, cloze: 2, 'speak-line': 2,
}
/** Extra weight so these go first when two types have a similar surplus. */
const TRIM_BIAS: Record<string, number> = { 'vocab-choice': 4, 'match-pairs': 1 }

/**
 * Drops generated exercises until at most `max` remain (a new word's drill steps are not counted and never dropped: the
 * budget is for everything else, so a lesson with many new words runs longer by two quick questions per word). Each type present keeps a floor
 * (TRIM_FLOOR); the surplus comes off the most over-represented type (vocab-choice first),
 * at random. Only when every type is at its floor does
 * the floor give way, using the same rule with floor 1 and then the same rule.
 */
function trim(plan: PlanStep[], max: number, keep: ReadonlySet<PlanStep>, rng: Rng): PlanStep[] {
  let count = plan.filter((s) => !isTeach(s) && !isWrite(s) && !isDrill(s)).length
  if (count <= max) return plan
  const drop = new Set<number>()
  const byType = new Map<string, number[]>()
  plan.forEach((s, i) => {
    if (isTeach(s) || isWrite(s) || isDrill(s) || keep.has(s)) return
    const k = bucket(s)
    byType.set(k, [...(byType.get(k) ?? []), i])
  })
  // Authored steps of a type count toward its floor.
  const total = new Map<string, number>()
  for (const s of plan) if (!isTeach(s) && !isWrite(s) && !isDrill(s)) total.set(bucket(s), (total.get(bucket(s)) ?? 0) + 1)
  const left = new Map(total)
  const dropOne = (floorOf: (k: string) => number): boolean => {
    let best: string | null = null, bestScore = -Infinity
    for (const [k, idx] of byType) {
      const surplus = (left.get(k) ?? 0) - floorOf(k)
      if (surplus <= 0 || !idx.length) continue
      const score = surplus + (TRIM_BIAS[k] ?? 0)
      if (score > bestScore) { best = k; bestScore = score }
    }
    if (best === null) return false
    const idx = byType.get(best)!
    // Which one goes is random (so each run keeps a different subset), sparing the first and last of a type when it has 3 or more.
    const pick = idx.length >= 3 ? 1 + Math.floor(rng() * (idx.length - 2)) : Math.floor(rng() * idx.length)
    drop.add(idx[pick])
    idx.splice(pick, 1)
    left.set(best, (left.get(best) ?? 0) - 1)
    count--
    return true
  }
  while (count > max && dropOne((k) => Math.min(TRIM_FLOOR[k] ?? 1, total.get(k) ?? 0))) { /* keep dropping */ }
  while (count > max && dropOne(() => 1)) { /* floors give way */ }
  while (count > max && dropOne(() => 0)) { /* last resort */ }
  return plan.filter((_, i) => !drop.has(i))
}

/** Exclusive end of the run of exercises (same phase, no teaching card) that starts at or contains `i`. */
function segmentEnd(p: PlanStep[], i: number): number {
  let j = i + 1
  while (j < p.length && !isTeach(p[j]) && !isDrill(p[j]) && p[j].phase === p[i].phase) j++
  return j
}

const clash = (p: PlanStep[], a: number) => (a >= 0 && a + 1 < p.length && !isTeach(p[a]) && !isWrite(p[a]) && !isDrill(p[a]) && !isDrill(p[a + 1]) && p[a].type === p[a + 1].type ? 1 : 0)
const clashes = (p: PlanStep[], lo: number, hi: number) => {
  let n = 0
  for (let a = Math.max(0, lo); a <= hi; a++) n += clash(p, a)
  return n
}

/**
 * Swaps neighbours so no two steps of one type touch, where the lesson has
 * something else to put between them. Steps never cross a teaching card or a
 * phase change, so an exercise can never move ahead of its introduction.
 */
function separate(plan: PlanStep[]): PlanStep[] {
  const p = plan.slice()
  for (let i = 1; i < p.length; i++) {
    if (!clash(p, i - 1)) continue
    const end = segmentEnd(p, i)
    for (let j = i + 1; j < end; j++) {
      const before = clashes(p, i - 1, j)
      ;[p[i], p[j]] = [p[j], p[i]]
      if (clashes(p, i - 1, j) < before) break
      ;[p[i], p[j]] = [p[j], p[i]]
    }
    // Nothing later helped (the tail of a segment): try swapping with an earlier step of the same segment.
    if (!clash(p, i - 1)) continue
    let start = i
    while (start > 0 && !isTeach(p[start - 1]) && !isDrill(p[start - 1]) && p[start - 1].phase === p[i].phase) start--
    for (let j = i - 2; j >= start; j--) {
      const before = clashes(p, j - 1, i)
      ;[p[i], p[j]] = [p[j], p[i]]
      if (clashes(p, j - 1, i) < before) break
      ;[p[i], p[j]] = [p[j], p[i]]
    }
  }
  return p
}

/** Pulls a spoken step forward when 6 silent exercises in a row have gone by. */
function spreadAudio(plan: PlanStep[]): PlanStep[] {
  const p = plan.slice()
  let run = 0
  for (let i = 0; i < p.length; i++) {
    if (isTeach(p[i]) || isWrite(p[i]) || isDrill(p[i]) || isAudioStep(p[i])) {
      run = 0
      continue
    }
    if (++run <= 6) continue
    const end = segmentEnd(p, i)
    const j = p.findIndex((s, k) => k > i && k < end && isAudioStep(s) && s.type !== p[i - 1].type && s.type !== p[i].type)
    if (j > i) {
      const [s] = p.splice(j, 1)
      p.splice(i, 0, s)
      run = 0
    }
  }
  return p
}

// -------------------------------------------------------------- reshuffle

/** A copy of an exercise with its choices in a new order (for a requeued retry), same answer. */
export function reshuffle(step: ExerciseStep, rng: Rng): ExerciseStep {
  const again = <T>(xs: readonly T[]): T[] => {
    let out = shuffle(rng, xs)
    for (let t = 0; t < 4 && xs.length > 1 && out.every((x, i) => x === xs[i]); t++) out = shuffle(rng, xs)
    return out
  }
  switch (step.type) {
    case 'vocab-choice':
    case 'translate-choice':
    case 'cloze':
      return { ...step, options: again(step.options) }
    case 'word-order':
      return { ...step, bank: again(step.bank) }
    case 'match-pairs':
      return { ...step, pairs: again(step.pairs) }
    case 'listen-pick': {
      const correct = step.options[step.answerIndex]
      const options = again(step.options)
      return { ...step, options, answerIndex: options.indexOf(correct) }
    }
    case 'comprehension': {
      const correct = step.options[step.answerIndex]
      const options = again(step.options)
      return { ...step, options, answerIndex: options.indexOf(correct) }
    }
    case 'speak-line':
    case 'speak-words':
      return { ...step }
  }
}
