import { useCallback, useEffect, useRef, useState } from 'react'
import { playWord } from '../../lib/audio'
import { gradeFlashcard } from '../../lib/grading'
import { useSettings } from '../../lib/settings'
import { AnswerButtons, ContinueButton, WordAnswer, type ExerciseProps } from './common'

const PROMPTS: Record<string, string> = {
  recognition: 'What does this mean, and how is it pronounced?',
  recall: 'How do you say and write this?',
  listening: 'What did you hear?',
}

/**
 * Flip card for the recognition, recall and listening skills. The student
 * says whether they knew it; the app grades it, counting a long think before
 * flipping as shaky.
 */
export function Flashcard({ card, word, onGrade }: ExerciseProps) {
  const { autoplay } = useSettings()
  const [revealed, setRevealed] = useState(false)
  const [shownAt] = useState(() => Date.now())
  const [thinkMs, setThinkMs] = useState(0)

  useEffect(() => {
    if (card.skill === 'listening') playWord(word)
  }, [card.skill, word])

  const reveal = useCallback(() => {
    if (revealed) return
    setRevealed(true)
    setThinkMs(Date.now() - shownAt)
    // Every answer says the word again once it is shown (listening cards too, where the word was the question).
    if (autoplay) playWord(word)
  }, [revealed, autoplay, word, shownAt])

  // The revealed answer is announced politely and focus moves onto it (the "Show answer" button it replaces is gone).
  const cardEl = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (revealed) cardEl.current?.querySelector<HTMLElement>('.card-back')?.focus({ preventScroll: true })
  }, [revealed])
  const spoken = revealed ? `Answer: ${word.hanzi}, ${word.pinyin}, ${word.english}` : ''

  const answer = useCallback((knew: boolean) => onGrade(gradeFlashcard(knew, thinkMs)), [onGrade, thinkMs])

  return (
    <>
      {/* Not a button: the card holds the answer (text and a Play button), so it must stay readable. "Show answer" below is the control; a tap on the card still reveals it for mouse and touch users. */}
      <div className="card flip" ref={cardEl} onClick={reveal} role="group" aria-label="Flashcard">
        <p className="prompt">{PROMPTS[card.skill]}</p>
        <div className="card-front">
          {card.skill === 'recognition' && <div className="hanzi" lang="zh-TW">{word.hanzi}</div>}
          {card.skill === 'recall' && <div className="english big">{word.english}</div>}
          {card.skill === 'listening' && (
            <button className="play big-play" onClick={(e) => { e.stopPropagation(); playWord(word) }} aria-label="Play audio">▶</button>
          )}
        </div>
        <p className="sr-only" role="status" aria-live="polite">{spoken}</p>
        {revealed ? <WordAnswer word={word} showHanzi={card.skill !== 'recognition'} /> : <p className="tap-hint">Tap to show the answer</p>}
      </div>
      {revealed
        ? <AnswerButtons question="Did you know it?" no="Not yet" yes="Knew it" onAnswer={answer} />
        : <ContinueButton onClick={reveal} label="Show answer" />}
    </>
  )
}
