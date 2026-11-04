import { useEffect, useState } from 'react'
import { State } from 'ts-fsrs'
import { playWord } from '../lib/audio'
import { db, type StudyCard } from '../lib/db'
import type { SessionOptions } from '../App'
import { EXERCISES, type Exercise } from '../lib/exercises'
import { useLessonProgress } from '../lib/lesson/complete'
import type { LessonIndexEntry } from '../lib/lesson/load'
import { discardRun, resumeLabel, setResumeIntent, usable, useSavedRuns } from '../lib/lesson/resume'
import { needsRefresh, useMastery } from '../lib/mastery'
import { BUTTONS, HEADINGS } from '../lib/labels'
import { useSettings } from '../lib/settings'
import { lessonPractice } from '../lib/srs'
import { findLesson, lessonKey } from '../lib/vocab'
import { LevelPips, MasteryBadge, RefreshChip } from './MasteryBadge'
import { lessonMasteryView, wordLevel } from './masteryView'
import { Reading } from './Reading'

interface Props {
  book: number
  lesson: number
  onBack: () => void
  onStart: (title: string, cards: StudyCard[], options?: SessionOptions) => void
  onGuided: (book: number, lesson: number) => void
}

export function Lesson({ book, lesson, onBack, onStart, onGuided }: Props) {
  const l = findLesson(book, lesson)!
  const [cards, setCards] = useState<StudyCard[]>([])
  /** This lesson's guided version, when the index lists one. */
  const [guided, setGuided] = useState<LessonIndexEntry | null>(null)
  const { showMastery } = useSettings()
  const mastery = useMastery()
  const mv = lessonMasteryView(book, lesson, mastery)
  const progress = useLessonProgress().get(lessonKey(book, lesson))
  const saved = useSavedRuns().get(lessonKey(book, lesson))
  /** A run in progress that can still be resumed (recent, and the lesson file has not changed). */
  const resume = usable(saved, guided?.bytes) ? saved : undefined

  useEffect(() => {
    let live = true
    // Loaded on demand so the guided-lesson code stays out of the main bundle.
    import('../lib/lesson/load')
      .then((m) => m.loadLessonIndex())
      .then((rows) => { if (live) setGuided(rows.find((r) => r.book === book && r.lesson === lesson) ?? null) })
      .catch(() => {})
    return () => { live = false }
  }, [book, lesson])

  useEffect(() => {
    const ids = l.words.map((w) => w.repeatOf ?? w.id)
    db.cards.where('wordId').anyOf(ids).toArray().then(setCards)
  }, [l])

  /** Every word in the lesson in one exercise, as many times as the student likes. */
  const practice = async (exercise: Exercise, name: string) => {
    const ids = l.words.map((w) => w.repeatOf ?? w.id)
    const again = () => lessonPractice(ids, exercise)
    onStart(`${name} · Book ${book} Lesson ${lesson}`, await again(), { exercise, onMore: again })
  }

  // A word's status is its best progress in any exercise.
  const status = (wordId: string) => {
    const mine = cards.filter((x) => x.wordId === wordId)
    if (!mine.length) return null
    return mine.some((c) => c.state === State.Review) ? 'learned' : 'learning'
  }

  return (
    <section className="lesson">
      <header className="lesson-head">
        <button className="ghost back-btn" onClick={onBack}><span aria-hidden="true">←</span> Back</button>
        <h2>Book {l.book} · Lesson {lesson}</h2>
      </header>
      {showMastery && (
        <div className="panel lesson-mastery">
          <MasteryBadge pct={mv.pct} badge={mv.badge} />
        </div>
      )}
      {guided && (
        <div className="panel guided-card">
          <h3>{HEADINGS.lessonCard}</h3>
          <p className="guided-title"><span lang="zh-TW">{guided.title.zh}</span> · {guided.title.en}</p>
          <ul className="guided-meta">
            <li>~{guided.steps} steps</li>
            <li>{guided.hasAudio ? 'With audio' : 'Computer voice'}</li>
            {progress && <li>Completed ✓</li>}
            {progress && <li>Best {Math.round(progress.bestAccuracy * 100)}%</li>}
            {progress && <li>{progress.runs} run{progress.runs === 1 ? '' : 's'}</li>}
          </ul>
          {!navigator.onLine && <p className="note">Needs a connection (save Book {book} offline to use it anywhere).</p>}
          {resume ? (
            <div className="done-actions">
              <button className="primary" onClick={() => { setResumeIntent(lessonKey(book, lesson), 'resume'); onGuided(book, lesson) }}>{resumeLabel(resume)}</button>
              <button
                className="secondary"
                onClick={async () => {
                  await discardRun(lessonKey(book, lesson))
                  setResumeIntent(lessonKey(book, lesson), 'fresh')
                  onGuided(book, lesson)
                }}
              >Start over</button>
            </div>
          ) : (
            <button className="primary" onClick={() => onGuided(book, lesson)}>{progress ? BUTTONS.doAgain : BUTTONS.startLesson}</button>
          )}
        </div>
      )}
      <div className="panel lesson-practice">
        <h3>{HEADINGS.practiceTheseWords}</h3>
        <div className="lesson-exercises">
          {EXERCISES.map((e) => (
            <button key={e.id} className="lesson-exercise" onClick={() => practice(e.id, e.name)}>
              <span className="exercise-icon" lang="zh-TW" aria-hidden="true">{e.icon}</span>
              <span>{e.name}</span>
            </button>
          ))}
        </div>
      </div>
      <ul className="word-list">
        {l.words.map((w) => {
          const s = status(w.repeatOf ?? w.id)
          const level = wordLevel(mastery, w.id)
          const refresh = showMastery && needsRefresh(w.repeatOf ?? w.id, cards)
          return (
            <li key={w.id}>
              <button className="play small" onClick={() => playWord(w)} aria-label={`Play ${w.hanzi}`}>▶</button>
              <div className="word-main">
                <span className="hanzi-sm" lang="zh-TW">{w.hanzi}</span>
                <Reading pinyin={w.pinyin} />
              </div>
              <div className="word-english">{w.english}</div>
              {s && <span className={`status status-${s}`}>{s}</span>}
              {showMastery && (
                <div className="word-level">
                  <LevelPips level={level} showName />
                  {refresh && <RefreshChip />}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
