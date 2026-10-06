import Dexie, { type EntityTable } from 'dexie'
import type { Card, Grade, State } from 'ts-fsrs'

/** Flashcard skills, then one skill per exercise. */
export type Skill = 'recognition' | 'recall' | 'listening' | 'pinyin' | 'meaning' | 'speaking' | 'writing'

export interface StudyCard extends Card {
  /** `${wordId}:${skill}` */
  id: string
  wordId: string
  skill: Skill
  /** When the card was first introduced (local date string, YYYY-MM-DD). */
  introduced: string
}

/** Append-only history; the source of truth for future syncing. */
export interface ReviewEntry {
  id?: number
  cardId: string
  rating: Grade
  stateBefore: State
  reviewedAt: Date
  durationMs: number
}

export const db = new Dexie('tctrainer') as Dexie & {
  cards: EntityTable<StudyCard, 'id'>
  reviews: EntityTable<ReviewEntry, 'id'>
}

db.version(1).stores({
  cards: 'id, wordId, skill, due, state, introduced',
  reviews: '++id, cardId, reviewedAt',
})

export function today(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// Ask the browser not to evict our data (matters most on iOS).
navigator.storage?.persist?.().catch(() => {})
