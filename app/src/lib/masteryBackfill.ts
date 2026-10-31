// Rebuilds mastery rows from existing cards (Dexie v6 upgrade, and restores of backups without a
// mastery table). Pure and idempotent: the same cards always give the same rows. Never lowers anything
// (it only produces rows; callers never overwrite existing ones with these).
import { State } from 'ts-fsrs'
import type { MasteryRecord, StudyCard } from './db'

/** Unguided tries after which a writing card counts as past its first tries (mirrors srs.FIRST_TRIES). */
const WRITING_TRIES = 5
const RECOGNITION_SKILLS = ['recognition', 'pinyin', 'meaning']
const RECALL_SKILLS = ['recall', 'listening']

/** The word level the cards of one word support: the highest rule satisfied (0 when nothing started). */
export function levelFromCards(cards: StudyCard[]): number {
  let level = 0
  for (const c of cards) {
    if (c.state === State.New) continue
    level = Math.max(level, 1)
    if (c.state === State.Review && RECOGNITION_SKILLS.includes(c.skill)) level = Math.max(level, 2)
    if (c.state === State.Review && RECALL_SKILLS.includes(c.skill)) level = Math.max(level, 3)
    if (c.skill === 'writing') {
      const tries = c.tries ?? WRITING_TRIES // a started card from before tries were counted is past them
      if (tries >= WRITING_TRIES && (c.guidedLeft ?? 0) === 0) level = Math.max(level, 4)
    }
    if ((c.scheduled_days ?? 0) >= 21) level = Math.max(level, 5)
  }
  return level
}

/** Word mastery rows for every word whose cards support level >= 1. `day` is the local migration day. */
export function backfillMastery(cards: StudyCard[], day: string, now = Date.now()): MasteryRecord[] {
  const byWord = new Map<string, StudyCard[]>()
  for (const c of cards) {
    const list = byWord.get(c.wordId)
    if (list) list.push(c)
    else byWord.set(c.wordId, [c])
  }
  const out: MasteryRecord[] = []
  for (const [wordId, list] of byWord) {
    const level = levelFromCards(list)
    if (level < 1) continue
    out.push({ key: `w:${wordId}`, kind: 'word', level, lastGainDay: day, passDays: [], updatedAt: now })
  }
  return out
}
