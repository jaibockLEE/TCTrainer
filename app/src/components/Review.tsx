import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Rating, type Grade } from 'ts-fsrs'
import type { Skill, StudyCard } from '../lib/db'
import type { Exercise } from '../lib/exercises'
import { recordFinished } from '../lib/progress'
import { LEECH_LAPSES, MAX_CORRECT_PER_SESSION, rate, staysInSession } from '../lib/srs'
import { WORDS_BY_ID } from '../lib/vocab'
import { Choice } from './exercises/Choice'
import type { ExerciseProps } from './exercises/common'
import { Flashcard } from './exercises/Flashcard'
import { Speak } from './exercises/Speak'
import { Write } from './exercises/Write'

const EXERCISE: Record<Skill, (p: ExerciseProps) => ReactNode> = {
  recognition: Flashcard,
  recall: Flashcard,
  listening: Flashcard,
  pinyin: Choice,
  meaning: Choice,
  speaking: Speak,
  writing: Write,
}

const SKILL_LABEL: Record<Skill, string> = {
  recognition: 'flashcard',
  recall: 'recall',
  listening: 'listening',
  pinyin: 'pinyin',
  meaning: 'meaning',
  speaking: 'speaking',
  writing: 'writing',
}

interface Props {
  title: string
  cards: StudyCard[]
  /** The exercise this session is for, so finishing it counts towards today's goal. */
  exercise?: Exercise
  /** Fetches another batch for "Keep practising". */
  onMore?: () => Promise<StudyCard[]>
  onDone: () => void
}

/** Runs a study session, showing each card with its exercise and scheduling the result. */
export function Review({ title, cards, exercise, onMore, onDone }: Props) {
  const [queue, setQueue] = useState(cards)
  const [done, setDone] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [noMore, setNoMore] = useState(false)
  /** Correct answers per card in this session. */
  const correct = useRef(new Map<string, number>())
  const shownAt = useRef(0)
  const card = queue[0]
  const word = card && WORDS_BY_ID.get(card.wordId)!

  useEffect(() => { shownAt.current = Date.now() }, [card])

  // Finishing a session of an exercise counts it as done for today.
  const finished = !card && done > 0
  useEffect(() => { if (finished && exercise) recordFinished(exercise) }, [finished, exercise])

  const more = async () => {
    if (!onMore) return
    setLoadingMore(true)
    const next = await onMore()
    setLoadingMore(false)
    if (next.length) setQueue(next)
    else setNoMore(true)
  }

  const grade = useCallback(async (g: Grade) => {
    if (!card) return
    const updated = await rate(card, g, Date.now() - shownAt.current)
    const rightCount = (correct.current.get(card.id) ?? 0) + (g === Rating.Again ? 0 : 1)
    correct.current.set(card.id, rightCount)
    // Missed or shaky words come back soon; a word answered correctly
    // MAX_CORRECT_PER_SESSION times doesn't come back this session.
    const again = staysInSession(updated) && rightCount < MAX_CORRECT_PER_SESSION
    setQueue((q) => {
      const rest = q.slice(1)
      if (!again) return rest
      // Learning steps come back after a few other cards.
      const at = Math.min(rest.length, 3 + Math.floor(Math.random() * 3))
      return [...rest.slice(0, at), updated, ...rest.slice(at)]
    })
    if (!again) setDone((d) => d + 1)
  }, [card])

  if (!card) {
    return (
      <section className="review-done">
        <h2>All done</h2>
        <p>{done ? `You finished ${done} card${done === 1 ? '' : 's'}.` : 'Nothing to practise right now.'}</p>
        {(noMore || !done) && (
          <p className="note">
            You've practised every word in your ticked lessons recently. Tick more lessons on the home screen for new
            words, or come back later for reviews.
          </p>
        )}
        <div className="done-actions">
          {onMore && !noMore && done > 0 && (
            <button className="primary" onClick={more} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Keep practising'}
            </button>
          )}
          <button className={onMore ? 'secondary' : 'primary'} onClick={onDone}>Back to home</button>
        </div>
      </section>
    )
  }

  const Exercise = EXERCISE[card.skill]

  return (
    <section className="review">
      <header className="review-head">
        <button className="ghost" onClick={onDone} aria-label="End session">✕</button>
        <span>{title}</span>
        <span className="count" aria-label="cards remaining">{queue.length}</span>
      </header>
      <div className="card-tags">
        <span className={`skill skill-${card.skill}`}>{SKILL_LABEL[card.skill]}</span>
        <span>Book {word.book} · Lesson {word.lesson}</span>
        {card.lapses >= LEECH_LAPSES && <span className="leech" title="You've missed this word many times">tricky word</span>}
      </div>
      {/* Keyed by card and attempt so each showing starts fresh. */}
      <Exercise key={`${card.id}-${card.reps}-${+card.due}`} card={card} word={word} onGrade={grade} />
    </section>
  )
}
