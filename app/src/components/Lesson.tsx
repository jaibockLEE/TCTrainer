import { useEffect, useState } from 'react'
import { State } from 'ts-fsrs'
import { playWord } from '../lib/audio'
import { db, type StudyCard } from '../lib/db'
import type { SessionOptions } from '../App'
import { EXERCISES, type Exercise } from '../lib/exercises'
import { lessonPractice } from '../lib/srs'
import { findLesson } from '../lib/vocab'
import { Reading } from './Reading'

interface Props {
  book: number
  lesson: number
  onBack: () => void
  onStart: (title: string, cards: StudyCard[], options?: SessionOptions) => void
}

export function Lesson({ book, lesson, onBack, onStart }: Props) {
  const l = findLesson(book, lesson)!
  const [cards, setCards] = useState<StudyCard[]>([])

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
        <button className="ghost" onClick={onBack} aria-label="Back">←</button>
        <h2>Book {l.book} · Lesson {lesson}</h2>
      </header>
      <div className="panel lesson-practice">
        <h3>Practice all {l.words.length} words</h3>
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
          return (
            <li key={w.id}>
              <button className="play small" onClick={() => playWord(w)} aria-label={`Play ${w.hanzi}`}>▶</button>
              <div className="word-main">
                <span className="hanzi-sm" lang="zh-TW">{w.hanzi}</span>
                <Reading pinyin={w.pinyin} />
              </div>
              <div className="word-english">{w.english}</div>
              {s && <span className={`status status-${s}`}>{s}</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
