// The Sentences drill (Study -> Practice by skill): put the Chinese words of a dialogue line in order.
// It reuses the guided lesson's word-order question (buildWordOrderStep) and the Speaking drill's line picking
// (usableLines / selectSentences / history), but has no flashcards or schedule of its own.
// Exports: BUILD_*, BuildItem, pickLessonIds, buildSession, finishBuild.
import { today } from './db'
import { buildWordOrderStep } from './lesson/generate'
import type { DistractCtx } from './lesson/distract'
import type { LessonIndexEntry } from './lesson/load'
import { shuffle, type Rng } from './lesson/rng'
import type { ExerciseStep } from './lesson/steps'
import type { DialogueLine, LessonFile } from './lesson/types'
import { recordLessonAnswer } from './progress'
import {
  loadHistory, recordSentence, selectSentences, usableLines, XP_SENTENCE, type SentenceHistory, type SentenceItem,
} from './sentences'
import { STUDY_WORDS, type Word } from './vocab'

/** Sentences in one session. */
export const BUILD_SESSION = 8
/** Studied lessons read per session: the newest few, plus a few drawn from the older ones (each is one small file). */
export const BUILD_RECENT_LESSONS = 3
export const BUILD_OLDER_LESSONS = 3
/** XP for a right answer: the same as passing a sentence in Speaking (once per sentence per day, the daily quiet cap applies). */
export const BUILD_XP = XP_SENTENCE
/** This drill's history shares the Speaking drill's store; its keys carry this prefix so the two do not mix. */
export const BUILD_PREFIX = 'wo:'

export type WordOrderStep = Extract<ExerciseStep, { type: 'word-order' }>

export interface BuildItem {
  /** "lessonId:lineId". */
  key: string
  lessonId: string
  lesson: LessonFile
  line: DialogueLine
  step: WordOrderStep
}

const order = (id: string) => { const [b, l] = id.split('-').map(Number); return b * 1000 + l }

/**
 * Which studied lessons to read: the newest `recent` by book and lesson number, then `older` drawn at random from the rest.
 * Ids that have no lesson file (not in `available`) are skipped.
 */
export function pickLessonIds(active: readonly string[], available: ReadonlySet<string>, rng: Rng, recent = BUILD_RECENT_LESSONS, older = BUILD_OLDER_LESSONS): { recent: string[]; older: string[] } {
  const ids = [...new Set(active)].filter((id) => available.has(id)).sort((a, b) => order(b) - order(a))
  return { recent: ids.slice(0, recent), older: shuffle(rng, ids.slice(recent)).slice(0, older) }
}

/** The history of this drill's sentences, keyed like SentenceItem.key (the prefix removed), for selectSentences. */
export function buildHistory(h: SentenceHistory): SentenceHistory {
  return Object.fromEntries(Object.entries(h).filter(([k]) => k.startsWith(BUILD_PREFIX)).map(([k, v]) => [k.slice(BUILD_PREFIX.length), v]))
}

export interface BuildDeps {
  /** Ticked lessons, "book-lesson". Only these are used. */
  activeLessons: string[]
  loadIndex: () => Promise<Pick<LessonIndexEntry, 'id'>[]>
  loadLesson: (id: string) => Promise<LessonFile | null>
  /** Sentences already offered in this run. */
  exclude?: ReadonlySet<string>
  history?: SentenceHistory
  words?: readonly Word[]
  size?: number
  now?: number
  rng?: Rng
}

/**
 * The sentences of one session: about half from the newest studied lessons and half from older ones, never the same
 * sentence (or the same text) twice, lines not practised lately and often missed ones first. Never throws; offline or
 * broken lessons give fewer sentences, or none.
 */
export async function buildSession(d: BuildDeps): Promise<BuildItem[]> {
  const rng = d.rng ?? Math.random
  const size = d.size ?? BUILD_SESSION
  try {
    if (!d.activeLessons.length) return []
    const available = new Set((await d.loadIndex()).map((e) => e.id))
    const picked = pickLessonIds(d.activeLessons, available, rng)
    const load = (ids: string[]) => Promise.all(ids.map((id) => d.loadLesson(id).catch(() => null)))
    const [recent, older] = await Promise.all([load(picked.recent), load(picked.older)])
    const dc: DistractCtx = { rng, pool: (d.words ?? STUDY_WORDS).filter((w) => !w.repeatOf) }
    const history = buildHistory(d.history ?? loadHistory())
    const pool = (lessons: (LessonFile | null)[]): SentenceItem[] =>
      selectSentences({
        candidates: lessons.flatMap((l) => (l ? usableLines(l) : [])).filter((c) => !!c.line.segs?.length && !d.exclude?.has(c.key)),
        count: 1000, history, now: d.now, rng,
      })
    const queues = [pool(recent), pool(older)]
    const out: BuildItem[] = []
    const seen = new Set<string>()
    const take = (q: SentenceItem[], n: number) => {
      while (n > 0 && q.length && out.length < size) {
        const c = q.shift()!
        if (seen.has(c.line.hanzi)) continue
        const step = buildWordOrderStep(`word-order:${c.key}`, 'dialogue', dc, c.lesson, c.line.segs!, { english: c.line.english }, c.line.id, c.line.free)
        if (!step) continue
        seen.add(c.line.hanzi)
        out.push({ key: c.key, lessonId: c.lessonId, lesson: c.lesson, line: c.line, step })
        n--
      }
    }
    // Half from each side first; whichever side runs short is topped up from the other.
    const half = Math.ceil(size / 2)
    take(queues[0], half)
    take(queues[1], size - out.length)
    take(queues[0], size - out.length)
    take(queues[1], size - out.length)
    return shuffle(rng, out)
  } catch { return [] }
}

/**
 * Records one finished sentence: the line's history (so it is not offered again soon), and the answer for today with its XP,
 * attributed to the sentence's lesson so it counts toward the weekly-lessons board. A right answer earns XP once per
 * sentence per day. Returns the XP asked for. Never throws.
 */
export async function finishBuild(item: Pick<BuildItem, 'key' | 'lessonId'>, correct: boolean, now = new Date()): Promise<number> {
  const { xp } = recordSentence(BUILD_PREFIX + item.key, correct, today(now), now.getTime())
  const amount = xp ? BUILD_XP : 0
  try { await recordLessonAnswer('lesson', 1, amount, now, item.lessonId) } catch { /* progress is best effort */ }
  return amount
}
