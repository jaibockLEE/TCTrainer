import { useEffect, useState } from 'react'
import { State } from 'ts-fsrs'
import { playWord } from '../lib/audio'
import { db, type StudyCard } from '../lib/db'
import { introduceFlashcards, newCard } from '../lib/srs'
import { findLesson } from '../lib/vocab'
import { Reading } from './Reading'

interface Props {
  book: number
  lesson: number
  onBack: () => void
  onStart: (title: string, cards: StudyCard[]) => void
}

export function Lesson({ book, lesson, onBack, onStart }: Props) {
  const l = findLesson(book, lesson)!
  const [cards, setCards] = useState<StudyCard[]>([])

  useEffect(() => {
    const ids = l.words.map((w) => w.repeatOf ?? w.id)
    db.cards.where('wordId').anyOf(ids).toArray().then(setCards)
  }, [l])

  /** Practise every word in the lesson now, introducing any not yet started. */
  const practise = async () => {
    const now = new Date()
    const ids = [...new Set(l.words.map((w) => w.repeatOf ?? w.id))]
    const existing = new Set(cards.filter((c) => c.skill === 'recognition').map((c) => c.wordId))
    const missing = ids.filter((id) => !existing.has(id))
    if (missing.length) {
      await db.cards.bulkPut(missing.map((wordId) => newCard(wordId, 'recognition', now)))
      await introduceFlashcards(now)
    }
    const all = await db.cards.where('wordId').anyOf(ids).toArray()
    const order = new Map(ids.map((id, i) => [id, i]))
    all.sort((a, b) => order.get(a.wordId)! - order.get(b.wordId)! || a.skill.localeCompare(b.skill))
    onStart(`Book ${book} · Lesson ${lesson}`, all)
  }

  const status = (wordId: string) => {
    const c = cards.find((x) => x.wordId === wordId && x.skill === 'recognition')
    if (!c) return null
    if (c.state === State.Review) return 'learned'
    return 'learning'
  }

  return (
    <section className="lesson">
      <header className="lesson-head">
        <button className="ghost" onClick={onBack} aria-label="Back">←</button>
        <h2>Book {l.book} · Lesson {lesson}</h2>
      </header>
      <button className="primary wide" onClick={practise}>Practise all {l.words.length} words now</button>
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
