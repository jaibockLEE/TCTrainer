// Resume a guided lesson: persistence of the run in progress (Dexie table lessonRuns, kept out of backups).
// Exports: RESUME_VERSION, RESUME_MAX_AGE_MS, ResumeSnapshot, ResumeInfo, freshSeed, linesUsed, progressOf,
// snapshotOf, parseSnapshot, restoreState, resumeInfo, usable, resumeLabel, saveRun, loadRun, lastUsedLines,
// discardRun, listRuns, useSavedRuns, setResumeIntent, getResumeIntent, clearResumeIntent.
// The snapshot is versioned (`v`): to add a field to the saved state, bump RESUME_VERSION only when old
// snapshots cannot be read any more; otherwise make parseSnapshot/restoreState fill a default for the new field.
// Light on purpose (types only from the runner): the lesson page and the Home panel import it.
import { useEffect, useState } from 'react'
import { db, type LessonRunRow } from '../db'
import type { RunState } from './runner'
import type { PlanStep, WriteRep } from './steps'
import { writePosition } from './writePos'
import { LESSON_LOAD } from '../l10n/lesson'

/** Schema version of ResumeSnapshot. A saved run of another version is discarded, never half-read. */
export const RESUME_VERSION = 1
/** A saved run is offered for this long after its last save. */
export const RESUME_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000

/** Everything needed to carry on exactly where the student left. All plain JSON. */
export interface ResumeSnapshot {
  v: typeof RESUME_VERSION
  /** The runner state: plan, queue, current step, hearts, results, seed, shuffles... */
  state: RunState
  /** Lesson XP already written to today's record by the answers so far (the end-of-run bonus subtracts it). */
  recordedXp: number
  /** Lifetime XP when the run began (null if unknown). */
  startXp: number | null
}

/** What the lesson page and the Home panel need to offer a resume. */
export interface ResumeInfo {
  lessonId: string
  savedAt: number
  v: number
  sig: number
  /** Exercises answered so far plus one, and the total. */
  at: number
  of: number
}

/** A fresh random 32-bit seed for a new run (so questions cannot be memorised). */
export function freshSeed(): number {
  const c = globalThis.crypto
  if (c?.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0]
  return Math.floor(Math.random() * 4294967296) >>> 0
}

/** Dialogue line ids a plan's steps are built from: what the next run of the lesson should steer away from. */
export function linesUsed(plan: readonly PlanStep[]): string[] {
  const ids = new Set<string>()
  for (const s of plan) if ('lineId' in s && s.lineId) ids.add(s.lineId)
  return [...ids]
}

// Exercises and write-char steps both count toward "step N of M".
const isExercise = (s: PlanStep) => s.type !== 'intro-vocab' && s.type !== 'intro-text' && s.type !== 'intro-grammar' && s.type !== 'dialogue'

/** Where the run is, for the "step 12 of 36" label (exercise steps; requeued retries count toward the total). */
export function progressOf(state: RunState): { at: number; of: number } {
  const of = Math.max(state.total, state.plan.filter(isExercise).length)
  return { at: Math.min(of, state.resolved + 1), of }
}

/** True once the run has moved past its first screen (worth saving). */
export function hasProgressed(state: RunState): boolean {
  return state.phase !== 'done' && (state.results.length > 0 || state.queue.length < state.plan.length || state.restarts > 0 || state.skipped > 0 || !!state.partial)
}

export function snapshotOf(state: RunState, extras: { recordedXp: number; startXp: number | null }): ResumeSnapshot {
  return { v: RESUME_VERSION, state, recordedXp: extras.recordedXp, startXp: extras.startXp }
}

const isStep = (x: unknown): x is PlanStep => {
  const s = x as Partial<PlanStep> | null
  return !!s && typeof s === 'object' && typeof s.id === 'string' && typeof s.type === 'string' && typeof s.attempt === 'number'
}

const isRep = (x: unknown) => !!x && typeof x === 'object' && typeof (x as { mistakes?: unknown }).mistakes === 'number' && typeof (x as { assisted?: unknown }).assisted === 'boolean'

/**
 * The writing fields a snapshot saved before the write step lacks, filled with defaults (nothing written, nothing skipped).
 * Damaged writing fields are reset rather than failing the whole run.
 */
function withWriteDefaults(s: RunState): RunState {
  const raw = s as Partial<RunState>
  // Runs saved before whole-word reps hold one `write-char` step per character: each becomes a one-character
  // `write-word` step (same id, so the saved writes and queue still match).
  const upgrade = <T extends PlanStep | null>(x: T): T => {
    const o = x as unknown as { type?: string; char?: unknown } | null
    if (!o || o.type !== 'write-char' || typeof o.char !== 'string') return x
    const { char, ...rest } = o as { char: string } & Record<string, unknown>
    return { ...rest, type: 'write-word', chars: [char] } as unknown as T
  }
  const plan = Array.isArray(raw.plan) ? raw.plan.map(upgrade) : s.plan
  const queue = Array.isArray(raw.queue) ? raw.queue.map(upgrade) : s.queue
  const current = upgrade(s.current ?? null)
  // partial: new = reps per character (WriteRep[][]); old = one character's reps (WriteRep[]).
  const step = (raw.partial && typeof raw.partial === 'object' ? plan.find((p) => p.id === raw.partial?.stepId) : undefined)
  let partial: RunState['partial'] = null
  const pr = raw.partial?.reps as unknown
  if (step && step.type === 'write-word' && Array.isArray(pr)) {
    const reps = pr.every(isRep) ? [pr as WriteRep[]] : pr.every((r) => Array.isArray(r) && r.every(isRep)) ? (pr as WriteRep[][]) : null
    if (reps && reps.length === step.chars.length) {
      const at = writePosition(reps)
      partial = { stepId: step.id, rep: at.rep, ci: at.ci, reps }
    }
  }
  const writes = Array.isArray(raw.writes) ? raw.writes.filter((w) => !!w && typeof w === 'object' && typeof w.stepId === 'string' && Array.isArray(w.reps)) : []
  const paid = Array.isArray(raw.writeXpPaid) ? raw.writeXpPaid.filter((c): c is string => typeof c === 'string') : []
  // Runs saved before hearts had two states: N hearts left are N whole hearts (no cracks).
  const mistakes = typeof raw.mistakes === 'number' && raw.mistakes >= 0 ? Math.floor(raw.mistakes) : Math.max(0, 2 * (s.maxHearts - s.hearts))
  // "Almost" (one more try): runs saved before it have no almostUsed (= false). A run left on the "So close!" sheet comes
  // back asking the same step, its second chance already used (the sheet itself is not restored).
  const almost = raw.status === 'almost'
  const status: RunState['status'] = almost ? 'asking' : raw.status === 'feedback' ? 'feedback' : 'asking'
  const almostUsed = almost || raw.almostUsed === true
  return withFixDefaults({
    ...s, mistakes, plan, queue, current, partial, writes, skipWriting: raw.skipWriting === true, writeXpPaid: paid,
    status, almostUsed, verdict: almost ? null : s.verdict ?? null,
  })
}

/**
 * "Fix your mistakes" (runner.ts): a run saved before the section has no fixTotal. Its retries waiting at the end of the
 * queue (attempt > 0) become the section, numbered in queue order; a missed drill's at-once repeat (a drill copy) stays
 * as it was. When the current step is one of them the section has already begun (no card in the middle of it).
 */
function withFixDefaults(s: RunState): RunState {
  const raw = s as Partial<RunState>
  if (typeof raw.fixTotal === 'number' && raw.fixTotal >= 0) {
    return { ...s, fixTotal: Math.floor(raw.fixTotal), fixStarted: raw.fixStarted === true, fixIntro: raw.fixIntro === true && !!s.current }
  }
  let n = 0
  const queue = s.queue.map((q) => {
    if (q.attempt === 0 || q.fix || q.type === 'write-word' || q.type === 'intro-vocab' || q.type === 'intro-text' || q.type === 'intro-grammar' || q.type === 'dialogue') return q
    if (q.type === 'vocab-choice' && q.drill) return q
    return { ...q, fix: ++n }
  })
  const head = queue[0]
  const current = s.current && head && head.id === s.current.id && head.attempt === s.current.attempt ? head : s.current
  return { ...s, queue, current, fixTotal: n, fixStarted: !!current?.fix, fixIntro: false }
}

/** A snapshot read back from storage, or null when it is missing, of another version or damaged. */
export function parseSnapshot(raw: unknown): ResumeSnapshot | null {
  try {
    const r = raw as Partial<ResumeSnapshot> | null
    if (!r || typeof r !== 'object' || r.v !== RESUME_VERSION) return null
    const s = r.state as Partial<RunState> | undefined
    if (!s || typeof s !== 'object') return null
    if (!Array.isArray(s.plan) || !Array.isArray(s.queue) || !Array.isArray(s.results) || !s.plan.every(isStep) || !s.queue.every(isStep)) return null
    if (s.phase !== 'teach' && s.phase !== 'practice' && s.phase !== 'out-of-hearts') return null
    if (typeof s.seed !== 'number' || typeof s.hearts !== 'number' || typeof s.startedAt !== 'number' || typeof s.shuffles !== 'number') return null
    if (s.current !== null && !isStep(s.current)) return null
    if (s.phase !== 'out-of-hearts' && !s.current) return null
    if (typeof r.recordedXp !== 'number' || !(r.startXp === null || typeof r.startXp === 'number')) return null
    return { ...(r as ResumeSnapshot), state: withWriteDefaults(s as RunState) }
  } catch {
    return null
  }
}

/**
 * The runner state to continue from. The clock restarts (the days away are not lesson time): startedAt is
 * moved so the time already spent stays the same. `current` is the queue head again, as it was before saving.
 */
export function restoreState(snap: ResumeSnapshot, savedAt: number, now: number): RunState {
  const s = withWriteDefaults(snap.state)
  const head = s.queue[0]
  const current = s.current && head && head.id === s.current.id && head.attempt === s.current.attempt ? head : s.current
  const spent = Math.max(0, savedAt - s.startedAt)
  return { ...s, current, startedAt: now - spent }
}

export function resumeInfo(row: LessonRunRow): ResumeInfo | null {
  if (row.snapshot === null || row.snapshot === undefined) return null
  return { lessonId: row.lessonId, savedAt: row.savedAt, v: row.v, sig: row.sig, at: row.at, of: row.of }
}

/** Whether a saved run may be offered: current schema, recent, and the lesson file it was saved against is unchanged. */
export function usable(info: ResumeInfo | undefined | null, sig: number | undefined, now = Date.now()): info is ResumeInfo {
  return !!info && info.v === RESUME_VERSION && (sig === undefined || info.sig === sig) && now - info.savedAt <= RESUME_MAX_AGE_MS && info.savedAt <= now + 60_000
}

export const resumeLabel = (info: Pick<ResumeInfo, 'at' | 'of'>) => (info.of > 0 ? LESSON_LOAD.resumeAt(info.at, info.of) : LESSON_LOAD.resume)

// ---- storage -----------------------------------------------------------------

/** Saves (or replaces) the lesson's run in progress. */
export async function saveRun(lessonId: string, sig: number, snap: ResumeSnapshot, now = Date.now()): Promise<void> {
  const { at, of } = progressOf(snap.state)
  const row: LessonRunRow = { lessonId, savedAt: now, v: RESUME_VERSION, sig, at, of, snapshot: snap, lastUsed: linesUsed(snap.state.plan) }
  await db.lessonRuns.put(row)
}

/**
 * The saved run for a lesson when it can be resumed; otherwise null, and a stale, damaged or outdated
 * run is discarded on the way. `sig` is the lesson file's byte length.
 */
export async function loadRun(lessonId: string, sig: number | undefined, now = Date.now()): Promise<{ snapshot: ResumeSnapshot; info: ResumeInfo } | null> {
  const row = await db.lessonRuns.get(lessonId)
  if (!row || row.snapshot === null || row.snapshot === undefined) return null
  const info = resumeInfo(row)
  const snapshot = parseSnapshot(row.snapshot)
  if (!usable(info, sig, now) || !snapshot) {
    await discardRun(lessonId)
    return null
  }
  return { snapshot, info }
}

/** Dialogue lines the previous run of this lesson used (empty when unknown). */
export async function lastUsedLines(lessonId: string): Promise<Set<string>> {
  try { return new Set((await db.lessonRuns.get(lessonId))?.lastUsed ?? []) } catch { return new Set() }
}

/** Throws the saved run away (finished, started over, outdated). The row stays to remember which lines it used. */
export async function discardRun(lessonId: string): Promise<void> {
  try {
    await db.transaction('rw', db.lessonRuns, async () => {
      const row = await db.lessonRuns.get(lessonId)
      if (row && row.snapshot !== null) await db.lessonRuns.put({ ...row, snapshot: null })
    })
  } catch { /* nothing to discard */ }
}

/** Every run that has a snapshot, by lesson id. Not yet checked against the lesson files (see usable). */
export async function listRuns(): Promise<Map<string, ResumeInfo>> {
  const out = new Map<string, ResumeInfo>()
  for (const row of await db.lessonRuns.toArray()) {
    const info = resumeInfo(row)
    if (info) out.set(row.lessonId, info)
  }
  return out
}

/** Saved runs for the lesson page and the Home panel. Loaded once on mount. */
export function useSavedRuns(): Map<string, ResumeInfo> {
  const [all, setAll] = useState<Map<string, ResumeInfo>>(new Map())
  useEffect(() => {
    let live = true
    listRuns().then((m) => { if (live) setAll(m) }).catch(() => {})
    return () => { live = false }
  }, [])
  return all
}

// ---- what the student chose before the lesson opened -------------------------------------

const intents = new Map<string, 'resume' | 'fresh'>()

/** The lesson page and the Home panel say whether the student picked Resume or Start over; GuidedLesson reads it when it opens. */
export function setResumeIntent(lessonId: string, intent: 'resume' | 'fresh') {
  intents.set(lessonId, intent)
}

/** Read without consuming (React may run an initializer twice); GuidedLesson clears it when it unmounts. */
export function getResumeIntent(lessonId: string): 'resume' | 'fresh' | undefined {
  return intents.get(lessonId)
}

export function clearResumeIntent(lessonId: string) {
  intents.delete(lessonId)
}
