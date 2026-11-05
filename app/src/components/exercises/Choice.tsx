import { useCallback, useState } from 'react'
import { playWord } from '../../lib/audio'
import { displayPinyin, meaningOptions, pinyinPickOptionsFor } from '../../lib/distractors'
import { gradeChoice } from '../../lib/grading'
import { gradePinyinPick, PICK_FAULT_NOTE } from '../../lib/pinyinPick'
import type { Tone } from '../../lib/pinyin'
import { useChoiceKeys } from '../lesson/steps/common'
import { PinyinPick } from '../PinyinPick'
import { NextButton, WordAnswer, type ExerciseProps } from './common'

/** Multiple choice: characters → pinyin (tap the tone on the right pinyin), or characters → English meaning. */
export function Choice({ card, word, onGrade }: ExerciseProps) {
  const kind = card.skill === 'pinyin' ? 'pinyin' : 'meaning'
  const [options] = useState(() => (kind === 'pinyin' ? pinyinPickOptionsFor(word) : meaningOptions(word)))
  const answer = kind === 'pinyin' ? displayPinyin(word) : word.english
  const [picked, setPicked] = useState<string | null>(null)
  // Pinyin: the verdict of the tapped tone (right sound AND tone). Meaning: the picked text is the answer.
  const [result, setResult] = useState<{ correct: boolean; fault?: 'tone' | 'sound' } | null>(null)
  const correct = kind === 'pinyin' ? result?.correct === true : picked === answer
  const done = kind === 'pinyin' ? result !== null : picked !== null
  const [shownAt] = useState(() => Date.now())
  const [answerMs, setAnswerMs] = useState(0)

  const pick = useCallback((i: number) => {
    if (picked !== null) return
    setPicked(options[i])
    setAnswerMs(Date.now() - shownAt)
    playWord(word)
  }, [picked, options, word, shownAt])
  useChoiceKeys(options.length, kind === 'meaning' && picked === null, pick)

  const pickTone = useCallback((i: number, tones: Tone[]) => {
    setPicked(options[i])
    setResult(gradePinyinPick(answer, options[i], tones))
    setAnswerMs(Date.now() - shownAt)
    playWord(word)
  }, [options, answer, word, shownAt])

  const note = done && !correct && result?.fault ? PICK_FAULT_NOTE[result.fault] : ''
  const verdict = done ? (correct ? 'Correct!' : `Not quite.${note ? ` ${note}` : ''} Here is the answer:`) : ''
  return (
    <>
      <div className="card">
        <p className="prompt">{kind === 'pinyin' ? 'How is this pronounced?' : 'What does this mean?'}</p>
        <div className="card-front compact">
          <div className="hanzi" lang="zh-TW">{word.hanzi}</div>
        </div>
        {kind === 'pinyin' ? (
          <PinyinPick options={options} answer={answer} graded={done} onPick={pickTone} />
        ) : (
          <div className="choices" role="group" aria-label="Answers">
            {options.map((o, i) => {
              const state = picked === null ? '' : o === answer ? 'right' : o === picked ? 'wrong' : 'faded'
              return (
                <button key={o} className={`choice ${state}`} onClick={() => pick(i)} disabled={picked !== null}>
                  <span className="choice-key">{i + 1}</span>
                  <span>{o}</span>
                </button>
              )
            })}
          </div>
        )}
        <div role="status">
          {done && (
            <>
              <p className={`verdict ${correct ? 'right' : 'wrong'}`}>
                {verdict}
              </p>
              <WordAnswer word={word} showHanzi={false} />
            </>
          )}
        </div>
      </div>
      {done && <NextButton card={card} grade={gradeChoice(correct, answerMs)} onGrade={onGrade} />}
    </>
  )
}
