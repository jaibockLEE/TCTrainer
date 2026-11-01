// The app's wiring for sentenceSession: current settings, the Dexie cards, lesson files loaded on demand.
import { db, type StudyCard } from './db'
import { sentenceSession } from './sentenceSession'
import type { SentenceItem } from './sentences'
import { getSettings } from './settings'

/** The app's own wiring: current settings, the Dexie cards and the lesson files (loaded on demand). */
export async function appSentences(cards: Pick<StudyCard, 'wordId'>[], exclude?: ReadonlySet<string>): Promise<SentenceItem[]> {
  try {
    const { speakSentences, activeLessons } = getSettings()
    if (!speakSentences) return []
    const load = await import('./lesson/load')
    return await sentenceSession(cards, {
      enabled: speakSentences,
      activeLessons,
      allCards: () => db.cards.toArray(),
      loadIndex: load.loadLessonIndex,
      loadLesson: load.loadLesson,
      exclude,
    })
  } catch { return [] }
}
