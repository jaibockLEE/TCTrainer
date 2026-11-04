import { useEffect, useMemo, useRef, useState } from 'react'
import { State } from 'ts-fsrs'
import { db, type StudyCard } from '../lib/db'
import { updateSettings, useSettings } from '../lib/settings'
import type { SessionOptions } from '../App'
import { EXERCISES, type Exercise } from '../lib/exercises'
import { useMastery } from '../lib/mastery'
import { dailyProgress, type DailyProgress } from '../lib/goal'
import { dueAll, exerciseSummary, LEECH_LAPSES, practiceMore, startExercise, weakCards, type ExerciseSummary } from '../lib/srs'
import { BOOKS, LESSONS, lessonKey } from '../lib/vocab'
import { booksOpenOnLoad, booksToAdd, isBookOpen, rememberToggle, sessionToggles } from '../lib/bookOpen'
import type { LessonIndexEntry } from '../lib/lesson/load'
import { useLessonProgress } from '../lib/lesson/complete'
import { MasteryBadge } from './MasteryBadge'
import { lessonMasteryView } from './masteryView'
import { OfflineChip } from './OfflineBooks'
import { StudyCarousel } from './StudyCarousel'
import { XpBar } from './XpBar'
import { prefersReducedMotion } from './xpView'
import { SETTINGS_FOCUS_KEY } from './settingsFocus'
import './home-guided.css'

/** Stability (days) after which a word counts as mastered. */
const MASTERED_DAYS = 21

function progressLabel(mastered: number, learned: number, learning: number, total: number) {
  return `${mastered} mastered, ${learned} learned, ${learning} learning, of ${total} words`
}

interface Props {
  onStart: (title: string, cards: StudyCard[], options?: SessionOptions) => void
  onOpenLesson: (book: number, lesson: number) => void
  onGuided: (book: number, lesson: number) => void
  onOpenProgress: () => void
  onOpenSettings?: () => void
}

export function Home({ onStart, onOpenLesson, onGuided, onOpenProgress, onOpenSettings }: Props) {
  const settings = useSettings()
  const [summaries, setSummaries] = useState<Partial<Record<Exercise, ExerciseSummary>>>({})
  const [weak, setWeak] = useState<StudyCard[]>([])
  /** How many reviews are due now (all of them, not one session's worth). */
  const [dueCount, setDueCount] = useState(0)
  const [cards, setCards] = useState<StudyCard[]>([])
  const [progress, setProgress] = useState<DailyProgress | null>(null)
  /** Lessons with a guided version; empty until loaded, or when offline and not cached. */
  const [guidedIndex, setGuidedIndex] = useState<LessonIndexEntry[]>([])
  const lessonProgress = useLessonProgress()
  const mastery = useMastery()
  const guidedIds = new Set(guidedIndex.map((e) => lessonKey(e.book, e.lesson)))

  useEffect(() => {
    let live = true
    // Loaded on demand so the guided-lesson code stays out of the main bundle.
    import('../lib/lesson/load')
      .then((m) => m.loadLessonIndex())
      .then((rows) => { if (live) setGuidedIndex(rows) })
      .catch(() => {})
    return () => { live = false }
  }, [])

  useEffect(() => {
    let canceled = false
    ;(async () => {
      const entries = await Promise.all(EXERCISES.map(async (e) => [e.id, await exerciseSummary(e.id)] as const))
      const [w, all, p, due] = await Promise.all([weakCards(), db.cards.toArray(), dailyProgress(), dueAll(new Date(), Infinity)])
      if (!canceled) { setSummaries(Object.fromEntries(entries)); setWeak(w); setDueCount(due.length); setCards(all); setProgress(p) }
    })()
    return () => { canceled = true }
  }, [settings.newPerDay, settings.activeLessons, settings.dailyGoal])

  // A word's progress is its best progress in any exercise.
  const stability = new Map<string, number>()
  const learnedWords = new Set<string>()
  for (const c of cards) {
    stability.set(c.wordId, Math.max(stability.get(c.wordId) ?? 0, c.stability))
    if (c.state === State.Review) learnedWords.add(c.wordId)
  }
  const leeches = weak.filter((c) => c.lapses >= LEECH_LAPSES).length

  /** Today's planned cards, or extra practice once those are done. Always more on request. */
  const start = async (e: (typeof EXERCISES)[number]) => {
    const planned = await startExercise(e.id)
    const cards = planned.length ? planned : await practiceMore(e.id)
    onStart(e.name, cards, { exercise: e.id, onMore: () => practiceMore(e.id) })
  }

  /** A mixed session of what is due now, most overdue first; "more" continues with the next batch. */
  const startDue = async () => {
    const batch = await dueAll()
    if (batch.length) onStart('Due words', batch, { onMore: () => dueAll() })
  }

  // Books with a ticked lesson start expanded (the first book when none is ticked). A book the learner opened or closed
  // keeps that for the session; a tick arriving later (synced from another device) only ever opens a book.
  const keysOfBook = useMemo(() => {
    const m = new Map<number, string[]>()
    for (const l of LESSONS) m.set(l.book, [...(m.get(l.book) ?? []), lessonKey(l.book, l.lesson)])
    return (b: number) => m.get(b) ?? []
  }, [])
  const [manualBooks, setManualBooks] = useState<Record<number, boolean>>(sessionToggles)
  const [openBooks, setOpenBooks] = useState(() => booksOpenOnLoad(BOOKS, keysOfBook, settings.activeLessons, manualBooks))
  useEffect(() => {
    const add = booksToAdd(openBooks, manualBooks, BOOKS, keysOfBook, settings.activeLessons)
    if (add.length) setOpenBooks((o) => new Set([...o, ...add]))
  }, [settings.activeLessons, openBooks, manualBooks, keysOfBook])

  /** "See all" on the strip's practice slide: the book list is where every finished lesson has its Guided button. */
  const lessonsPanel = useRef<HTMLDivElement>(null)
  const seeAllLessons = () => {
    const el = lessonsPanel.current
    if (!el) return
    el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
    el.focus({ preventScroll: true })
  }

  const setLessons = (keys: string[], on: boolean) => {
    const rest = settings.activeLessons.filter((k) => !keys.includes(k))
    updateSettings({ activeLessons: on ? [...rest, ...keys] : rest })
  }

  return (
    <section className="home" data-ready={progress ? 'true' : undefined}>
      {/* One XP box (level ring and the week) leads the page; then the strip (this week's focus, where you left off, lessons to practice), the due/weak words, the exercises and the book list. */}
      <XpBar onOpenProgress={onOpenProgress} />
      <StudyCarousel index={guidedIndex} progress={lessonProgress} active={settings.activeLessons} onGuided={onGuided} onSeeAll={seeAllLessons}
        dueCount={dueCount} onReviewDue={startDue} onExercise={(id) => { const e = EXERCISES.find((x) => x.id === id); if (e) void start(e) }}
        onChangeGoal={onOpenSettings && (() => { try { sessionStorage.setItem(SETTINGS_FOCUS_KEY, 'daily-goal') } catch { /* it just opens Settings at the top */ } onOpenSettings() })} />
      <section className="review-panel panel" aria-label="Due and weak words">
        <div className="practice-options">
          <button className="secondary wide" disabled={!dueCount} onClick={startDue}>
            {dueCount ? `Review due words (${dueCount})` : 'Nothing due'}
          </button>
          <button className="secondary wide" disabled={!weak.length} onClick={() => onStart('Weak words', weak)}>
            Practice weak words{weak.length ? ` (${weak.length})` : ''}
          </button>
        </div>
        {leeches > 0 && <p className="note">{leeches} tricky card{leeches === 1 ? ' is' : 's are'} in your weak words.</p>}
      </section>
      <div className="today panel">
        <h2>Practice</h2>
        <ul className="exercise-list">
          {EXERCISES.map((e) => {
            const s = summaries[e.id]
            const total = s ? s.reviews + s.fresh : 0
            return (
              <li key={e.id}>
                <button className={`exercise${progress?.done.includes(e.id) ? ' done-today' : ''}`} disabled={!s} onClick={() => start(e)}>
                  <span className="exercise-icon" lang="zh-TW" aria-hidden="true">{e.icon}</span>
                  <span className="exercise-text">
                    <strong>{e.name}</strong>
                    <small>{e.description}</small>
                  </span>
                  <span className="exercise-counts">
                    {!s ? '…' : total ? (
                      <>
                        {s.reviews > 0 && <span className="due">{s.reviews} due</span>}
                        {s.fresh > 0 && <span className="new">{s.fresh} new</span>}
                      </>
                    ) : <span className="caught-up">Practice more</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      <div className="panel" ref={lessonsPanel} id="home-lessons" tabIndex={-1}>
        <h2>Lessons</h2>
        <p className="note">Tick the lessons you want new words from. Tap a lesson to see its words.</p>
        {BOOKS.map((book) => {
          const lessons = LESSONS.filter((l) => l.book === book)
          const keys = lessons.map((l) => lessonKey(l.book, l.lesson))
          const allOn = keys.every((k) => settings.activeLessons.includes(k))
          const anyOn = keys.some((k) => settings.activeLessons.includes(k))
          return (
            <details key={book} className="book" open={isBookOpen(book, openBooks, manualBooks)} onToggle={(e) => { const o = e.currentTarget.open; if (o === isBookOpen(book, openBooks, manualBooks)) return; rememberToggle(book, o); setManualBooks((m) => (m[book] === o ? m : { ...m, [book]: o })) }}>
              <summary>
                <span className="book-name">Book {book}</span>
                <span className="book-meta">{lessons.length} lessons</span>
              </summary>
              <div className="book-offline"><OfflineChip book={book} /></div>
              <label className="radio select-all">
                <input
                  type="checkbox"
                  checked={allOn}
                  ref={(el) => { if (el) el.indeterminate = anyOn && !allOn }}
                  onChange={() => setLessons(keys, !allOn)}
                />
                Study all of Book {book}
              </label>
              <ul className="lesson-list">
                {lessons.map((l) => {
                  const key = lessonKey(l.book, l.lesson)
                  const ids = [...new Set(l.words.map((w) => w.repeatOf ?? w.id))]
                  const started = ids.filter((id) => stability.has(id)).length
                  const learned = ids.filter((id) => learnedWords.has(id)).length
                  const mv = settings.showMastery ? lessonMasteryView(l.book, l.lesson, mastery) : null
                  const mastered = ids.filter((id) => (stability.get(id) ?? 0) >= MASTERED_DAYS).length
                  return (
                    <li key={key}>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={settings.activeLessons.includes(key)}
                          onChange={() => setLessons([key], !settings.activeLessons.includes(key))}
                          aria-label={`Study Book ${l.book} lesson ${l.lesson}`}
                        />
                      </label>
                      <button className="lesson-open" onClick={() => onOpenLesson(l.book, l.lesson)}>
                        <span className="lesson-name">Lesson {l.lesson}</span>
                        <span
                          className="progress"
                          role="img"
                          aria-label={progressLabel(mastered, learned - mastered, started - learned, ids.length)}
                          title={progressLabel(mastered, learned - mastered, started - learned, ids.length)}
                        >
                          {/* Only non-empty segments, so the 2px gaps sit between real ones. */}
                          {mastered > 0 && <span className="bar mastered" style={{ width: `${(mastered / ids.length) * 100}%` }} />}
                          {learned > mastered && <span className="bar learned" style={{ width: `${((learned - mastered) / ids.length) * 100}%` }} />}
                          {started > learned && <span className="bar started" style={{ width: `${((started - learned) / ids.length) * 100}%` }} />}
                        </span>
                        {/* A fixed slot, so the bar is the same size whether or not a mastery percent shows. */}
                        <span className="lesson-mastery-slot">{mv && mv.pct > 0 && <MasteryBadge variant="mini" pct={mv.pct} badge={mv.badge} />}</span>
                        <span className="lesson-count">{learned}/{ids.length}</span>
                      </button>
                      {guidedIds.has(key) && (
                        <button className="secondary lesson-guided" onClick={() => onGuided(l.book, l.lesson)} aria-label={`Guided lesson, Book ${l.book} lesson ${l.lesson}`}>
                          Guided{lessonProgress.has(key) ? ' ✓' : ''}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </details>
          )
        })}
        <div className="legend">
          <span><i className="bar mastered" /> mastered</span>
          <span><i className="bar learned" /> learned</span>
          <span><i className="bar started" /> learning</span>
        </div>
      </div>
    </section>
  )
}
