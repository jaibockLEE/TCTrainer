import { useCallback, useEffect, useRef, useState } from 'react'
import { playSfx } from '../../lib/sfx'
import { displayPinyin, meaningOptions, pinyinTilesFor } from '../../lib/distractors'
import { gradeChoice } from '../../lib/grading'
import { gradePinyinBuild, PICK_FAULT_NOTE, type Built, type PickFault } from '../../lib/pinyinPick'
import { useChoiceKeys } from '../lesson/steps/common'
import { PinyinBuild } from '../PinyinBuild'
import { ALMOST } from '../../lib/labels'
import { ContinueButton, NextButton, useSayWordAfterVerdict, WordAnswer, type ExerciseProps } from './common'
import { tr } from '../../lib/i18n'
import { PINYIN_PICK_ZH } from '../../lib/l10n/study'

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

  /** The right/wrong sound at once (as in a lesson), then the word said once the sound is over (right or wrong). */
  const sayWord = useSayWordAfterVerdict(word)
  const announce = useCallback((ok: boolean) => {
    playSfx(ok ? 'correct' : 'wrong')
    sayWord()
  }, [sayWord])

  const pick = useCallback((i: number) => {
    if (picked !== null) return
    setPicked(options[i])
    setAnswerMs(Date.now() - shownAt)
    announce(options[i] === answer)
  }, [picked, options, answer, announce, shownAt])
  useChoiceKeys(options.length, kind === 'meaning' && picked === null, pick)

  // "So close!": the first line with every sound right and only one or two tones off gets one more try (nothing graded yet).
  const [almost, setAlmost] = useState(false)
  const [tried, setTried] = useState(false)
  const [buildKey, setBuildKey] = useState(0)
  const submitBuilt = useCallback((built: Built[]) => {
    const r = gradePinyinBuild(answer, built)
    if (!r.correct && r.almost && !tried) {
      setTried(true)
      setAlmost(true)
      return
    }
    setPicked('built')
    setResult(r)
    setAnswerMs(Date.now() - shownAt)
    announce(r.correct)
  }, [answer, announce, shownAt, tried])
  const tryAgain = useCallback(() => {
    setAlmost(false)
    setBuildKey((k) => k + 1)
  }, [])
  const almostArea = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (almost) almostArea.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }, [almost])

  const note = done && !correct && result?.fault ? tr(PICK_FAULT_NOTE[result.fault], PINYIN_PICK_ZH.fault[result.fault]) : ''
  const verdict = done ? (correct ? tr('Correct!', '答對了！') : tr(`Not quite.${note ? ` ${note}` : ''} Here is the answer:`, `不太對。${note ? `${note}` : ''}答案是：`)) : ''
  return (
    <>
      <div className="card">
        <p className="prompt">{kind === 'pinyin' ? tr('How is this pronounced?', '這個怎麼念？') : tr('What does this mean?', '這是什麼意思？')}</p>
        <div className="card-front compact">
          <div className="hanzi" lang="zh-TW">{word.hanzi}</div>
        </div>
        {kind === 'pinyin' ? (
          <PinyinBuild key={buildKey} tiles={options} answer={answer} graded={done} onSubmit={submitBuilt} />
        ) : (
          <div className="choices" role="group" aria-label={tr('Answers', '答案')}>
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
          {almost && (
            <p className="verdict almost" data-testid="almost">
              <span aria-hidden="true">≈</span> {ALMOST.title} {ALMOST.tones}
            </p>
          )}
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
      {almost && <div ref={almostArea} className="almost-area"><ContinueButton onClick={tryAgain} label={ALMOST.tryAgain} /></div>}
      {done && <NextButton card={card} grade={gradeChoice(correct, answerMs)} onGrade={onGrade} />}
    </>
  )
}
