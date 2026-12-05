// Guided-lesson step runner: a pure, serializable reducer (no React, no IO, no clock, no Math.random).
// Teach cards run ungraded; wrong exercise steps are requeued at the end, reshuffled, up to MAX_RETRIES times.
// "Fix your mistakes": every requeued copy at the end is numbered (step.fix = 1, 2, ...) and makes up a section after all
// regular steps; when its first step comes up an ungraded card (RunState.fixIntro) introduces it, once per run. A copy
// missed again goes to the end of the section (a new number). A new word's drill step missed on its first showing comes
// back once right after the feedback (it teaches the word); whatever that repeat gives, the word is also asked in the
// section (a wrong repeat requeues as usual; a right one adds a follow-up copy, see isDrillRepeat). So a drill is still
// shown at most 1 + MAX_RETRIES times, and XP per answer stays xpFor's (the follow-up pays the retry rate).
// All randomness derives from RunState.seed + RunState.shuffles, so a run replays identically from its actions.
// Exports: RunPhase, RunVerdict, StepResult, RunState, RunAction, RunSummary, InitOptions,
// WriteProgress, WriteCharResult, writePosition, isTeachStep, isExerciseStep, isWriteStep, repeatsAtOnce, fixLeft, initRun, runReducer, reshuffleForRetry, summarize.
// "Almost": the first nearly right answer (verdict.almost) on a showing of a pinyin-line or word-order step records
// nothing and sets status 'almost'; TRY_AGAIN asks it again and that answer is graded as usual (a right one is a normal
// right answer with its normal XP; a wrong one, almost or not, costs a heart and requeues as any wrong answer).
// Writing (write-word) steps are graded by completed reps, not right/wrong. A word is written step.reps times, each
// rep being its characters in order; WRITE_REP is ONE finished character write (the next one in that order), stored in
// RunState.partial, and the step resolves when every character has its step.reps reps (one WriteCharResult per
// character POSITION: 謝謝 gives two 謝 results; write XP is still paid once per character). They cost no hearts, are never requeued, can be skipped, and stay out of graded/accuracy/flawless
// (see RunSummary.writing).
import { hashSeed, mulberry32, shuffle, type Rng } from './rng.ts'
import type { ExerciseStep, PlanStep, TeachStep, WriteRep, WriteStep } from './steps.ts'
import {
  HEARTS, MAX_RETRIES, applyRepeatDiscount, bonusXp, heartCostFor, writeXpFor, xpFor,
  type Bonus,
} from './xp.ts'
import { summarizeReps } from './writeScore.ts'
import { writePosition } from './writePos.ts'

export { writePosition }

export type RunPhase = 'teach' | 'practice' | 'out-of-hearts' | 'done'

/** Structural subset of grade.ts's Verdict, so the runner does not depend on it. */
export interface RunVerdict {
  correct: boolean; expected: string; nearMiss?: boolean; mistakes?: number
  /** speak-line: the speech score and whether it earned partial credit (not correct, no heart lost, partial XP). */
  score?: number; partial?: boolean
  /** A wrong answer that was nearly right (grade.ts Verdict.almost): the first one on a showing earns another try. */
  almost?: 'tones' | 'order' | 'shuffled'
}

/** Steps whose nearly right answers get one more try (status 'almost'): pinyin built from tiles, and word order. */
const almostStep = (s: ExerciseStep) => s.type === 'word-order' || (s.type === 'vocab-choice' && s.pick === 'tiles')

export interface StepResult {
  stepId: string
  type: ExerciseStep['type']
  /** The attempt number of the showing that was answered. */
  attempt: number
  correct: boolean
  ms: number
  hintsUsed: boolean
  /** True for a speak-line that earned partial credit: counted as not correct, no heart lost, proportional XP. */
  partial?: true
  /** True when this answer cost a heart. */
  heartLost: boolean
  /** XP awarded for this answer (completion bonuses are separate). */
  xp: number
  /** True when this was wrong and the step will not come back. */
  gaveUp: boolean
  /** True when it was answered in the "Fix your mistakes" section. */
  fix?: true
}

/**
 * A word half written. `reps[i]` are the finished reps of the step's character i. Characters are written in order
 * within a rep, so the position follows from the counts: `rep` full passes are done and `ci` characters of the
 * current pass (the next write is character `ci` of rep `rep` + 1). `rep`/`ci` are stored for readability;
 * `reps` is the source of truth (resume.ts recomputes them).
 */
export interface WriteProgress { stepId: string; rep: number; ci: number; reps: WriteRep[][] }

/** How one character of a write-word step ended: finished (all reps), or skipped. */
export interface WriteCharResult {
  stepId: string
  wordId: string
  char: string
  /** The finished reps in order; [] when skipped. */
  reps: WriteRep[]
  skipped: boolean
  /** >= 3 reps unassisted and mean mistakes per rep <= max(2, the character's stroke allowance) (never true when skipped). */
  qualified: boolean
  /** Any rep used the stroke demo. */
  assisted: boolean
  /** XP this character earned (XP_WRITE_CHAR, or 0: unqualified, skipped, or already paid today). */
  xp: number
}

export interface RunState {
  phase: RunPhase
  /** Immutable, in order. */
  plan: PlanStep[]
  /** Steps still to show; the head is the current one while status is shown. */
  queue: PlanStep[]
  current: PlanStep | null
  /**
   * 'almost': the answer to the current step was nearly right (verdict.almost) and this showing had not had its second
   * chance yet: nothing is recorded (no heart, no result, no XP), the "So close!" sheet shows, and TRY_AGAIN asks the
   * same step again.
   */
  status: 'asking' | 'feedback' | 'almost'
  verdict: RunVerdict | null
  /**
   * True once the current showing of a step used its "almost" second chance (its next answer is graded as it is).
   * Reset when the run moves to another step. Optional: runs saved before this have none (= false).
   */
  almostUsed?: boolean
  /**
   * The "almost" answer of this showing was given with a hint taken ("Show text"): the second try earns no XP either,
   * even though the step is shown afresh. Only read while `almostUsed`. Optional (older saved runs: false).
   */
  almostHinted?: boolean
  /**
   * Hearts left, a cracked one still counting: maxHearts - floor(mistakes / 2). Never Infinity (not JSON-safe): when hearts do
   * not apply, `heartsEnabled` is false.
   */
  hearts: number
  /**
   * Mistakes made that cost a heart. Every heart has two states: the first mistake on it CRACKS it, the next BREAKS it, so
   * a run allows 2 * maxHearts mistakes (ten with the usual five hearts). Heart i = floor(mistakes / 2) is the cracked one
   * when mistakes is odd; the hearts before it are broken. Saved runs from before this have no field: resume.ts derives
   * mistakes = 2 * (maxHearts - hearts), so N hearts left stay N whole hearts.
   */
  mistakes: number
  maxHearts: number
  /** False when hearts are off in Settings or after "continue without hearts". */
  heartsEnabled: boolean
  /** True only when the student chose "continue without hearts" (kills bonus XP). */
  heartsOff: boolean
  /** Exercise steps initially plus requeued copies. */
  total: number
  /** Exercise steps finished (correctly, or given up, or skipped). */
  resolved: number
  /** 0-1, never decreases. */
  progress: number
  results: StepResult[]
  /** Number of speak-line steps skipped (mic unavailable). Writing skips are counted in `writes`, not here. */
  skipped: number
  /** The write-word step in progress, or null. Survives save/resume. */
  partial: WriteProgress | null
  /** Finished and skipped characters of write-word steps, in order (a word step adds one entry per character). */
  writes: WriteCharResult[]
  /** "Skip the rest of the writing" was chosen: no further write-word steps are shown. */
  skipWriting: boolean
  /** Characters that already earned write XP today (from the mastery rows) or in this run: they earn none. */
  writeXpPaid: string[]
  /** Number of RESTART_EXERCISES taken. */
  restarts: number
  /** Raw XP: answers plus completion bonuses, before the repeat-day discount (see summarize). */
  xp: number
  bonus: Bonus
  /** Earlier runs of this lesson today (true = 1); scales XP via repeatFactor. */
  repeatToday: boolean | number
  startedAt: number
  finishedAt: number | null
  seed: number
  /** How many shuffle streams have been drawn; with `seed` this fixes all later randomness. */
  shuffles: number
  /**
   * "Fix your mistakes" section: copies numbered so far (the highest step.fix), whether the section has started, and
   * whether its ungraded opening card is up now (shown before `current`, the section's first step: CONTINUE closes it;
   * no answer, skip or write counts while it is up). Optional: runs saved before the section have none (resume.ts).
   */
  fixTotal?: number
  fixStarted?: boolean
  fixIntro?: boolean
}

export type RunAction =
  | { type: 'CONTINUE'; now?: number }
  | { type: 'ANSWER'; result: { correct: boolean; ms: number; verdict: RunVerdict; heartCost?: 0 | 1; hintsUsed?: boolean }; now?: number }
  | { type: 'RESTART_EXERCISES' }
  | { type: 'CONTINUE_WITHOUT_HEARTS' }
  | { type: 'SKIP'; now?: number; /** write-word only: also drop every later write-word step. */ rest?: boolean }
  /** One finished character write of the current write-word step (characters go in word order, rep by rep). The step resolves (status 'feedback') with its last one. */
  | { type: 'WRITE_REP'; mistakes: number; assisted: boolean; /** The character's stroke count, when known. */ strokes?: number; now?: number }
  /** After "So close!" (status 'almost'): ask the same step again; its next answer is graded normally. */
  | { type: 'TRY_AGAIN' }

export interface InitOptions {
  seed: number
  /** Epoch ms; passed in so the reducer stays pure. */
  now: number
  /** Default true. False: hearts never decrease and the hearts UI can be hidden. Bonuses still apply. */
  hearts?: boolean
  /** Default HEARTS (5). */
  maxHearts?: number
  /** Earlier runs of this lesson today: 50% XP, then 25%, then 0 (applied in summarize). true = one. */
  repeatToday?: boolean | number
  /** Characters whose write XP was already paid today (mastery row lastXpDay === today). */
  writeXpPaid?: readonly string[]
}

export function isTeachStep(s: PlanStep): s is TeachStep {
  return s.type === 'intro-vocab' || s.type === 'intro-text' || s.type === 'intro-grammar' || s.type === 'dialogue'
}

export function isWriteStep(s: PlanStep): s is WriteStep {
  return s.type === 'write-word'
}

/** A graded exercise (not a teach card, not a write-word step). */
export function isExerciseStep(s: PlanStep): s is ExerciseStep {
  return !isTeachStep(s) && !isWriteStep(s)
}

/** Anything the student works through: exercises and write steps. These make up total/resolved/progress. */
const isTask = (s: PlanStep) => !isTeachStep(s)

/** A new word's drill on its first showing: a wrong answer brings it back at once (the next screen), not in the section. */
export function repeatsAtOnce(s: PlanStep): boolean {
  return s.type === 'vocab-choice' && !!s.drill && !s.fix && s.attempt === 0
}

/** The at-once repeat of a missed drill: answered right, the word still comes back in the section. */
function isDrillRepeat(s: PlanStep): boolean {
  return s.type === 'vocab-choice' && !!s.drill && !s.fix && s.attempt > 0
}

/** Steps asked in the "Fix your mistakes" section that are still to come (the current one included). */
export function fixLeft(state: Pick<RunState, 'queue'>): number {
  return state.queue.filter((s) => !!s.fix).length
}

/** The section's fields when the run moves on to `next`: its first step opens the section with the card. */
function enter(state: RunState, next: PlanStep | null): Pick<RunState, 'fixStarted' | 'fixIntro'> {
  if (next?.fix && !state.fixStarted) return { fixStarted: true, fixIntro: true }
  return { fixStarted: state.fixStarted ?? false, fixIntro: false }
}

// ---- reshuffling ---------------------------------------------------------

/** Shuffle, retrying a few times so the order differs from the input when it can. */
function reorder<T>(rng: Rng, xs: readonly T[]): T[] {
  let out = shuffle(rng, xs)
  for (let i = 0; i < 4 && xs.length > 1 && xs.every((x, j) => x === out[j]); i++) out = shuffle(rng, xs)
  return out
}

/** Same step with options/bank/pairs in a new order so a position cannot be memorized. Answer is preserved. */
export function reshuffleForRetry(step: ExerciseStep, rng: Rng): ExerciseStep {
  switch (step.type) {
    case 'vocab-choice':
    case 'cloze':
    case 'translate-choice':
      return { ...step, options: reorder(rng, step.options) }
    case 'comprehension': {
      const idx = reorder(rng, step.options.map((_, i) => i))
      return { ...step, options: idx.map(i => step.options[i]), answerIndex: idx.indexOf(step.answerIndex) }
    }
    case 'listen-pick': {
      const idx = reorder(rng, step.options.map((_, i) => i))
      return { ...step, options: idx.map(i => step.options[i]), answerIndex: idx.indexOf(step.answerIndex) }
    }
    case 'word-order':
      return { ...step, bank: reorder(rng, step.bank) }
    case 'match-pairs':
      return { ...step, pairs: reorder(rng, step.pairs) }
    case 'speak-line':
    case 'speak-words':
      return step
  }
}

/** Draws one fresh deterministic stream and records that it was used. */
function draw(state: RunState): [Rng, RunState] {
  return [mulberry32(hashSeed('lesson-run', state.seed, state.shuffles)), { ...state, shuffles: state.shuffles + 1 }]
}

// ---- init ----------------------------------------------------------------

export function initRun(plan: readonly PlanStep[], opts: InitOptions): RunState {
  const maxHearts = opts.maxHearts ?? HEARTS
  const steps = plan.slice()
  const first = steps[0] ?? null
  const base: RunState = {
    phase: first && isTeachStep(first) ? 'teach' : 'practice',
    plan: steps,
    queue: steps.slice(),
    current: first,
    status: 'asking',
    verdict: null,
    almostUsed: false,
    hearts: maxHearts,
    mistakes: 0,
    maxHearts,
    heartsEnabled: opts.hearts ?? true,
    heartsOff: false,
    total: steps.filter(isTask).length,
    resolved: 0,
    progress: 0,
    results: [],
    skipped: 0,
    partial: null,
    writes: [],
    skipWriting: false,
    writeXpPaid: [...(opts.writeXpPaid ?? [])],
    restarts: 0,
    xp: 0,
    bonus: { completion: 0, flawless: 0 },
    repeatToday: opts.repeatToday ?? false,
    startedAt: opts.now,
    finishedAt: null,
    seed: opts.seed >>> 0,
    shuffles: 0,
    fixTotal: 0,
    fixStarted: false,
    fixIntro: false,
  }
  return first ? base : finish(base, opts.now)
}

// ---- helpers -------------------------------------------------------------

function ratio(resolved: number, total: number): number {
  return total > 0 ? Math.min(1, resolved / total) : 0
}

function wrongCount(state: RunState): number {
  return state.results.filter(r => !r.correct).length
}

function isFlawless(state: RunState): boolean {
  return wrongCount(state) === 0 && state.restarts === 0 && state.hearts === state.maxHearts
}

function finish(state: RunState, now?: number): RunState {
  const bonus = state.total > 0
    ? bonusXp({ flawless: isFlawless(state), heartsOff: state.heartsOff })
    : { completion: 0, flawless: 0 }
  return {
    ...state,
    phase: 'done',
    queue: [],
    current: null,
    status: 'asking',
    verdict: null,
    almostUsed: false,
    fixIntro: false,
    progress: state.total > 0 ? 1 : state.progress,
    bonus,
    xp: state.xp + bonus.completion + bonus.flawless,
    finishedAt: now ?? state.startedAt,
  }
}

/** Drop the head of the queue and move to the next item (or finish). */
function advance(state: RunState, now?: number): RunState {
  const queue = state.queue.slice(1)
  const next = queue[0] ?? null
  if (!next) return finish({ ...state, queue, partial: null }, now)
  const phase: RunPhase = state.phase === 'teach' && isTeachStep(next) ? 'teach' : 'practice'
  return { ...state, queue, current: next, phase, status: 'asking', verdict: null, partial: null, almostUsed: false, ...enter(state, next) }
}

// ---- reducer -------------------------------------------------------------

export function runReducer(state: RunState, action: RunAction): RunState {
  switch (action.type) {
    case 'CONTINUE': {
      const cur = state.current
      if (state.phase === 'done' || state.phase === 'out-of-hearts' || !cur) return state
      // The section's opening card: Continue shows its first step.
      if (state.fixIntro) return { ...state, fixIntro: false }
      if (isTeachStep(cur)) return advance(state, action.now)
      if (state.status !== 'feedback') return state
      const next = advance(state, action.now)
      if (next.phase === 'done') return next
      // Hearts ran out on the answer just acknowledged: pause for the restart/continue choice (the section's card, if
      // its first step is next, waits for CONTINUE_WITHOUT_HEARTS).
      if (state.heartsEnabled && state.hearts <= 0) {
        return { ...next, phase: 'out-of-hearts', current: null, status: 'asking', verdict: null, fixStarted: state.fixStarted ?? false, fixIntro: false }
      }
      return next
    }

    case 'ANSWER': {
      const step = state.current
      if (!step || !isExerciseStep(step) || state.status !== 'asking' || state.phase !== 'practice' || state.fixIntro) return state
      const { correct, ms, verdict } = action.result
      // Nearly right, and this showing has not had its second chance: nothing counts yet, the step is asked again.
      if (!correct && verdict.almost && !state.almostUsed && almostStep(step)) {
        return { ...state, status: 'almost', verdict, almostUsed: true, almostHinted: action.result.hintsUsed ?? false }
      }
      // A hint taken on the "almost" try of this showing still counts on its second try.
      const hintsUsed = (action.result.hintsUsed ?? false) || (!!state.almostUsed && !!state.almostHinted)
      const cap = heartCostFor(step)
      const cost = !correct && state.heartsEnabled ? Math.min(action.result.heartCost ?? cap, cap) : 0
      const speaking = step.type === 'speak-line' || step.type === 'speak-words'
      const canRetry = !correct && !speaking && step.attempt < MAX_RETRIES
      const gaveUp = !correct && !canRetry
      // A partly credited speak-line is not correct (it is not a pass) but still pays proportional XP; it never costs a heart (cap is 0).
      const partial = !correct && speaking && verdict.partial === true && verdict.score !== undefined
      const xp = correct || partial ? xpFor(step, step.attempt, hintsUsed, verdict.score) : 0

      // The at-once repeat of a missed drill, answered right: the word was missed, so it is asked once more in the section.
      const followUp = correct && isDrillRepeat(step) && step.attempt < MAX_RETRIES
      const again = canRetry || followUp

      let next: RunState = state
      let queue = state.queue
      let total = state.total
      let fixTotal = state.fixTotal ?? 0
      if (again) {
        const [rng, drawn] = draw(state)
        next = drawn
        if (canRetry && repeatsAtOnce(step)) {
          // A just-introduced word's drill repeats right away (the next card).
          const copy = reshuffleForRetry({ ...step, attempt: step.attempt + 1 }, rng)
          queue = [queue[0], copy, ...queue.slice(1)]
        } else {
          // Everything else goes to the end: the "Fix your mistakes" section, numbered in the order it will be asked.
          fixTotal += 1
          const copy = reshuffleForRetry({ ...step, attempt: step.attempt + 1, fix: fixTotal }, rng)
          queue = [...queue, copy]
        }
        total += 1
      }
      const mistakes = state.mistakes + (cost > 0 ? 1 : 0)
      const resolved = state.resolved + (again ? 0 : 1)
      const result: StepResult = {
        stepId: step.id, type: step.type, attempt: step.attempt, correct, ms, hintsUsed,
        heartLost: cost > 0, xp, gaveUp,
        ...(partial ? { partial: true as const } : {}),
        ...(step.fix ? { fix: true as const } : {}),
      }
      return {
        ...next,
        queue,
        total,
        fixTotal,
        resolved,
        progress: Math.max(state.progress, ratio(resolved, total)),
        mistakes,
        hearts: Math.max(0, state.maxHearts - Math.floor(mistakes / 2)),
        xp: state.xp + xp,
        results: [...state.results, result],
        status: 'feedback',
        verdict,
      }
    }

    case 'TRY_AGAIN': {
      if (state.status !== 'almost' || state.phase !== 'practice') return state
      return { ...state, status: 'asking', verdict: null }
    }

    case 'WRITE_REP': {
      const step = state.current
      if (!step || !isWriteStep(step) || state.status !== 'asking' || state.phase !== 'practice' || !step.chars.length || state.fixIntro) return state
      const rep: WriteRep = { mistakes: Math.max(0, Math.round(Number.isFinite(action.mistakes) ? action.mistakes : 0)), assisted: !!action.assisted }
      if (typeof action.strokes === 'number' && Number.isFinite(action.strokes) && action.strokes > 0) rep.strokes = Math.round(action.strokes)
      const n = step.chars.length
      const before = state.partial && state.partial.stepId === step.id && state.partial.reps.length === n ? state.partial.reps : step.chars.map((): WriteRep[] => [])
      const { rep: passes, ci } = writePosition(before)
      const reps = before.map((r, i) => (i === ci ? [...r, rep] : r))
      if (passes * n + ci + 1 < step.reps * n) {
        const at = writePosition(reps)
        return { ...state, partial: { stepId: step.id, rep: at.rep, ci: at.ci, reps } }
      }
      const paid = [...state.writeXpPaid]
      const results: WriteCharResult[] = step.chars.map((char, i) => {
        const done = summarizeReps(reps[i])
        const xp = writeXpFor(done.qualified, paid.includes(char))
        if (xp > 0) paid.push(char)
        return { stepId: step.id, wordId: step.wordId, char, reps: reps[i], skipped: false, qualified: done.qualified, assisted: done.assisted, xp }
      })
      const resolved = state.resolved + 1
      const xp = results.reduce((t, r) => t + r.xp, 0)
      return {
        ...state,
        partial: null,
        writes: [...state.writes, ...results],
        writeXpPaid: paid,
        resolved,
        progress: Math.max(state.progress, ratio(resolved, state.total)),
        xp: state.xp + xp,
        status: 'feedback',
        verdict: null,
      }
    }

    case 'SKIP': {
      const step = state.current
      if (state.fixIntro) return state
      if (step && isWriteStep(step) && state.status === 'asking' && state.phase === 'practice') {
        const skip = (st: WriteStep): WriteCharResult[] => st.chars.map((char) => ({
          stepId: st.id, wordId: st.wordId, char, reps: [], skipped: true, qualified: false, assisted: false, xp: 0,
        }))
        const rest = action.rest ? state.queue.slice(1).filter(isWriteStep) : []
        const dropped = new Set<PlanStep>(rest)
        const resolved = state.resolved + 1 + rest.length
        const next: RunState = {
          ...state,
          queue: state.queue.filter((q) => !dropped.has(q)),
          writes: [...state.writes, ...skip(step), ...rest.flatMap(skip)],
          skipWriting: state.skipWriting || !!action.rest,
          resolved,
          progress: Math.max(state.progress, ratio(resolved, state.total)),
        }
        return advance(next, action.now)
      }
      if (!step || (step.type !== 'speak-line' && step.type !== 'speak-words') || state.status !== 'asking' || state.phase !== 'practice') return state
      const resolved = state.resolved + 1
      const skipped: RunState = {
        ...state, resolved, skipped: state.skipped + 1,
        progress: Math.max(state.progress, ratio(resolved, state.total)),
      }
      return advance(skipped, action.now)
    }

    case 'RESTART_EXERCISES': {
      if (state.phase !== 'out-of-hearts') return state
      const [rng, drawn] = draw(state)
      const fresh = shuffle(rng, state.plan.filter(isExerciseStep).map(s => ({ ...s, attempt: 0 })))
      // Write steps not yet finished or skipped come after the exercises (their order is the plan's).
      const writeDone = new Set(state.writes.map(w => w.stepId))
      const queue: PlanStep[] = [
        ...fresh.map(s => reshuffleForRetry(s, rng)),
        ...state.plan.filter(isWriteStep).filter(w => !writeDone.has(w.id) && !state.skipWriting).map(w => ({ ...w, attempt: 0 })),
      ]
      const first = queue[0] ?? null
      return {
        ...drawn,
        phase: first ? 'practice' : 'done',
        queue,
        current: first,
        status: 'asking',
        verdict: null,
        almostUsed: false,
        hearts: state.maxHearts,
        mistakes: 0,
        total: queue.length,
        resolved: 0,
        results: [],
        skipped: 0,
        partial: null,
        restarts: state.restarts + 1,
        xp: state.writes.reduce((n, w) => n + w.xp, 0),
        // A fresh start: no mistakes to fix yet.
        fixTotal: 0,
        fixStarted: false,
        fixIntro: false,
        // progress is deliberately kept: it never goes backwards.
      }
    }

    case 'CONTINUE_WITHOUT_HEARTS': {
      if (state.phase !== 'out-of-hearts') return state
      const first = state.queue[0] ?? null
      if (!first) return finish({ ...state, heartsEnabled: false, heartsOff: true })
      return {
        ...state, heartsEnabled: false, heartsOff: true,
        phase: 'practice', current: first, status: 'asking', verdict: null, almostUsed: false, ...enter(state, first),
      }
    }
  }
}

// ---- summary -------------------------------------------------------------

export interface RunSummary {
  completed: boolean
  /** Distinct exercise steps that were answered at least once and not skipped. */
  graded: number
  firstTryCorrect: number
  /** firstTryCorrect / graded; 0 when nothing was graded. */
  accuracy: number
  wrongAnswers: number
  /** Step ids that ended wrong (never answered correctly). */
  gaveUp: string[]
  /** Step ids that had at least one wrong answer, including ones later fixed. */
  missed: string[]
  skipped: number
  /** Handwriting, counted per character: kept out of graded, accuracy, flawless and wrongAnswers. */
  writing: { done: number; qualified: number; skipped: number; /** Raw XP earned by qualified characters (before the repeat discount; included in xp). */ xp: number; characters: WriteCharResult[] }
  restarts: number
  heartsLeft: number
  /** Mistakes that cost half a heart each, and the tries left (2 * maxHearts - mistakes). */
  mistakes: number
  triesLeft: number
  heartsLost: number
  heartsEnabled: boolean
  heartsOff: boolean
  flawless: boolean
  /** Final XP after bonuses and the repeat-day discount. */
  xp: number
  xpBreakdown: { answers: number; completion: number; flawless: number; repeatDiscount: number }
  durationMs: number
  resolved: number
  total: number
  /** "Fix your mistakes": distinct questions answered in the section, and how many of them ended right. */
  fixes: { total: number; fixed: number }
}

function fixesOf(results: readonly StepResult[]): RunSummary['fixes'] {
  const last = new Map<string, boolean>()
  for (const r of results) if (r.fix) last.set(r.stepId, r.correct)
  return { total: last.size, fixed: [...last.values()].filter(Boolean).length }
}

export function summarize(state: RunState): RunSummary {
  const first = state.results.filter(r => r.attempt === 0)
  const firstTryCorrect = first.filter(r => r.correct && !r.hintsUsed).length
  const answersXp = state.results.reduce((n, r) => n + r.xp, 0)
  const raw = state.xp
  const final = applyRepeatDiscount(raw, state.repeatToday)
  const uniq = (xs: string[]) => [...new Set(xs)]
  return {
    completed: state.phase === 'done',
    graded: first.length,
    firstTryCorrect,
    accuracy: first.length > 0 ? firstTryCorrect / first.length : 0,
    wrongAnswers: wrongCount(state),
    gaveUp: uniq(state.results.filter(r => r.gaveUp).map(r => r.stepId)),
    missed: uniq(state.results.filter(r => !r.correct).map(r => r.stepId)),
    skipped: state.skipped,
    writing: {
      done: state.writes.filter(w => !w.skipped).length,
      qualified: state.writes.filter(w => w.qualified).length,
      skipped: state.writes.filter(w => w.skipped).length,
      xp: state.writes.reduce((n, w) => n + w.xp, 0),
      characters: state.writes,
    },
    restarts: state.restarts,
    heartsLeft: state.hearts,
    mistakes: state.mistakes,
    triesLeft: Math.max(0, 2 * state.maxHearts - state.mistakes),
    heartsLost: state.results.filter(r => r.heartLost).length,
    heartsEnabled: state.heartsEnabled,
    heartsOff: state.heartsOff,
    flawless: isFlawless(state),
    xp: final,
    xpBreakdown: {
      answers: answersXp,
      completion: state.bonus.completion,
      flawless: state.bonus.flawless,
      repeatDiscount: final - raw,
    },
    durationMs: Math.max(0, (state.finishedAt ?? state.startedAt) - state.startedAt),
    resolved: state.resolved,
    total: state.total,
    fixes: fixesOf(state.results),
  }
}
