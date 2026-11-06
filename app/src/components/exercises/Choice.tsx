import { useCallback, useState } from 'react'
import { playWord } from '../../lib/audio'
import { playSfx } from '../../lib/sfx'
import { displayPinyin, meaningOptions, pinyinTilesFor } from '../../lib/distractors'
import { gradeChoice } from '../../lib/grading'
import { gradePinyinBuild, PICK_FAULT_NOTE, type Built, type PickFault } from '../../lib/pinyinPick'
import { useChoiceKeys } from '../lesson/steps/common'
import { PinyinBuild } from '../PinyinBuild'
import { NextButton, WordAnswer, type ExerciseProps } from './common'

/** Multiple choice: characters → pinyin (tap the tone on the right pinyin), or characters → English meaning. */
export function Choice({ card, word, onGrade }: ExerciseProps) {
  const kind = card.skill === 'pinyin' ? 'pinyin' : 'meaning'
  const [options] = useState(() => (kind === 'pinyin' ? pinyinTilesFor(word) : meaningOptions(word)))
  const answer = kind === 'pinyin' ? displayPinyin(word) : word.english
  const [picked, setPicked] = useState<string | null>(null)
  // Pinyin: the verdict of the tapped tone (right sound AND tone). Meaning: the picked text is the answer.
  const [result, setResult] = useState<{ correct: boolean; fault?: PickFault } | null>(null)
  const correct = kind === 'pinyin' ? result?.correct === true : picked === answer
  const done = kind === 'pinyin' ? result !== null : picked !== null
  const [shownAt] = useState(() => Date.now())
  const [answerMs, setAnswerMs] = useState(0)

  /** The right/wrong sound at once (as in a lesson), then the word said once the chime is over. */
  const announce = useCallback((ok: boolean) => {
    playSfx(ok ? 'correct' : 'wrong')
    setTimeout(() => playWord(word), 450)
  }, [word])

  const pick = useCallback((i: number) => {
    if (picked !== null) return
    setPicked(options[i])
    setAnswerMs(Date.now() - shownAt)
    announce(options[i] === answer)
  }, [picked, options, answer, announce, shownAt])
  useChoiceKeys(options.length, kind === 'meaning' && picked === null, pick)

  const submitBuilt = useCallback((built: Built[]) => {
    setPicked('built')
    setResult(gradePinyinBuild(answer, built))
    setAnswerMs(Date.now() - shownAt)
    announce(gradePinyinBuild(answer, built).correct)
  }, [answer, announce, shownAt])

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
          <PinyinBuild tiles={options} answer={answer} graded={done} onSubmit={submitBuilt} />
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
