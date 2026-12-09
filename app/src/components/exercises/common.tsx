import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import type { Grade } from 'ts-fsrs'
import { playWord, stopAudio } from '../../lib/audio'
import { speakWordAfterSfx } from '../../lib/lesson/answerAudio'
import type { StudyCard } from '../../lib/db'
import { describeInterval } from '../../lib/grading'
import { sfxForGrade } from '../../lib/practiceSfx'
import { getSettings } from '../../lib/settings'
import { playSfx, type Sfx } from '../../lib/sfx'
import { nextReviewIn, type RateOptions } from '../../lib/srs'
import type { Word } from '../../lib/vocab'
import { Reading } from '../Reading'
import { tr } from '../../lib/i18n'
import { STUDY } from '../../lib/l10n/study'

export interface ExerciseProps {
  card: StudyCard
  word: Word
  /** `opts.partialCredit`: a speaking score below the pass mark (rated, but not mastery evidence). */
  onGrade: (grade: Grade, opts?: RateOptions) => void
}

/**
 * Plays the right/wrong sound once the app's grade for the answer is known (the verdict is on screen), like the lesson's
 * feedback sheet. `as` replaces the grade's own sound (partial credit on a speaking answer: 'wrong', it is not a pass).
 */
export function useVerdictSound(grade: Grade | undefined, as?: Sfx) {
  useEffect(() => {
    if (grade !== undefined) playSfx(as ?? sfxForGrade(grade))
  }, [grade, as])
}

/**
 * Says the word once an answer's right/wrong sound is over, right or wrong alike ("Say the word or sentence after you
 * answer" setting; rule in lib/lesson/answerAudio.ts). Next (the exercise unmounts) cancels it and stops it if it plays.
 */
export function useSayWordAfterVerdict(word: Word): () => void {
  const cancel = useRef<() => void>(() => {})
  useEffect(() => () => { cancel.current(); stopAudio() }, [])
  return useCallback(() => {
    cancel.current()
    cancel.current = speakWordAfterSfx(word)
  }, [word])
}

/** When the word comes back, in words, for the grade the app gave. */
export function NextReview({ card, grade }: { card: StudyCard; grade: Grade }) {
  return <p className="next-review">{tr(`Comes back in ${describeInterval(nextReviewIn(card, grade))}`, `${describeInterval(nextReviewIn(card, grade))}後會再出現`)}</p>
}

/**
 * The app's grade is final: one Next button (Enter / Space) moves on and
 * says when the word comes back. While `grade` is unknown (still checking),
 * the button waits.
 */
export function NextButton({ card, grade, onGrade, pendingLabel = tr('Checking…', '檢查中…'), label = STUDY.next, children }: {
  card: StudyCard
  grade: Grade | undefined
  onGrade: (g: Grade) => void
  pendingLabel?: string
  /** The button text once the grade is known. */
  label?: string
  /** Shown between the review note and the button (e.g. a correction link). */
  children?: ReactNode
}) {
  const next = useCallback(() => { if (grade !== undefined) onGrade(grade) }, [grade, onGrade])
  return (
    <div className="next-area">
      {grade !== undefined && <NextReview card={card} grade={grade} />}
      {children}
      <ContinueButton onClick={next} label={grade === undefined ? pendingLabel : label} disabled={grade === undefined} />
    </div>
  )
}

/**
 * A yes/no answer for when only the student can know (flashcards, or when
 * nothing could be measured). Keys 1 and 2. Either button moves on.
 */
export function AnswerButtons({ question, no, yes, onAnswer: rawOnAnswer }: {
  question: string
  no: string
  yes: string
  onAnswer: (yes: boolean) => void
}) {
  // Self-rated answers (Knew it / Not yet, Yes / Not quite) make the same right/wrong sound as a graded one.
  const onAnswer = useCallback((yes: boolean) => { playSfx(yes ? 'correct' : 'wrong'); rawOnAnswer(yes) }, [rawOnAnswer])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!getSettings().digitShortcuts || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      if (e.key === '1') onAnswer(false)
      else if (e.key === '2') onAnswer(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onAnswer])
  return (
    <div className="answer-area" role="group" aria-label={question}>
      <p className="answer-question">{question}</p>
      <div className="answers">
        <button className="answer answer-no" onClick={() => onAnswer(false)}><span aria-hidden="true">✗</span> {no}</button>
        <button className="answer answer-yes" onClick={() => onAnswer(true)}><span aria-hidden="true">✓</span> {yes}</button>
      </div>
    </div>
  )
}

/** A single wide button that also responds to Enter / Space. */
export function ContinueButton({ onClick, label = tr('Continue', '繼續'), disabled = false, className = '' }: { onClick: () => void; label?: string; disabled?: boolean; className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Leave Enter / Space to a focused button (e.g. "Try again") or link.
      if (e.target instanceof HTMLButtonElement && !e.target.classList.contains('show')) return
      // A held key repeats: only the first press counts.
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!disabled && !e.repeat) onClick() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClick, disabled])
  return (
    <div className="continue">
      <button className={`primary show${className ? ` ${className}` : ''}`} onClick={onClick} disabled={disabled}>{label}</button>
    </div>
  )
}

/** The full word: characters, pronunciation, meaning and a play button. */
export function WordAnswer({ word, showHanzi = true, showPlay = true }: { word: Word; showHanzi?: boolean; showPlay?: boolean }) {
  return (
    <div className="card-back" tabIndex={-1} role="group" aria-label={STUDY.answer}>
      {showHanzi && <div className="hanzi" lang="zh-TW">{word.hanzi}</div>}
      <Reading pinyin={word.pinyin} className="big" />
      <div className="english">{word.english}</div>
      {showPlay && (
        <button className="play" onClick={(e) => { e.stopPropagation(); playWord(word) }} aria-label={STUDY.playAudio}>
          {STUDY.listen}
        </button>
      )}
    </div>
  )
}
