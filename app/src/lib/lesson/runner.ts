// Guided-lesson step runner: a pure, serializable reducer (no React, no IO, no clock, no Math.random).
// Teach cards run ungraded; wrong exercise steps are requeued at the end, reshuffled, up to MAX_RETRIES times.
// All randomness derives from RunState.seed + RunState.shuffles, so a run replays identically from its actions.
// Exports: RunPhase, RunVerdict, StepResult, RunState, RunAction, RunSummary, InitOptions,
// isTeachStep, isExerciseStep, initRun, runReducer, reshuffleForRetry, summarize.
import { hashSeed, mulberry32, shuffle, type Rng } from './rng.ts'
import type { ExerciseStep, PlanStep, TeachStep } from './steps.ts'
import {
  HEARTS, MAX_RETRIES, applyRepeatDiscount, bonusXp, heartCostFor, xpFor,
  type Bonus,
} from './xp.ts'

export type RunPhase = 'teach' | 'practice' | 'out-of-hearts' | 'done'

/** Structural subset of grade.ts's Verdict, so the runner does not depend on it. */
export interface RunVerdict { correct: boolean; expected: string; nearMiss?: boolean; mistakes?: number }

export interface StepResult {
  stepId: string
  type: ExerciseStep['type']
  /** The attempt number of the showing that was answered. */
  attempt: number
  correct: boolean
  ms: number
  hintsUsed: boolean
  /** True when this answer cost a heart. */
  heartLost: boolean
  /** XP awarded for this answer (completion bonuses are separate). */
  xp: number
  /** True when this was wrong and the step will not come back. */
  gaveUp: boolean
}

export interface RunState {
  phase: RunPhase
  /** Immutable, in order. */
  plan: PlanStep[]
  /** Steps still to show; the head is the current one while status is shown. */
  queue: PlanStep[]
  current: PlanStep | null
  status: 'asking' | 'feedback'
  verdict: RunVerdict | null
  /** Hearts left. Never Infinity (not JSON-safe): when hearts do not apply, `heartsEnabled` is false. */
  hearts: number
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
  /** Number of speak-line steps skipped (mic unavailable). */
  skipped: number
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
}

export type RunAction =
  | { type: 'CONTINUE'; now?: number }
  | { type: 'ANSWER'; result: { correct: boolean; ms: number; verdict: RunVerdict; heartCost?: 0 | 1; hintsUsed?: boolean }; now?: number }
  | { type: 'RESTART_EXERCISES' }
  | { type: 'CONTINUE_WITHOUT_HEARTS' }
  | { type: 'SKIP'; now?: number }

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
}

export function isTeachStep(s: PlanStep): s is TeachStep {
  return s.type === 'intro-vocab' || s.type === 'intro-text' || s.type === 'intro-grammar' || s.type === 'dialogue'
}

export function isExerciseStep(s: PlanStep): s is ExerciseStep {
  return !isTeachStep(s)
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
    hearts: maxHearts,
    maxHearts,
    heartsEnabled: opts.hearts ?? true,
    heartsOff: false,
    total: steps.filter(isExerciseStep).length,
    resolved: 0,
    progress: 0,
    results: [],
    skipped: 0,
    restarts: 0,
    xp: 0,
    bonus: { completion: 0, flawless: 0 },
    repeatToday: opts.repeatToday ?? false,
    startedAt: opts.now,
    finishedAt: null,
    seed: opts.seed >>> 0,
    shuffles: 0,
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
  if (!next) return finish({ ...state, queue }, now)
  const phase: RunPhase = state.phase === 'teach' && isTeachStep(next) ? 'teach' : 'practice'
  return { ...state, queue, current: next, phase, status: 'asking', verdict: null }
}

// ---- reducer -------------------------------------------------------------

export function runReducer(state: RunState, action: RunAction): RunState {
  switch (action.type) {
    case 'CONTINUE': {
      const cur = state.current
      if (state.phase === 'done' || state.phase === 'out-of-hearts' || !cur) return state
      if (isTeachStep(cur)) return advance(state, action.now)
      if (state.status !== 'feedback') return state
      const next = advance(state, action.now)
      if (next.phase === 'done') return next
      // Hearts ran out on the answer just acknowledged: pause for the restart/continue choice.
      if (state.heartsEnabled && state.hearts <= 0) {
        return { ...next, phase: 'out-of-hearts', current: null, status: 'asking', verdict: null }
      }
      return next
    }

    case 'ANSWER': {
      const step = state.current
      if (!step || !isExerciseStep(step) || state.status !== 'asking' || state.phase !== 'practice') return state
      const { correct, ms, verdict } = action.result
      const hintsUsed = action.result.hintsUsed ?? false
      const cap = heartCostFor(step)
      const cost = !correct && state.heartsEnabled ? Math.min(action.result.heartCost ?? cap, cap) : 0
      const canRetry = !correct && step.type !== 'speak-line' && step.attempt < MAX_RETRIES
      const gaveUp = !correct && !canRetry
      const xp = correct ? xpFor(step, step.attempt, hintsUsed) : 0

      let next: RunState = state
      let queue = state.queue
      let total = state.total
      if (canRetry) {
        const [rng, drawn] = draw(state)
        next = drawn
        const copy = reshuffleForRetry({ ...step, attempt: step.attempt + 1 }, rng)
        queue = [...queue, copy]
        total += 1
      }
      const resolved = state.resolved + (canRetry ? 0 : 1)
      const result: StepResult = {
        stepId: step.id, type: step.type, attempt: step.attempt, correct, ms, hintsUsed,
        heartLost: cost > 0, xp, gaveUp,
      }
      return {
        ...next,
        queue,
        total,
        resolved,
        progress: Math.max(state.progress, ratio(resolved, total)),
        hearts: Math.max(0, state.hearts - cost),
        xp: state.xp + xp,
        results: [...state.results, result],
        status: 'feedback',
        verdict,
      }
    }

    case 'SKIP': {
      const step = state.current
      if (!step || step.type !== 'speak-line' || state.status !== 'asking' || state.phase !== 'practice') return state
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
      const queue = fresh.map(s => reshuffleForRetry(s, rng))
      const first = queue[0] ?? null
      return {
        ...drawn,
        phase: first ? 'practice' : 'done',
        queue,
        current: first,
        status: 'asking',
        verdict: null,
        hearts: state.maxHearts,
        total: queue.length,
        resolved: 0,
        results: [],
        skipped: 0,
        restarts: state.restarts + 1,
        xp: 0,
        // progress is deliberately kept: it never goes backwards.
      }
    }

    case 'CONTINUE_WITHOUT_HEARTS': {
      if (state.phase !== 'out-of-hearts') return state
      const first = state.queue[0] ?? null
      if (!first) return finish({ ...state, heartsEnabled: false, heartsOff: true })
      return {
        ...state, heartsEnabled: false, heartsOff: true,
        phase: 'practice', current: first, status: 'asking', verdict: null,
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
  restarts: number
  heartsLeft: number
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
    restarts: state.restarts,
    heartsLeft: state.hearts,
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
  }
}
