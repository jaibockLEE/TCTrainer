import { useMemo } from 'react'
import type { LessonProgress } from '../lib/db'
import type { LessonIndexEntry } from '../lib/lesson/load'
import { nextGuided, sortIndex } from '../lib/lesson/next'
import { useMastery } from '../lib/mastery'
import { useSettings } from '../lib/settings'
import { discardRun, resumeLabel, setResumeIntent, useSavedRuns } from '../lib/lesson/resume'
import { lessonKey } from '../lib/vocab'
import { chooseSuggestion } from './masteryView'
import './home-guided.css'
import './mastery.css'

interface Props {
  index: LessonIndexEntry[]
  progress: Map<string, LessonProgress>
  /** Ticked lessons (settings.activeLessons). */
  active: string[]
  onGuided: (book: number, lesson: number) => void
}

/** Home: continue the next guided lesson, or pick any in a book-by-book list. Nothing shows without an index. */
export function GuidedPanel({ index, progress, active, onGuided }: Props) {
  const runs = useSavedRuns()
  const next = useMemo(() => nextGuided(index, progress, active, runs), [index, progress, active, runs])
  const mastery = useMastery()
  const { showMastery } = useSettings()
  const suggestion = useMemo(
    () => (showMastery && next ? chooseSuggestion(index, mastery, next.entry) : null),
    [showMastery, index, mastery, next],
  )
  const books = useMemo(() => {
    const m = new Map<number, LessonIndexEntry[]>()
    for (const e of sortIndex(index)) m.set(e.book, [...(m.get(e.book) ?? []), e])
    return [...m]
  }, [index])
  if (!next) return null
  const { entry } = next
  const offline = typeof navigator !== 'undefined' && !navigator.onLine

  return (
    <section className="panel guided-panel" aria-labelledby="guided-panel-title">
      <h2 id="guided-panel-title">Guided lessons</h2>
      <div className="guided-next">
        <span className="where">Book {entry.book} · Lesson {entry.lesson}</span>
        <span className="title"><span lang="zh-TW">{entry.title.zh}</span> · {entry.title.en}</span>
        <span className="hint">
          {next.allDone ? 'All guided lessons completed. Practice the one you know least. ' : ''}
          Lesson {next.position} of {next.inBook} in Book {entry.book}, {next.completed} completed overall
        </span>
      </div>
      <button
        className="primary guided-continue"
        onClick={() => {
          if (next.resume) setResumeIntent(entry.id, 'resume')
          onGuided(entry.book, entry.lesson)
        }}
      >
        {next.resume ? resumeLabel(next.resume) : next.allDone ? 'Practice again' : next.completed > 0 ? 'Continue' : 'Start'}
        <span className="guided-sr"> guided lesson: Book {entry.book} lesson {entry.lesson}, {entry.title.en}</span>
      </button>
      {next.resume && (
        <button
          type="button"
          className="secondary guided-restart"
          onClick={async () => {
            await discardRun(entry.id)
            setResumeIntent(entry.id, 'fresh')
            onGuided(entry.book, entry.lesson)
          }}
        >
          Start over<span className="guided-sr"> guided lesson: Book {entry.book} lesson {entry.lesson}</span>
        </button>
      )}
      {suggestion && (
        <p className="guided-suggest" data-testid="mastery-suggestion">
          <button type="button" onClick={() => onGuided(suggestion.book, suggestion.lesson)}>{suggestion.text}</button>
        </p>
      )}
      {offline && <p className="note">Needs a connection unless the book is saved offline.</p>}
      <details className="guided-picker">
        <summary>Choose a guided lesson</summary>
        {books.map(([book, lessons]) => {
          const doneCount = lessons.filter((l) => progress.has(lessonKey(l.book, l.lesson))).length
          return (
            <details key={book} className="guided-book" open={book === entry.book}>
              <summary>
                <span>Book {book}</span>
                <span className="count">{doneCount}/{lessons.length} completed</span>
              </summary>
              <ul className="guided-grid">
                {lessons.map((l) => {
                  const p = progress.get(lessonKey(l.book, l.lesson))
                  return (
                    <li key={l.id}>
                      <button
                        className={`guided-lesson${p ? ' done' : ''}${l === entry ? ' current' : ''}`}
                        onClick={() => onGuided(l.book, l.lesson)}
                        aria-label={`Book ${l.book} lesson ${l.lesson}, ${l.title.en}${p ? `, completed, best ${Math.round(p.bestAccuracy * 100)} percent` : ''}`}
                      >
                        <span>{p ? '✓ ' : ''}{l.lesson}</span>
                        {p && <small>{Math.round(p.bestAccuracy * 100)}%</small>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </details>
          )
        })}
      </details>
    </section>
  )
}
