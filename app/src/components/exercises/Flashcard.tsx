import { useCallback, useEffect, useState } from 'react'
import { playWord } from '../../lib/audio'
import { useSettings } from '../../lib/settings'
import { ContinueButton, GradeButtons, WordAnswer, type ExerciseProps } from './common'

const PROMPTS: Record<string, string> = {
  recognition: 'What does this mean, and how is it pronounced?',
  recall: 'How do you say and write this?',
  listening: 'What did you hear?',
}

/** Self-graded flip card for the recognition, recall and listening skills. */
export function Flashcard({ card, word, onGrade }: ExerciseProps) {
  const { autoplay } = useSettings()
  const [revealed, setRevealed] = useState(false)

  useEffect(() => {
    if (card.skill === 'listening') playWord(word)
  }, [card.skill, word])

  const reveal = useCallback(() => {
    if (revealed) return
    setRevealed(true)
    if (autoplay && card.skill !== 'listening') playWord(word)
  }, [revealed, autoplay, card.skill, word])

  return (
    <>
      <div className="card" onClick={reveal} role="button" tabIndex={0} aria-label={revealed ? 'Card' : 'Show answer'}>
        <p className="prompt">{PROMPTS[card.skill]}</p>
        <div className="card-front">
          {card.skill === 'recognition' && <div className="hanzi" lang="zh-TW">{word.hanzi}</div>}
          {card.skill === 'recall' && <div className="english big">{word.english}</div>}
          {card.skill === 'listening' && (
            <button className="play big-play" onClick={(e) => { e.stopPropagation(); playWord(word) }} aria-label="Play audio">▶</button>
          )}
        </div>
        {revealed ? <WordAnswer word={word} showHanzi={card.skill !== 'recognition'} /> : <p className="tap-hint">Tap to show the answer</p>}
      </div>
      {revealed ? <GradeButtons card={card} onGrade={onGrade} /> : <ContinueButton onClick={reveal} label="Show answer" />}
    </>
  )
}
