import { useCallback, useEffect, useState } from 'react'
import { playWord } from '../../lib/audio'
import { displayPinyin, meaningOptions, pinyinOptions } from '../../lib/distractors'
import { gradeChoice } from '../../lib/grading'
import { getSettings } from '../../lib/settings'
import { Reading } from '../Reading'
import { NextButton, WordAnswer, type ExerciseProps } from './common'

/** Multiple choice: characters → pinyin, or characters → English meaning. */
export function Choice({ card, word, onGrade }: ExerciseProps) {
  const kind = card.skill === 'pinyin' ? 'pinyin' : 'meaning'
  const [options] = useState(() => (kind === 'pinyin' ? pinyinOptions(word) : meaningOptions(word)))
  const answer = kind === 'pinyin' ? displayPinyin(word) : word.english
  const [picked, setPicked] = useState<string | null>(null)
  const correct = picked === answer
  const [shownAt] = useState(() => Date.now())
  const [answerMs, setAnswerMs] = useState(0)

  const pick = useCallback((option: string) => {
    if (picked !== null) return
    setPicked(option)
    setAnswerMs(Date.now() - shownAt)
    playWord(word)
  }, [picked, word, shownAt])

  useEffect(() => {
    if (picked !== null) return
    const onKey = (e: KeyboardEvent) => {
      if (!getSettings().digitShortcuts || e.ctrlKey || e.metaKey || e.altKey) return
      const i = Number(e.key) - 1
      if (i >= 0 && i < options.length) pick(options[i])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picked, options, pick])

  return (
    <>
      <div className="card">
        <p className="prompt">{kind === 'pinyin' ? 'How is this pronounced?' : 'What does this mean?'}</p>
        <div className="card-front compact">
          <div className="hanzi" lang="zh-TW">{word.hanzi}</div>
        </div>
        <div className="choices" role="group" aria-label="Answers">
          {options.map((o, i) => {
            const state = picked === null ? '' : o === answer ? 'right' : o === picked ? 'wrong' : 'faded'
            return (
              <button key={o} className={`choice ${state}`} onClick={() => pick(o)} disabled={picked !== null}>
                <span className="choice-key">{i + 1}</span>
                {kind === 'pinyin' ? <Reading pinyin={o} /> : <span>{o}</span>}
              </button>
            )
          })}
        </div>
        {picked !== null && (
          <>
            <p className={`verdict ${correct ? 'right' : 'wrong'}`}>{correct ? 'Correct!' : 'Not quite. Here is the answer:'}</p>
            <WordAnswer word={word} showHanzi={false} />
          </>
        )}
      </div>
      {picked !== null && <NextButton card={card} grade={gradeChoice(correct, answerMs)} onGrade={onGrade} />}
    </>
  )
}
