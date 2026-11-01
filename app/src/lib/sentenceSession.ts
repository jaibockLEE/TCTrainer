// Builds the sentences of one Speaking session from the session's word cards and the learner's
// settings. Kept apart from sentences.ts so that file stays free of the database and settings.
import type { StudyCard } from './db'
import { composeSentences, loadHistory, type ComposeOptions, type SentenceItem } from './sentences'
import { WORDS_BY_ID } from './vocab'

const canonical = (id: string) => WORDS_BY_ID.get(id)?.repeatOf ?? id

export interface SessionDeps {
  enabled: boolean
  activeLessons: string[]
  /** Every speaking card, for finding the words the learner is weak on. */
  allCards: () => Promise<Pick<StudyCard, 'wordId' | 'lapses' | 'skill'>[]>
  loadIndex: ComposeOptions['loadIndex']
  loadLesson: ComposeOptions['loadLesson']
  history?: ComposeOptions['history']
  now?: number
  rng?: () => number
  exclude?: ReadonlySet<string>
}

/** Words that came back wrong more than once in speaking. */
const WEAK_LAPSES = 2

/** The sentences to add after / among a session's word cards. Never throws. */
export async function sentenceSession(cards: Pick<StudyCard, 'wordId'>[], deps: SessionDeps): Promise<SentenceItem[]> {
  if (!deps.enabled || cards.length === 0) return []
  let weak = new Set<string>()
  try {
    weak = new Set((await deps.allCards()).filter((c) => c.skill === 'speaking' && c.lapses >= WEAK_LAPSES).map((c) => canonical(c.wordId)))
  } catch { /* weak words only refine the order */ }
  return composeSentences({
    enabled: deps.enabled,
    words: new Set(cards.map((c) => c.wordId)).size,
    activeLessons: deps.activeLessons,
    practising: new Set(cards.map((c) => canonical(c.wordId))),
    weak,
    exclude: deps.exclude,
    history: deps.history ?? loadHistory(),
    now: deps.now,
    rng: deps.rng,
    loadIndex: deps.loadIndex,
    loadLesson: deps.loadLesson,
  })
}
