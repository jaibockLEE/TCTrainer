// What a finished guided-lesson write does to the learner's data (thin DB wrappers over the pure rules in writeScore.ts).
// Exports: FinishedCharacter, WordWritingResult, groupWritesByChar, finishCharacter, rateWritingForRun, rateCompletedWords,
// writeXpPaidChars, loadWriteCandidates.
//  - finishCharacter: every completed rep is one guided attempt on the character's profile (lib/writing.ts), so
//    guided-lesson practice counts toward "ready for a blank square"; plus character mastery evidence (recordCharEvidence).
//  - rateWritingForRun: the word's writing card is rated ONCE per run (not per rep), only when every selected character
//    of the word was finished, using the guided-writing rule scaled by stroke count (Good <= max(2, allowed) mistakes, Hard <= max(5, 2 x allowed),
//    Again more; never Easy; writeScore.ts gradeCharacter),
//    only when the card is due or the grade is Again. It never touches stage state: rate() has none for writing now.
// All best effort: nothing here throws into the lesson.
import { Rating } from 'ts-fsrs'
import { lessonOfWordId } from '@shared/focus'
import { db, today as localDay } from '../db.ts'
import { recordCharEvidence, recordEvidence } from '../mastery.ts'
import { isDue, newCard, rate } from '../srs.ts'
import { getSettings } from '../settings.ts'
import { WORDS_BY_ID, type Word } from '../vocab.ts'
import { XP_NEW_WORD } from '../xp/award.ts'
import { recordXp } from '../xp/ledger.ts'
import { getWritingProfiles, recordWritingAttempt, type WritingProfile } from '../writing.ts'
import type { PlanStep, WriteRep } from './steps.ts'
import { gradeWordWriting, matchOutcomes, qualifiedWrite, repsStrokes, summarizeReps, type WriteCharOutcome } from './writeScore.ts'
import { writeChars, type WriteCandidates } from './writeSelect.ts'

export interface FinishedCharacter { qualified: boolean; assisted: boolean; recorded: number }

/**
 * The finished (not skipped) results of ONE write step, one entry per distinct character in first-appearance order.
 * A character written at two positions (謝謝) has both positions' reps together: every write is a guided attempt on
 * its profile (10 for 謝謝), but its mastery evidence is recorded once per step, and its XP is paid once (the runner
 * already pays a character at most once). `xpAwarded`: any of its positions earned XP.
 */
export function groupWritesByChar(results: readonly { char: string; reps: readonly WriteRep[]; skipped: boolean; xp: number }[]): { char: string; reps: WriteRep[]; xpAwarded: boolean }[] {
  const out = new Map<string, { char: string; reps: WriteRep[]; xpAwarded: boolean }>()
  for (const r of results) {
    if (r.skipped) continue
    const g = out.get(r.char) ?? { char: r.char, reps: [], xpAwarded: false }
    g.reps.push(...r.reps)
    g.xpAwarded ||= r.xp > 0
    out.set(r.char, g)
  }
  return [...out.values()]
}

/**
 * A character's five reps are done. Records each rep as a guided attempt (an assisted rep counts as a demo, so it is
 * never reliable), then the character's mastery evidence. `xpAwarded` stamps lastXpDay so the XP is paid once per day.
 */
export async function finishCharacter(
  char: string, reps: readonly WriteRep[], opts: { now?: Date; strokes?: number; xpAwarded?: boolean } = {},
): Promise<FinishedCharacter> {
  const now = opts.now ?? new Date()
  const sum = summarizeReps(reps)
  let recorded = 0
  for (const r of reps) {
    const out = await recordWritingAttempt(char, { mode: 'guided', mistakes: r.mistakes, demo: r.assisted, strokes: opts.strokes ?? repsStrokes(reps) }, now)
    if (out) recorded++
  }
  await recordCharEvidence(char, { qualified: sum.qualified, assisted: sum.assisted }, now)
  if (opts.xpAwarded) {
    try {
      await db.transaction('rw', db.mastery, async () => {
        const row = await db.mastery.get(`c:${char}`)
        if (row) await db.mastery.put({ ...row, lastXpDay: localDay(now) })
      })
    } catch { /* best effort */ }
  }
  return { qualified: sum.qualified, assisted: sum.assisted, recorded }
}

export interface WordWritingResult { rated: boolean; grade: ReturnType<typeof gradeWordWriting>; evidence: boolean }

/**
 * Rates the word's writing card once for this run. `selected` are the word's characters in this run's plan and
 * `outcomes` what happened to them; nothing happens unless all of them were finished (not skipped).
 */
export async function rateWritingForRun(
  wordId: string, selected: readonly string[], outcomes: readonly WriteCharOutcome[], opts: { now?: Date; ms?: number; reps?: number } = {},
): Promise<WordWritingResult> {
  const none: WordWritingResult = { rated: false, grade: null, evidence: false }
  try {
    const now = opts.now ?? new Date()
    const word = WORDS_BY_ID.get(wordId)
    const grade = gradeWordWriting(selected, outcomes, opts.reps)
    if (!word || grade === null) return none
    const id = word.repeatOf ?? word.id
    // Positions, not characters: 謝謝 needs both of its 謝 writes qualified.
    const evidence = matchOutcomes(selected, outcomes).every((o) => qualifiedWrite(o?.reps ?? []))
    if (evidence) await recordEvidence(id, 'writing', true, now, { writtenLevelOk: true })
    const ms = opts.ms ?? 0
    const existing = await db.cards.get(`${id}:writing`)
    if (!existing) {
      const isNewWord = (await db.cards.where('wordId').equals(id).count().catch(() => 1)) === 0
      await rate(newCard(id, 'writing', now), grade, ms, now, false)
      if (isNewWord) await recordXp('learn', XP_NEW_WORD, now, lessonOfWordId(id))
      return { rated: true, grade, evidence }
    }
    if (isDue(existing, now) || grade === Rating.Again) {
      await rate(existing, grade, ms, now, false)
      return { rated: true, grade, evidence }
    }
    return { rated: false, grade, evidence }
  } catch {
    return none
  }
}

/**
 * Rates every word of the plan whose selected characters are all finished, skipping `already` (word ids rated earlier
 * in this run, so a resume or a second call never rates twice). Returns the word ids rated by this call.
 */
export async function rateCompletedWords(
  plan: readonly PlanStep[], writes: readonly (WriteCharOutcome & { wordId: string })[], already: ReadonlySet<string> = new Set(),
  opts: { now?: Date } = {},
): Promise<string[]> {
  const selected = new Map<string, { chars: string[]; reps: number }>()
  for (const s of plan) {
    if (s.type !== 'write-word') continue
    const had = selected.get(s.wordId)
    selected.set(s.wordId, { chars: [...(had?.chars ?? []), ...s.chars], reps: Math.min(had?.reps ?? Infinity, s.reps) })
  }
  const done: string[] = []
  for (const [wordId, { chars, reps }] of selected) {
    if (already.has(wordId)) continue
    const r = await rateWritingForRun(wordId, chars, writes.filter((w) => w.wordId === wordId), { ...opts, reps })
    if (r.grade !== null) done.push(wordId)   // finished: never retried this run, whether or not the card was due
  }
  return done
}

/** Characters that already earned write XP today (the runner's `writeXpPaid` init option). */
export async function writeXpPaidChars(chars: readonly string[], now = new Date()): Promise<string[]> {
  try {
    const day = localDay(now)
    const rows = await db.mastery.bulkGet(chars.map((c) => `c:${c}`))
    return chars.filter((_, i) => rows[i]?.lastXpDay === day)
  } catch {
    return []
  }
}

/** The planner's `writeCandidates` input: profiles of the lesson's characters plus the setting (writeInLessons). */
export async function loadWriteCandidates(
  lessonWords: readonly Word[], strokeChars: ReadonlySet<string>, enabled = getSettings().writeInLessons,
): Promise<WriteCandidates> {
  const chars = [...new Set(lessonWords.flatMap(writeChars))]
  const profiles: ReadonlyMap<string, WritingProfile> = enabled ? await getWritingProfiles(chars) : new Map()
  return { profiles, strokeChars, enabled }
}
