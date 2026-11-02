// Minimal SRS bridge for guided lessons: the first attempt of a vocab-choice step rates the
// matching existing word card (design 3.2). No new card kinds; rate() is used unchanged.
import { lessonOfWordId } from '@shared/focus'
import { db, type Skill } from '../../lib/db'
import { gradeChoice } from '../../lib/grading'
import { isDue, newCard, rate } from '../../lib/srs'
import type { VocabMode } from '../../lib/lesson/steps'
import { XP_NEW_WORD } from '../../lib/xp/award'
import { recordXp } from '../../lib/xp/ledger'
import { WORDS_BY_ID } from '../../lib/vocab'
import { recordEvidence, type EvidenceTier } from '../../lib/mastery'

const SKILL: Record<VocabMode, Skill> = {
  'hanzi-pinyin': 'pinyin',
  'audio-pinyin': 'pinyin',
  'hanzi-meaning': 'meaning',
  'audio-meaning': 'meaning',
  'meaning-hanzi': 'recall',
  'audio-hanzi': 'listening',
}

/** Mastery evidence per mode: recognising from hanzi/audio, recalling the hanzi. */
const TIER: Record<VocabMode, EvidenceTier> = {
  'hanzi-pinyin': 'recognition', 'audio-pinyin': 'recognition', 'hanzi-meaning': 'recognition', 'audio-meaning': 'recognition',
  'meaning-hanzi': 'recall', 'audio-hanzi': 'recall',
}

/**
 * Rates the word's card for a first attempt. A missing card is created and rated; an existing
 * card is rated when due, or when the answer was wrong (never early credit for a right answer).
 * Returns true when rate() ran (it counts the answer in today's record itself).
 */
export async function rateVocabAttempt(
  step: { wordId: string; mode: VocabMode; attempt: number },
  correct: boolean,
  ms: number,
  now = new Date(),
): Promise<boolean> {
  if (step.attempt > 0) return false
  const word = WORDS_BY_ID.get(step.wordId)
  if (!word) return false
  const wordId = word.repeatOf ?? word.id
  const skill = SKILL[step.mode]
  // Mastery counts every first attempt, due or not (best effort; recordEvidence never throws).
  await recordEvidence(wordId, TIER[step.mode], correct, now)
  const grade = gradeChoice(correct, ms)
  const existing = await db.cards.get(`${wordId}:${skill}`)
  if (!existing) {
    // A word with no card of any skill is first introduced here: +XP_NEW_WORD, once per word ever.
    const isNewWord = (await db.cards.where('wordId').equals(wordId).count().catch(() => 1)) === 0
    await rate(newCard(wordId, skill, now), grade, ms, now, false)
    if (isNewWord) await recordXp('learn', XP_NEW_WORD, now, lessonOfWordId(wordId))
    return true
  }
  if (isDue(existing, now) || !correct) {
    await rate(existing, grade, ms, now, false)
    return true
  }
  return false
}
