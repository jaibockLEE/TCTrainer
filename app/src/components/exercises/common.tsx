import { useEffect } from 'react'
import { Rating, type Grade } from 'ts-fsrs'
import { playWord } from '../../lib/audio'
import type { StudyCard } from '../../lib/db'
import { previewIntervals } from '../../lib/srs'
import type { Word } from '../../lib/vocab'
import { Reading } from '../Reading'

export interface ExerciseProps {
  card: StudyCard
  word: Word
  onGrade: (grade: Grade) => void
}

const GRADES: { grade: Grade; label: string; key: string }[] = [
  { grade: Rating.Again, label: 'Again', key: '1' },
  { grade: Rating.Hard, label: 'Hard', key: '2' },
  { grade: Rating.Good, label: 'Good', key: '3' },
  { grade: Rating.Easy, label: 'Easy', key: '4' },
]

/** Again / Hard / Good / Easy, each with when the card will come back. Keys 1–4. */
export function GradeButtons({ card, onGrade, suggested }: { card: StudyCard; onGrade: (g: Grade) => void; suggested?: Grade }) {
  const intervals = previewIntervals(card)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const g = GRADES.find((x) => x.key === e.key)
      if (g) onGrade(g.grade)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onGrade])

  return (
    <div className="grades">
      {GRADES.map((g) => (
        <button
          key={g.grade}
          className={`grade grade-${g.label.toLowerCase()}${suggested === g.grade ? ' suggested' : ''}`}
          onClick={() => onGrade(g.grade)}
        >
          <span>{g.label}</span>
          <small>{intervals[g.grade]}</small>
        </button>
      ))}
    </div>
  )
}

/** A single wide button that also responds to Enter / Space. */
export function ContinueButton({ onClick, label = 'Continue' }: { onClick: () => void; label?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClick])
  return (
    <div className="grades">
      <button className="primary show" onClick={onClick}>{label}</button>
    </div>
  )
}

/** The full word: characters, pronunciation, meaning and a play button. */
export function WordAnswer({ word, showHanzi = true, showPlay = true }: { word: Word; showHanzi?: boolean; showPlay?: boolean }) {
  return (
    <div className="card-back">
      {showHanzi && <div className="hanzi" lang="zh-TW">{word.hanzi}</div>}
      <Reading pinyin={word.pinyin} className="big" />
      <div className="english">{word.english}</div>
      {showPlay && (
        <button className="play" onClick={(e) => { e.stopPropagation(); playWord(word) }} aria-label="Play audio">
          ▶ Listen
        </button>
      )}
    </div>
  )
}
